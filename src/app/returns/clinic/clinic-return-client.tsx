'use client'

import React, { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import ViewTabs, { type ViewMode } from '@/components/view-tabs'
import HistoryDateFilter, { getCurrentMonthDateRange } from '@/components/history-date-filter'
import { exportSheetWithHeaders } from '@/lib/excel-export'
import { PageSizeSelect, TablePaginationFooter, usePagination } from '@/components/table-pagination'
import SearchableSelect from '@/components/searchable-select'
import Code128Barcode from '@/components/code128-barcode'
import { DEFAULT_WAREHOUSE_CONFIG, type WarehouseConfigDTO } from '@/lib/cdob-types'
import { createClinicReturn } from '@/lib/actions'
import { Plus, Search, Printer, Download, CheckCircle2, AlertCircle } from 'lucide-react'
import { format } from 'date-fns'

interface LocationSimple {
  id: number
  zone_code: string
  zone_name: string
  bin_code: string
  is_salable: boolean
}

interface MasterItemSimple {
  id: number
  item_code: string
  item_name: string
  uom: string
}

interface ReturnRecord {
  id: number
  return_number: string
  return_type: string
  partner_name: string
  partner_address?: string | null
  reference_doc: string | null
  batch_number: string
  expired_date: Date
  qty: number
  reason: string
  status: string
  processed_by: string
  createdAt: Date
  item: MasterItemSimple
  location: LocationSimple
}

interface CustomerOption {
  id: number
  contact_code: string
  name: string
}

export default function ClinicReturnClient({
  initialReturns,
  masterItems,
  locations,
  customers,
  warehouseConfig = DEFAULT_WAREHOUSE_CONFIG,
  currentUserName = 'Petugas Penerima Retur / QC',
  canCreate = true,
}: {
  initialReturns: ReturnRecord[]
  masterItems: MasterItemSimple[]
  locations: LocationSimple[]
  customers: CustomerOption[]
  warehouseConfig?: WarehouseConfigDTO
  currentUserName?: string
  canCreate?: boolean
}) {
  const returns = initialReturns
  const [search, setSearch] = useState('')
  const [view, setView] = useState<ViewMode>('active')
  const defaultRange = getCurrentMonthDateRange()
  const [historyFrom, setHistoryFrom] = useState(defaultRange.from)
  const [historyTo, setHistoryTo] = useState(defaultRange.to)
  const [openModal, setOpenModal] = useState(false)
  const [printReturn, setPrintReturn] = useState<ReturnRecord | null>(null)

  const nonSalableLocations = locations.filter((l) => !l.is_salable)
  // Default to Return Room 23-A (non-salable) if present
  const defaultReturnLoc =
    nonSalableLocations.find((l) => l.zone_code === '23') || nonSalableLocations[0]

  const [partnerName, setPartnerName] = useState(customers[0]?.name || '')
  const [referenceDoc, setReferenceDoc] = useState('')
  const [itemId, setItemId] = useState<number>(masterItems[0]?.id || 1)
  const [locationId, setLocationId] = useState<number>(defaultReturnLoc?.id || 0)
  const [batchNumber, setBatchNumber] = useState('')
  const [expiredDate, setExpiredDate] = useState(
    new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
  )
  const [qty, setQty] = useState(10)
  const [reason, setReason] = useState('Retur Kelebihan Stok Customer')
  const [processedBy, setProcessedBy] = useState(currentUserName)

  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const isToday = (d: Date) => new Date(d).toDateString() === new Date().toDateString()
  const activeCount = returns.filter((r) => isToday(r.createdAt)).length
  const historyCount = returns.filter((r) => {
    if (isToday(r.createdAt)) return false
    const recDay = format(new Date(r.createdAt), 'yyyy-MM-dd')
    if (historyFrom && recDay < historyFrom) return false
    if (historyTo && recDay > historyTo) return false
    return true
  }).length

  const filtered = returns.filter((r) => {
    const inView = view === 'active' ? isToday(r.createdAt) : !isToday(r.createdAt)
    if (!inView) return false
    if (view === 'history') {
      const recDay = format(new Date(r.createdAt), 'yyyy-MM-dd')
      if (historyFrom && recDay < historyFrom) return false
      if (historyTo && recDay > historyTo) return false
    }
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (
      r.return_number.toLowerCase().includes(q) ||
      r.partner_name.toLowerCase().includes(q) ||
      r.item.item_name.toLowerCase().includes(q) ||
      r.batch_number.toLowerCase().includes(q)
    )
  })

  const retPag = usePagination(filtered, 10)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setErrorMsg(null)
    setSuccessMsg(null)

    const res = await createClinicReturn({
      partner_name: partnerName,
      reference_doc: referenceDoc,
      item_id: itemId,
      location_id: locationId,
      batch_number: batchNumber,
      expired_date: expiredDate,
      qty,
      reason,
      processed_by: processedBy,
    })

    if (res.success && res.data) {
      setSuccessMsg(
        `Penerimaan Retur Klinik ${res.data.return_number} berhasil dicatat & masuk ke rak tujuan!`
      )
      setOpenModal(false)
      window.location.reload()
    } else {
      setErrorMsg(res.error || 'Gagal memproses penerimaan retur klinik')
    }
    setLoading(false)
  }

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto print:p-0 print:space-y-0 print:max-w-none">
      <div className="no-print flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Return dari Customer (Customer &rarr; To Warehouse)
          </h1>
          <p className="text-sm text-slate-500">
            Penerimaan barang retur dari Customer kembali masuk ke Gudang (WH), ditempatkan ke Ruang Retur (23-A) atau Karantina (27-A) sebelum pemeriksaan QC.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            onClick={() => {
              const rows = filtered.map((r) => ({
                No_Retur: r.return_number,
                Tanggal: format(new Date(r.createdAt), 'yyyy-MM-dd HH:mm'),
                Customer: r.partner_name,
                Ref_DO_SJ: r.reference_doc || '-',
                Kode_Item: r.item.item_code,
                Nama_Barang: r.item.item_name,
                No_Batch: r.batch_number,
                Expired_Date: format(new Date(r.expired_date), 'yyyy-MM-dd'),
                Rak_WH: r.location.bin_code,
                Qty_Masuk: r.qty,
                UOM: r.item.uom,
                Alasan: r.reason,
                Petugas: r.processed_by,
              }))
              exportSheetWithHeaders(
                rows,
                ['No_Retur', 'Tanggal', 'Customer', 'Ref_DO_SJ', 'Kode_Item', 'Nama_Barang', 'No_Batch', 'Expired_Date', 'Rak_WH', 'Qty_Masuk', 'UOM', 'Alasan', 'Petugas'],
                'Retur_Customer',
                'retur_customer',
                view
              )
            }}
            className="flex items-center gap-2 text-xs whitespace-nowrap"
          >
            <Download className="h-4 w-4" /> Export Excel
          </Button>
          {canCreate && (
            <Button
              onClick={() => {
                setErrorMsg(null)
                setOpenModal(true)
              }}
              className="flex items-center gap-2 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" /> Terima Retur dari Customer
            </Button>
          )}
        </div>
      </div>

      {successMsg && (
        <div className="no-print p-3 bg-emerald-50 text-emerald-800 rounded-md border border-emerald-200 text-sm flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" /> {successMsg}
        </div>
      )}

      {errorMsg && (
        <div className="no-print p-3 bg-rose-50 text-rose-800 rounded-md border border-rose-200 text-sm flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-rose-600" /> {errorMsg}
        </div>
      )}

      <div className="no-print flex flex-wrap items-center gap-3">
        <div className="relative w-72">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Cari No. Retur, Customer, Batch..."
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {view === 'history' && (
          <HistoryDateFilter
            from={historyFrom}
            to={historyTo}
            onFromChange={setHistoryFrom}
            onToChange={setHistoryTo}
            defaultFrom={defaultRange.from}
            defaultTo={defaultRange.to}
            labelPrefix="History Retur Customer"
          />
        )}
      </div>

      <ViewTabs
        value={view}
        onChange={setView}
        activeCount={activeCount}
        historyCount={historyCount}
        activeLabel="Active (Hari Ini)"
        historyLabel="History"
      />

      <Card className="no-print">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base">
            Daftar Retur Masuk dari Customer ({filtered.length})
          </CardTitle>
          <PageSizeSelect id="clinic-ret-page-size" value={retPag.pageSize} onChange={retPag.setPageSize} />
        </CardHeader>
        <CardContent>
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>No. Retur</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Ref. DO / SJ</TableHead>
                  <TableHead>Obat / Produk</TableHead>
                  <TableHead>Batch & ED</TableHead>
                  <TableHead className="text-center">Masuk ke Rak WH</TableHead>
                  <TableHead className="text-right">Qty Masuk</TableHead>
                  <TableHead>Alasan Retur</TableHead>
                  <TableHead className="text-center">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {retPag.paginatedItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center py-6 text-slate-400">
                      Belum ada penerimaan retur dari Customer
                    </TableCell>
                  </TableRow>
                ) : (
                  retPag.paginatedItems.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="font-mono text-xs font-bold text-blue-700">
                        {r.return_number}
                      </TableCell>
                      <TableCell className="text-xs font-semibold">{r.partner_name}</TableCell>
                      <TableCell className="font-mono text-xs text-slate-500">
                        {r.reference_doc || '-'}
                      </TableCell>
                      <TableCell className="text-xs font-medium">{r.item.item_name}</TableCell>
                      <TableCell className="font-mono text-xs">
                        <div>{r.batch_number}</div>
                        <div className="text-[10px] text-slate-400">
                          ED: {format(new Date(r.expired_date), 'dd/MM/yyyy')}
                        </div>
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge
                          variant={r.location.is_salable ? 'success' : 'danger'}
                          className="font-mono"
                        >
                          {r.location.bin_code}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-bold text-emerald-700">
                        +{r.qty.toLocaleString('id-ID')} {r.item.uom}
                      </TableCell>
                      <TableCell className="text-xs text-slate-600">{r.reason}</TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setPrintReturn(r)
                            setTimeout(() => window.print(), 200)
                          }}
                          className="h-8 gap-1.5 text-xs"
                        >
                          <Printer className="h-3.5 w-3.5" /> Cetak
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          <TablePaginationFooter
            totalItems={retPag.totalItems}
            pageSize={retPag.pageSize}
            currentPage={retPag.currentPage}
            onPageChange={retPag.setCurrentPage}
            itemLabel="retur"
          />
        </CardContent>
      </Card>

      {/* MODAL INPUT RETUR KLINIK */}
      <Dialog open={openModal} onOpenChange={setOpenModal}>
        <DialogContent className="max-w-xl" onClose={() => setOpenModal(false)}>
          <form onSubmit={handleSubmit}>
            <DialogHeader>
              <DialogTitle>Terima Retur Barang dari Customer (To WH)</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Nama Customer Pengirim</Label>
                  {customers.length > 0 && (
                    <select
                      className="w-full mt-1 mb-1.5 border border-slate-300 rounded-md p-1.5 text-xs bg-slate-50"
                      value=""
                      onChange={(e) => {
                        if (e.target.value) setPartnerName(e.target.value)
                      }}
                    >
                      <option value="">-- Pilih dari Kontak Customer --</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.name}>
                          {c.contact_code} — {c.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <Input
                    required
                    placeholder="e.g. Klinik Demo Pondok Bambu"
                    value={partnerName}
                    onChange={(e) => setPartnerName(e.target.value)}
                  />
                </div>
                <div>
                  <Label>No. Referensi DO / Surat Jalan</Label>
                  <Input
                    placeholder="e.g. DO-202611-0001"
                    value={referenceDoc}
                    onChange={(e) => setReferenceDoc(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Pilih Item Obat / Alkes</Label>
                  <SearchableSelect
                    className="mt-1 py-2"
                    value={String(itemId || '')}
                    onChange={(val) => setItemId(Number(val))}
                    placeholder="Cari & pilih item..."
                    searchPlaceholder="Ketik kode SKU atau nama barang..."
                    options={masterItems.map((m) => ({
                      value: String(m.id),
                      label: `${m.item_code} — ${m.item_name} (${m.uom})`,
                      searchText: `${m.item_code} ${m.item_name}`,
                    }))}
                  />
                </div>
                <div>
                  <Label>Target Rak Penerimaan WH (Wajib Non-Salable)</Label>
                  <select
                    className="w-full mt-1 border border-slate-300 rounded-md p-2 text-xs bg-white"
                    value={locationId}
                    onChange={(e) => setLocationId(Number(e.target.value))}
                  >
                    {nonSalableLocations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.bin_code} — {loc.zone_name.split('/')[0]} (Non-Salable)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <Label>Nomor Batch</Label>
                  <Input
                    required
                    placeholder="e.g. INS-2024-001"
                    className="font-mono uppercase"
                    value={batchNumber}
                    onChange={(e) => setBatchNumber(e.target.value.toUpperCase())}
                  />
                </div>
                <div>
                  <Label>Expired Date (ED)</Label>
                  <Input
                    type="date"
                    required
                    value={expiredDate}
                    onChange={(e) => setExpiredDate(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Jumlah Retur Masuk</Label>
                  <Input
                    type="number"
                    min={1}
                    required
                    value={qty}
                    onChange={(e) => setQty(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Alasan Retur dari Customer</Label>
                  <select
                    className="w-full mt-1 border border-slate-300 rounded-md p-2 text-xs bg-white"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  >
                    <option value="Retur Kelebihan Stok Customer">
                      Retur Kelebihan Stok Customer
                    </option>
                    <option value="Tukar Guling Mendekati Expired Date (Near ED)">
                      Tukar Guling Mendekati Expired Date (Near ED)
                    </option>
                    <option value="Kemasan Rusak Saat Pengiriman">
                      Kemasan Rusak Saat Pengiriman
                    </option>
                    <option value="Penarikan Kembali (Recall) dari Customer">
                      Penarikan Kembali (Recall) dari Customer
                    </option>
                  </select>
                </div>
                <div>
                  <Label>Diterima Oleh (Gudang / QC)</Label>
                  <Input
                    required
                    value={processedBy}
                    onChange={(e) => setProcessedBy(e.target.value)}
                  />
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpenModal(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={loading}>
                {loading ? 'Menyimpan...' : 'Simpan Retur Masuk ke WH'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* PRINT VIEW */}
      {printReturn && (
        <div className="print-only p-0 text-black bg-white w-full font-sans">
          <div className="print-do-page">
            <div>
              {/* Top Header Band */}
              <div className="flex justify-between items-start gap-4 mb-4 pb-3 border-b-2 border-black">
                <div className="max-w-[60%]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/logo-pt.png"
                    alt={warehouseConfig.company_name || 'PT. MEDIKA NUSANTARA DEMO'}
                    className="h-[15px] w-auto max-w-full object-contain object-left mb-1.5 block"
                  />
                  <div className="text-[10.5px] leading-snug">
                    <div>{warehouseConfig.address}</div>
                    <div>Izin Cabang PBF : {warehouseConfig.izin_pbf || ''}</div>
                    <div>Izin Cabang PAK : {warehouseConfig.izin_pak || ''}</div>
                    {warehouseConfig.cdob_ccp_active !== false && (
                      <div>No. Sertifikasi CDOB CCP : {warehouseConfig.cdob_ccp || ''}</div>
                    )}
                    <div>No. Sertifikasi CDOB : {warehouseConfig.cdob_lainnya || ''}</div>
                    {warehouseConfig.cdakb_active !== false && (
                      <div>No. Sertifikasi CDAKB : {warehouseConfig.cdakb_number || ''}</div>
                    )}
                  </div>
                </div>

                <div className="text-right flex flex-col items-end">
                  <div className="border-2 border-black px-3 py-1 font-bold text-xs uppercase tracking-wider mb-1.5">
                    BUKTI PENERIMAAN RETUR CUSTOMER (RTC)
                  </div>
                  <Code128Barcode value={printReturn.return_number} />
                </div>
              </div>

              {/* 2 Boxed Info Cards */}
              <div className="grid grid-cols-2 gap-3 text-[10.5px] mb-3">
                <div className="border border-black p-2.5">
                  <div className="font-bold text-[10px] uppercase border-b border-black pb-1 mb-1.5">
                    PENGIRIM RETUR (CUSTOMER / KLINIK)
                  </div>
                  <table className="w-full">
                    <tbody>
                      <tr>
                        <td className="w-28 py-0.5 font-semibold align-top">Nama Customer</td>
                        <td className="w-3 py-0.5 text-center align-top">:</td>
                        <td className="py-0.5 font-bold">{printReturn.partner_name}</td>
                      </tr>
                      <tr>
                        <td className="py-0.5 font-semibold align-top">Alamat</td>
                        <td className="py-0.5 text-center align-top">:</td>
                        <td className="py-0.5">{printReturn.partner_address || '-'}</td>
                      </tr>
                      <tr>
                        <td className="py-0.5 font-semibold align-top">Ref. DO / SJ</td>
                        <td className="py-0.5 text-center align-top">:</td>
                        <td className="py-0.5 font-mono">{printReturn.reference_doc || '-'}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div className="border border-black p-2.5">
                  <div className="font-bold text-[10px] uppercase border-b border-black pb-1 mb-1.5">
                    DETAIL PENERIMAAN RETUR
                  </div>
                  <table className="w-full">
                    <tbody>
                      <tr>
                        <td className="w-28 py-0.5 font-semibold align-top">No. Retur</td>
                        <td className="w-3 py-0.5 text-center align-top">:</td>
                        <td className="py-0.5 font-mono font-bold">{printReturn.return_number}</td>
                      </tr>
                      <tr>
                        <td className="py-0.5 font-semibold align-top">Tanggal Terima</td>
                        <td className="py-0.5 text-center align-top">:</td>
                        <td className="py-0.5 font-mono">
                          {format(new Date(printReturn.createdAt), 'dd/MM/yyyy HH:mm')}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-0.5 font-semibold align-top">Rak Penempatan</td>
                        <td className="py-0.5 text-center align-top">:</td>
                        <td className="py-0.5 font-mono font-bold">{printReturn.location.bin_code}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Structured Item Table */}
              <table className="w-full border-collapse border border-black text-[10.5px] mb-3">
                <thead>
                  <tr className="bg-slate-100 text-[9.5px] uppercase font-bold">
                    <th className="border border-black px-2 py-1.5 text-center w-8">NO</th>
                    <th className="border border-black px-2 py-1.5 text-left w-24">KODE ITEM</th>
                    <th className="border border-black px-2 py-1.5 text-left">NAMA BARANG / SEDIAAN</th>
                    <th className="border border-black px-2 py-1.5 text-left w-24">NO. BATCH</th>
                    <th className="border border-black px-2 py-1.5 text-center w-20">EXP. DATE</th>
                    <th className="border border-black px-2 py-1.5 text-right w-14">QTY</th>
                    <th className="border border-black px-2 py-1.5 text-left w-36">ALASAN / KONDISI BARANG</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="border border-black px-2 py-2 text-center font-mono">1</td>
                    <td className="border border-black px-2 py-2 font-mono font-bold">
                      {printReturn.item.item_code}
                    </td>
                    <td className="border border-black px-2 py-2">
                      <span className="font-bold">{printReturn.item.item_name}</span>{' '}
                      <span className="text-[9.5px] text-slate-600">({printReturn.item.uom})</span>
                    </td>
                    <td className="border border-black px-2 py-2 font-mono">{printReturn.batch_number}</td>
                    <td className="border border-black px-2 py-2 text-center font-mono">
                      {format(new Date(printReturn.expired_date), 'dd/MM/yyyy')}
                    </td>
                    <td className="border border-black px-2 py-2 text-right font-mono font-bold">
                      {printReturn.qty.toLocaleString('id-ID')}
                    </td>
                    <td className="border border-black px-2 py-2">{printReturn.reason}</td>
                  </tr>
                  <tr className="bg-slate-100 font-bold">
                    <td colSpan={5} className="border border-black px-2 py-1.5 text-right uppercase">
                      TOTAL QTY DITERIMA
                    </td>
                    <td className="border border-black px-2 py-1.5 text-right font-mono">
                      {printReturn.qty.toLocaleString('id-ID')}
                    </td>
                    <td className="border border-black px-2 py-1.5 text-center">{printReturn.item.uom}</td>
                  </tr>
                </tbody>
              </table>

              {/* QC Notes Box */}
              <div className="border border-black p-2.5 min-h-[54px] mb-5 text-[10.5px]">
                <div className="font-bold">
                  Hasil Pemeriksaan Awal QC / Keputusan Tindak Lanjut (Rilis Salable / Retur Vendor / Musnah):
                </div>
                <div className="mt-1 text-slate-700">
                  Alasan retur dari customer: {printReturn.reason}
                </div>
              </div>

              {/* 3-Column Signature Block */}
              <div className="grid grid-cols-3 gap-6 mt-5 text-center text-[10.5px] break-inside-avoid">
                <div>
                  <div>Pengirim (Customer / Kurir),</div>
                  <div className="h-16" />
                  <div className="font-bold underline">( ____________________ )</div>
                  <div className="text-[9.5px] text-slate-700 mt-0.5">{printReturn.partner_name}</div>
                </div>
                <div>
                  <div>Penerima Gudang (QC),</div>
                  <div className="h-16" />
                  <div className="font-bold underline">{printReturn.processed_by}</div>
                  <div className="text-[9.5px] text-slate-700 mt-0.5">
                    Rak {printReturn.location.bin_code}
                  </div>
                </div>
                <div>
                  <div>Verifikasi APJ,</div>
                  <div className="h-16" />
                  <div className="font-bold underline">{warehouseConfig.apj_name}</div>
                  <div className="text-[9.5px] text-slate-700 mt-0.5">
                    STRA : {warehouseConfig.apj_stra || '-'}
                  </div>
                </div>
              </div>
            </div>

            {/* Pinned Footer */}
            <div className="mt-4 pt-1.5 border-t border-black/40 text-[9px] flex items-center justify-between font-mono text-slate-700">
              <span>
                No. RTC: <strong>{printReturn.return_number}</strong> | Ref: {printReturn.reference_doc || '-'}
              </span>
              <span>
                Halaman <strong>1 / 1</strong>
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
