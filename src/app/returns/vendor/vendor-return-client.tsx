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
import { createVendorReturn } from '@/lib/actions'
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

interface BatchOption {
  id: number
  item_id: number
  location_id: number
  batch_number: string
  expired_date: Date
  qty_physical: number
  qty_available: number
  item: MasterItemSimple
  location: LocationSimple
  history_vendor: string
  history_ref: string
  valid_vendors: string[]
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

export default function VendorReturnClient({
  initialReturns,
  availableBatches,
  vendorHistoryList,
  warehouseConfig = DEFAULT_WAREHOUSE_CONFIG,
  currentUserName = 'Apoteker / Petugas Retur',
  canCreate = true,
}: {
  initialReturns: ReturnRecord[]
  availableBatches: BatchOption[]
  vendorHistoryList: string[]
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

  const [selectedBatchIdx, setSelectedBatchIdx] = useState(0)
  const [partnerName, setPartnerName] = useState(
    availableBatches[0]?.history_vendor || vendorHistoryList[0] || ''
  )
  const [referenceDoc, setReferenceDoc] = useState(availableBatches[0]?.history_ref || '')
  const [qty, setQty] = useState(Math.min(10, availableBatches[0]?.qty_available || 1))
  const [reason, setReason] = useState('Barang Kedaluwarsa / Mendekati ED (Retur PBF)')
  const [processedBy, setProcessedBy] = useState(currentUserName)

  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const activeBatch = availableBatches[selectedBatchIdx]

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

  const vRetPag = usePagination(filtered, 10)

  const handleBatchSelectChange = (idx: number) => {
    setSelectedBatchIdx(idx)
    const b = availableBatches[idx]
    if (b) {
      setQty(Math.min(qty || 1, b.qty_available))
      setPartnerName(b.history_vendor || vendorHistoryList[0] || '')
      setReferenceDoc(b.history_ref || '')
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeBatch) return
    setLoading(true)
    setErrorMsg(null)
    setSuccessMsg(null)

    const res = await createVendorReturn({
      partner_name: partnerName,
      reference_doc: referenceDoc,
      item_id: activeBatch.item_id,
      location_id: activeBatch.location_id,
      batch_number: activeBatch.batch_number,
      expired_date: new Date(activeBatch.expired_date).toISOString().split('T')[0],
      qty,
      reason,
      processed_by: processedBy,
    })

    if (res.success && res.data) {
      setSuccessMsg(`Retur Vendor ${res.data.return_number} berhasil diproses & stok Rak 23 dipotong!`)
      setOpenModal(false)
      window.location.reload()
    } else {
      setErrorMsg(res.error || 'Gagal memproses retur vendor')
    }
    setLoading(false)
  }

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto print:p-0 print:space-y-0 print:max-w-none">
      <div className="no-print flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Return ke Vendor (Dari Lokasi 23 &rarr; Vendor)
          </h1>
          <p className="text-sm text-slate-500">
            Pengembalian barang dari <strong>Lokasi 23 (Ruang Retur)</strong> kembali ke Vendor / PBF berdasarkan riwayat penerimaan (PO / GRN).
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            onClick={() => {
              const rows = filtered.map((r) => ({
                No_Retur: r.return_number,
                Tanggal: format(new Date(r.createdAt), 'yyyy-MM-dd HH:mm'),
                Vendor: r.partner_name,
                Ref_PO_GRN: r.reference_doc || '-',
                Kode_Item: r.item.item_code,
                Nama_Barang: r.item.item_name,
                No_Batch: r.batch_number,
                Expired_Date: format(new Date(r.expired_date), 'yyyy-MM-dd'),
                Rak_Asal: r.location.bin_code,
                Qty_Retur: r.qty,
                UOM: r.item.uom,
                Alasan: r.reason,
                Petugas: r.processed_by,
              }))
              exportSheetWithHeaders(
                rows,
                ['No_Retur', 'Tanggal', 'Vendor', 'Ref_PO_GRN', 'Kode_Item', 'Nama_Barang', 'No_Batch', 'Expired_Date', 'Rak_Asal', 'Qty_Retur', 'UOM', 'Alasan', 'Petugas'],
                'Retur_Vendor',
                'retur_vendor',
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
                if (availableBatches[0]) {
                  setSelectedBatchIdx(0)
                  setQty(Math.min(10, availableBatches[0].qty_available))
                  setPartnerName(availableBatches[0].history_vendor || vendorHistoryList[0] || '')
                  setReferenceDoc(availableBatches[0].history_ref || '')
                }
                setOpenModal(true)
              }}
              disabled={availableBatches.length === 0}
              className="flex items-center gap-2 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" /> Buat Retur ke Vendor
            </Button>
          )}
        </div>
      </div>

      {availableBatches.length === 0 && (
        <div className="no-print p-4 bg-amber-50 text-amber-900 rounded-lg border border-amber-200 text-sm">
          Saat ini tidak ada stok di <strong>Lokasi 23 (Return / Barang Retur)</strong>. Barang yang akan diretur ke vendor harus berada di Lokasi 23 (melalui <em>Return &rarr; Clinic</em> atau <em>Mutasi Ruangan &rarr; 23-A</em>).
        </div>
      )}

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
            placeholder="Cari No. Retur, Vendor, Batch..."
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
            labelPrefix="History Retur Vendor"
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
            Daftar Retur ke Vendor ({filtered.length})
          </CardTitle>
          <PageSizeSelect id="vendor-ret-page-size" value={vRetPag.pageSize} onChange={vRetPag.setPageSize} />
        </CardHeader>
        <CardContent>
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>No. Retur</TableHead>
                  <TableHead>Nama Vendor (PBF)</TableHead>
                  <TableHead>Ref. PO / GRN</TableHead>
                  <TableHead>Obat / Produk</TableHead>
                  <TableHead>Batch & ED</TableHead>
                  <TableHead className="text-center">Dari Rak WH</TableHead>
                  <TableHead className="text-right">Qty Retur</TableHead>
                  <TableHead>Alasan</TableHead>
                  <TableHead className="text-center">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {vRetPag.paginatedItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center py-6 text-slate-400">
                      Belum ada transaksi retur ke vendor
                    </TableCell>
                  </TableRow>
                ) : (
                  vRetPag.paginatedItems.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="font-mono text-xs font-bold text-rose-700">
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
                        <Badge variant="danger" className="font-mono">
                          {r.location.bin_code}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-bold text-rose-700">
                        -{r.qty.toLocaleString('id-ID')} {r.item.uom}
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
            totalItems={vRetPag.totalItems}
            pageSize={vRetPag.pageSize}
            currentPage={vRetPag.currentPage}
            onPageChange={vRetPag.setCurrentPage}
            itemLabel="retur"
          />
        </CardContent>
      </Card>

      {/* MODAL INPUT RETUR VENDOR */}
      <Dialog open={openModal} onOpenChange={setOpenModal}>
        <DialogContent className="max-w-xl" onClose={() => setOpenModal(false)}>
          <form onSubmit={handleSubmit}>
            <DialogHeader>
              <DialogTitle>Buat Retur Barang ke Vendor (Dari Lokasi 23)</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div>
                <Label>Pilih Batch dari Lokasi 23 (Ruang Retur)</Label>
                <SearchableSelect
                  className="mt-1 py-2"
                  value={String(selectedBatchIdx)}
                  onChange={(val) => handleBatchSelectChange(Number(val))}
                  placeholder="Cari batch di Ruang Retur (Lokasi 23)..."
                  searchPlaceholder="Ketik rak, nama barang, atau no. batch..."
                  options={availableBatches.map((b, idx) => ({
                    value: String(idx),
                    label: `[${b.location.bin_code}] ${b.item.item_name} | Batch: ${b.batch_number}`,
                    sublabel: `Tersedia: ${b.qty_available} ${b.item.uom} • ED: ${format(new Date(b.expired_date), 'dd/MM/yyyy')}`,
                    searchText: `${b.location.bin_code} ${b.item.item_code} ${b.item.item_name} ${b.batch_number}`,
                  }))}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Nama Vendor (Sesuai Riwayat Batch / Item)</Label>
                  <SearchableSelect
                    className="mt-1 py-2"
                    value={partnerName}
                    onChange={(val) => setPartnerName(val)}
                    placeholder="Pilih atau cari vendor..."
                    searchPlaceholder="Ketik nama vendor / PBF..."
                    options={(activeBatch?.valid_vendors || vendorHistoryList).map((vName) => ({
                      value: vName,
                      label: vName,
                    }))}
                  />
                </div>
                <div>
                  <Label>No. Referensi PO / GRN (Otomatis dari Riwayat)</Label>
                  <Input
                    placeholder="e.g. PO-202411-0001"
                    value={referenceDoc}
                    onChange={(e) => setReferenceDoc(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Jumlah Retur (Max di 23: {activeBatch?.qty_available || 0})</Label>
                  <Input
                    type="number"
                    min={1}
                    max={activeBatch?.qty_available || 1}
                    required
                    value={qty}
                    onChange={(e) => setQty(Number(e.target.value))}
                  />
                </div>
                <div>
                  <Label>Petugas / Apoteker</Label>
                  <Input
                    required
                    value={processedBy}
                    onChange={(e) => setProcessedBy(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <Label>Alasan Retur ke Vendor</Label>
                <select
                  className="w-full mt-1 border border-slate-300 rounded-md p-2 text-xs bg-white"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                >
                  <option value="Barang Kedaluwarsa / Mendekati ED (Retur PBF)">
                    Barang Kedaluwarsa / Mendekati ED (Retur PBF)
                  </option>
                  <option value="Kerusakan Kemasan / Cacat Mutu dari Pabrik">
                    Kerusakan Kemasan / Cacat Mutu dari Pabrik
                  </option>
                  <option value="Penarikan Kembali (Product Recall BPOM)">
                    Penarikan Kembali (Product Recall BPOM)
                  </option>
                  <option value="Ketidaksesuaian Pesanan / Batch pada Saat Penerimaan">
                    Ketidaksesuaian Pesanan / Batch pada Saat Penerimaan
                  </option>
                </select>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpenModal(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={loading}>
                {loading ? 'Memproses...' : 'Proses Retur ke Vendor'}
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
                    NOTA RETUR BARANG KE VENDOR (RTV)
                  </div>
                  <Code128Barcode value={printReturn.return_number} />
                </div>
              </div>

              {/* 2 Boxed Info Cards */}
              <div className="grid grid-cols-2 gap-3 text-[10.5px] mb-3">
                <div className="border border-black p-2.5">
                  <div className="font-bold text-[10px] uppercase border-b border-black pb-1 mb-1.5">
                    KEPADA YTH.
                  </div>
                  <table className="w-full">
                    <tbody>
                      <tr>
                        <td className="w-28 py-0.5 font-semibold align-top">Nama Vendor</td>
                        <td className="w-3 py-0.5 text-center align-top">:</td>
                        <td className="py-0.5 font-bold">{printReturn.partner_name}</td>
                      </tr>
                      <tr>
                        <td className="py-0.5 font-semibold align-top">Alamat</td>
                        <td className="py-0.5 text-center align-top">:</td>
                        <td className="py-0.5">{printReturn.partner_address || '-'}</td>
                      </tr>
                      <tr>
                        <td className="py-0.5 font-semibold align-top">Ref. Faktur / GRN</td>
                        <td className="py-0.5 text-center align-top">:</td>
                        <td className="py-0.5 font-mono">{printReturn.reference_doc || '-'}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div className="border border-black p-2.5">
                  <div className="font-bold text-[10px] uppercase border-b border-black pb-1 mb-1.5">
                    DETAIL DOKUMEN RETUR
                  </div>
                  <table className="w-full">
                    <tbody>
                      <tr>
                        <td className="w-28 py-0.5 font-semibold align-top">No. Retur</td>
                        <td className="w-3 py-0.5 text-center align-top">:</td>
                        <td className="py-0.5 font-mono font-bold">{printReturn.return_number}</td>
                      </tr>
                      <tr>
                        <td className="py-0.5 font-semibold align-top">Tanggal Retur</td>
                        <td className="py-0.5 text-center align-top">:</td>
                        <td className="py-0.5 font-mono">
                          {format(new Date(printReturn.createdAt), 'dd/MM/yyyy HH:mm')}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-0.5 font-semibold align-top">Diproses Oleh</td>
                        <td className="py-0.5 text-center align-top">:</td>
                        <td className="py-0.5">{printReturn.processed_by}</td>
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
                    <th className="border border-black px-2 py-1.5 text-center w-16">RAK ASAL</th>
                    <th className="border border-black px-2 py-1.5 text-right w-14">QTY</th>
                    <th className="border border-black px-2 py-1.5 text-left w-32">ALASAN RETUR</th>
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
                    <td className="border border-black px-2 py-2 text-center font-mono font-bold">
                      {printReturn.location.bin_code}
                    </td>
                    <td className="border border-black px-2 py-2 text-right font-mono font-bold">
                      {printReturn.qty.toLocaleString('id-ID')}
                    </td>
                    <td className="border border-black px-2 py-2">{printReturn.reason}</td>
                  </tr>
                  <tr className="bg-slate-100 font-bold">
                    <td colSpan={6} className="border border-black px-2 py-1.5 text-right uppercase">
                      TOTAL QTY RETUR
                    </td>
                    <td className="border border-black px-2 py-1.5 text-right font-mono">
                      {printReturn.qty.toLocaleString('id-ID')}
                    </td>
                    <td className="border border-black px-2 py-1.5 text-center">{printReturn.item.uom}</td>
                  </tr>
                </tbody>
              </table>

              {/* Credit Note / Notes Box */}
              <div className="border border-black p-2.5 min-h-[54px] mb-5 text-[10.5px]">
                <div className="font-bold">Catatan / Kesepakatan Penggantian / Credit Note:</div>
                <div className="mt-1 text-slate-700">Alasan tercatat: {printReturn.reason}</div>
              </div>

              {/* 3-Column Signature Block */}
              <div className="grid grid-cols-3 gap-6 mt-5 text-center text-[10.5px] break-inside-avoid">
                <div>
                  <div>Diserahkan Gudang,</div>
                  <div className="h-16" />
                  <div className="font-bold underline">{printReturn.processed_by}</div>
                  <div className="text-[9.5px] text-slate-700 mt-0.5">Petugas Gudang / QC</div>
                </div>
                <div>
                  <div>Mengetahui APJ,</div>
                  <div className="h-16" />
                  <div className="font-bold underline">{warehouseConfig.apj_name}</div>
                  <div className="text-[9.5px] text-slate-700 mt-0.5">
                    STRA : {warehouseConfig.apj_stra || '-'}
                  </div>
                </div>
                <div>
                  <div>Diterima Vendor / Kurir,</div>
                  <div className="h-16" />
                  <div className="font-bold underline">( ____________________ )</div>
                  <div className="text-[9.5px] text-slate-700 mt-0.5">Nama, Cap &amp; Tgl Terima</div>
                </div>
              </div>
            </div>

            {/* Pinned Footer */}
            <div className="mt-4 pt-1.5 border-t border-black/40 text-[9px] flex items-center justify-between font-mono text-slate-700">
              <span>
                No. RTV: <strong>{printReturn.return_number}</strong> | Ref: {printReturn.reference_doc || '-'}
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
