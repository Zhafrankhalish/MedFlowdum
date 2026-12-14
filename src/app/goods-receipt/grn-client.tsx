'use client'

import React, { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { createGoodsReceipt, GRNItemInput } from '@/lib/actions'
import {
  addMonths,
  DEFAULT_WAREHOUSE_CONFIG,
  type WarehouseConfigDTO,
} from '@/lib/cdob-types'
import ViewTabs, { type ViewMode } from '@/components/view-tabs'
import Code128Barcode from '@/components/code128-barcode'
import { exportSheetWithHeaders } from '@/lib/excel-export'
import { measureDomPrintPages, type MeasuredPrintPage } from '@/lib/print-pagination'
import { PageSizeSelect, TablePaginationFooter, usePagination } from '@/components/table-pagination'
import { Plus, Search, Printer, Trash2, Download, CheckCircle2, AlertCircle } from 'lucide-react'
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
  default_zone_code: string
}

interface POWithItems {
  id: number
  po_number: string
  vendor_name: string
  order_date: Date
  status: string
  items: {
    id: number
    item_id: number
    qty_ordered: number
    qty_received: number
    item: MasterItemSimple
  }[]
}

interface GRNWithDetail {
  id: number
  grn_number: string
  po_id: number
  received_date: Date
  received_by: string
  vendor_sj_no: string | null
  arrival_temp?: string | null
  packaging_ok?: boolean
  coa_attached?: boolean
  po: {
    po_number: string
    vendor_name: string
    status: string
  }
  items: {
    id: number
    batch_number: string
    expired_date: Date
    qty_received: number
    item: MasterItemSimple
    location: LocationSimple
  }[]
}

export default function GRNClient({
  initialGRNs,
  openPOs,
  locations,
  masterItems,
  warehouseConfig = DEFAULT_WAREHOUSE_CONFIG,
  currentUserName,
  currentUserRoleLabel,
  userRoleByName = {},
  canCreate = true,
}: {
  initialGRNs: GRNWithDetail[]
  openPOs: POWithItems[]
  locations: LocationSimple[]
  masterItems: MasterItemSimple[]
  warehouseConfig?: WarehouseConfigDTO
  currentUserName?: string
  currentUserRoleLabel?: string
  userRoleByName?: Record<string, string>
  canCreate?: boolean
}) {
  const router = useRouter()
  const grns = initialGRNs
  const [search, setSearch] = useState('')
  const [view, setView] = useState<ViewMode>('active')
  const nowDate = new Date()
  const defaultHistoryFrom = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-01`
  const defaultHistoryTo = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(
    nowDate.getDate()
  ).padStart(2, '0')}`
  const [historyFrom, setHistoryFrom] = useState(defaultHistoryFrom)
  const [historyTo, setHistoryTo] = useState(defaultHistoryTo)
  const [historyVendorFilter, setHistoryVendorFilter] = useState('ALL')
  const [openModal, setOpenModal] = useState(false)
  const [printGRN, setPrintGRN] = useState<GRNWithDetail | null>(null)
  const [grnPrintTriggerId, setGrnPrintTriggerId] = useState(0)
  const [measuredGrnPages, setMeasuredGrnPages] = useState<MeasuredPrintPage<GRNWithDetail['items'][number]>[] | null>(null)
  const grnMeasureRef = useRef<HTMLDivElement | null>(null)
  const grnHeightProbeRef = useRef<HTMLDivElement | null>(null)

  // Only POs that still have at least 1 item with remaining unreceived qty
  const receivablePOs = openPOs.filter((po) =>
    po.items.some((i) => i.qty_ordered - i.qty_received > 0)
  )

  const getFirstReceivableItem = (po?: POWithItems) =>
    po?.items.find((i) => i.qty_ordered - i.qty_received > 0)

  const getDefaultLocationId = (itemId: number): number => {
    const it = masterItems.find((m) => m.id === itemId)
    const zone = (it?.default_zone_code || '').trim().toUpperCase()
    if (zone) {
      const exactSalable = locations.find(
        (l) => l.zone_code.trim().toUpperCase() === zone && l.is_salable
      )
      if (exactSalable) return exactSalable.id
      const exactAny = locations.find((l) => l.zone_code.trim().toUpperCase() === zone)
      if (exactAny) return exactAny.id
    }
    return locations[0]?.id || 1
  }

  // Form states
  const [selectedPOId, setSelectedPOId] = useState<number>(receivablePOs[0]?.id || 0)
  const [receivedBy, setReceivedBy] = useState(currentUserName || 'Staff Gudang Farmasi')
  const [vendorSjNo, setVendorSjNo] = useState('')
  const [arrivalTemp, setArrivalTemp] = useState('')
  const [packagingOk, setPackagingOk] = useState(true)
  const [coaAttached, setCoaAttached] = useState(false)

  const initialFirstItem = getFirstReceivableItem(receivablePOs[0])

  // Receipt lines (support split batch / split location)
  const [receiptLines, setReceiptLines] = useState<GRNItemInput[]>([
    {
      item_id: initialFirstItem?.item_id || masterItems[0]?.id || 1,
      location_id: getDefaultLocationId(initialFirstItem?.item_id || masterItems[0]?.id || 1),
      batch_number: '',
      expired_date: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
      qty_received: initialFirstItem
        ? initialFirstItem.qty_ordered - initialFirstItem.qty_received
        : 1,
    },
  ])

  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const activePO = receivablePOs.find((p) => p.id === selectedPOId) || receivablePOs[0]
  // Only items that have NOT been fully received yet
  const remainingPOItems = (activePO?.items || []).filter(
    (pi) => pi.qty_ordered - pi.qty_received > 0
  )

  const handlePOChange = (poId: number) => {
    setSelectedPOId(poId)
    const targetPO = receivablePOs.find((p) => p.id === poId)
    const firstUnreceived = getFirstReceivableItem(targetPO)
    if (firstUnreceived) {
      setReceiptLines([
        {
          item_id: firstUnreceived.item_id,
          location_id: getDefaultLocationId(firstUnreceived.item_id),
          batch_number: '',
          expired_date: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
          qty_received: firstUnreceived.qty_ordered - firstUnreceived.qty_received,
        },
      ])
    }
  }

  const getRemainingUnallocatedQty = (
    itemId: number,
    lines: GRNItemInput[],
    excludeIdx?: number
  ) => {
    const poItem = remainingPOItems.find((pi) => pi.item_id === itemId)
    if (!poItem) return 0
    const poRemaining = poItem.qty_ordered - poItem.qty_received
    const allocated = lines.reduce((sum, line, idx) => {
      if (idx === excludeIdx || line.item_id !== itemId) return sum
      return sum + (Number(line.qty_received) || 0)
    }, 0)
    return Math.max(0, poRemaining - allocated)
  }

  const handleAddReceiptLine = () => {
    const targetItem =
      remainingPOItems.find((pi) => getRemainingUnallocatedQty(pi.item_id, receiptLines) > 0) ||
      remainingPOItems[0]
    if (!targetItem) return
    setReceiptLines([
      ...receiptLines,
      {
        item_id: targetItem.item_id,
        location_id: getDefaultLocationId(targetItem.item_id),
        batch_number: '',
        expired_date: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
        qty_received: getRemainingUnallocatedQty(targetItem.item_id, receiptLines),
      },
    ])
  }

  const handleSplitBatchLine = (idx: number) => {
    const sourceRow = receiptLines[idx]
    if (!sourceRow) return
    const nextQty = getRemainingUnallocatedQty(sourceRow.item_id, receiptLines)
    const updated = [...receiptLines]
    updated.splice(idx + 1, 0, {
      item_id: sourceRow.item_id,
      location_id: sourceRow.location_id || getDefaultLocationId(sourceRow.item_id),
      batch_number: '',
      expired_date: sourceRow.expired_date,
      qty_received: nextQty,
    })
    setReceiptLines(updated)
  }

  const handleLoadAllRemainingItems = () => {
    if (remainingPOItems.length === 0) return
    const defaultEd = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
    setReceiptLines(
      remainingPOItems.map((pi) => ({
        item_id: pi.item_id,
        location_id: getDefaultLocationId(pi.item_id),
        batch_number: '',
        expired_date: defaultEd,
        qty_received: Math.max(1, pi.qty_ordered - pi.qty_received),
      }))
    )
  }

  const handleRemoveReceiptLine = (idx: number) => {
    if (receiptLines.length > 1) {
      setReceiptLines(receiptLines.filter((_, i) => i !== idx))
    }
  }

  const handleLineChange = <K extends keyof GRNItemInput>(
    idx: number,
    field: K,
    val: GRNItemInput[K]
  ) => {
    const updated = [...receiptLines]
    updated[idx][field] = val
    if (field === 'item_id') {
      const nextId = Number(val)
      updated[idx].qty_received = getRemainingUnallocatedQty(nextId, updated, idx)
      updated[idx].location_id = getDefaultLocationId(nextId)
    }
    setReceiptLines(updated)
  }

  const handleSubmitGRN = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setErrorMsg(null)
    setSuccessMsg(null)

    // Validate each line & total per item against remaining PO quantity
    const qtyByItem = new Map<number, number>()
    for (const line of receiptLines) {
      if (!line.batch_number.trim()) {
        setErrorMsg('Nomor batch tidak boleh kosong!')
        setLoading(false)
        return
      }
      if (line.qty_received <= 0) {
        setErrorMsg('Jumlah diterima harus lebih dari 0!')
        setLoading(false)
        return
      }
      qtyByItem.set(line.item_id, (qtyByItem.get(line.item_id) || 0) + Number(line.qty_received))
    }

    for (const [itemId, totalInputQty] of qtyByItem.entries()) {
      const poItem = remainingPOItems.find((pi) => pi.item_id === itemId)
      if (!poItem) {
        setErrorMsg('Item sudah diterima seluruhnya dan tidak dapat diterima lagi!')
        setLoading(false)
        return
      }
      const sisa = poItem.qty_ordered - poItem.qty_received
      if (totalInputQty > sisa) {
        setErrorMsg(
          `Jumlah terima untuk ${poItem.item.item_name} (${totalInputQty}) melebihi sisa pesanan PO (${sisa})!`
        )
        setLoading(false)
        return
      }
    }

    const res = await createGoodsReceipt({
      po_id: activePO?.id || selectedPOId,
      received_by: receivedBy,
      vendor_sj_no: vendorSjNo,
      arrival_temp: arrivalTemp,
      packaging_ok: packagingOk,
      coa_attached: coaAttached,
      items: receiptLines,
    })

    if (res.success && res.data) {
      setSuccessMsg(`Penerimaan ${res.data.grn_number} berhasil diproses & stok masuk ke rak!`)
      setOpenModal(false)
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal memproses penerimaan barang')
    }
    setLoading(false)
  }

  const handlePrint = (grn: GRNWithDetail) => {
    setPrintGRN(grn)
    setMeasuredGrnPages(null)
    setGrnPrintTriggerId((c) => c + 1)
  }

  useEffect(() => {
    if (!printGRN || grnPrintTriggerId === 0) return
    let raf1 = 0
    let raf2 = 0
    let timer: ReturnType<typeof setTimeout> | null = null

    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const pages = measureDomPrintPages(
          grnMeasureRef.current,
          grnHeightProbeRef.current,
          0,
          printGRN.items
        )
        setMeasuredGrnPages(pages)
        timer = setTimeout(() => window.print(), 80)
      })
    })

    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
      if (timer) clearTimeout(timer)
    }
  }, [printGRN, grnPrintTriggerId])

  const historyVendors = Array.from(
    new Set(grns.map((g) => g.po.vendor_name.trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b))

  const activeCount = receivablePOs.length
  const historyCount = grns.filter((g) => {
    const recDay = format(new Date(g.received_date), 'yyyy-MM-dd')
    if (historyFrom && recDay < historyFrom) return false
    if (historyTo && recDay > historyTo) return false
    return true
  }).length

  const filteredActivePOs = receivablePOs.filter((po) => {
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (
      po.po_number.toLowerCase().includes(q) ||
      po.vendor_name.toLowerCase().includes(q) ||
      po.items.some(
        (it) =>
          it.qty_ordered - it.qty_received > 0 &&
          (it.item.item_code.toLowerCase().includes(q) ||
            it.item.item_name.toLowerCase().includes(q))
      )
    )
  })

  const filteredGRNs = grns.filter((g) => {
    if (historyVendorFilter !== 'ALL' && g.po.vendor_name.trim() !== historyVendorFilter) {
      return false
    }
    const recDay = format(new Date(g.received_date), 'yyyy-MM-dd')
    if (historyFrom && recDay < historyFrom) return false
    if (historyTo && recDay > historyTo) return false
    if (search.trim()) {
      const q = search.toLowerCase()
      return (
        g.grn_number.toLowerCase().includes(q) ||
        g.po.po_number.toLowerCase().includes(q) ||
        g.po.vendor_name.toLowerCase().includes(q)
      )
    }
    return true
  })

  const grnActivePag = usePagination(filteredActivePOs, 10)
  const grnHistoryPag = usePagination(filteredGRNs, 10, { urlKey: 'h' })

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto print:p-0 print:space-y-0 print:max-w-none">
      <div className="no-print flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Penerimaan Barang (Goods Receipt / GRN)
          </h1>
          <p className="text-sm text-slate-500">
            Penerimaan obat/alkes dari vendor terhadap Purchase Order aktif dengan penempatan rak (Putaway) dan split batch.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            onClick={() => {
              if (view === 'active') {
                const rows = filteredActivePOs.flatMap((po) =>
                  po.items.map((it) => ({
                    No_PO: po.po_number,
                    Vendor: po.vendor_name,
                    Tanggal_Order: format(new Date(po.order_date), 'yyyy-MM-dd'),
                    Status_PO: po.status,
                    Kode_Item: it.item.item_code,
                    Nama_Barang: it.item.item_name,
                    Qty_Dipesan: it.qty_ordered,
                    Qty_Diterima: it.qty_received,
                    Sisa_Terima: Math.max(0, it.qty_ordered - it.qty_received),
                    UOM: it.item.uom,
                  }))
                )
                exportSheetWithHeaders(
                  rows,
                  ['No_PO', 'Vendor', 'Tanggal_Order', 'Status_PO', 'Kode_Item', 'Nama_Barang', 'Qty_Dipesan', 'Qty_Diterima', 'Sisa_Terima', 'UOM'],
                  'Penerimaan_Active',
                  'penerimaan_barang',
                  'active'
                )
              } else {
                const rows = filteredGRNs.flatMap((g) =>
                  g.items.map((it) => ({
                    No_GRN: g.grn_number,
                    No_PO: g.po.po_number,
                    Vendor: g.po.vendor_name,
                    Tanggal_Terima: format(new Date(g.received_date), 'yyyy-MM-dd HH:mm'),
                    Diterima_Oleh: g.received_by,
                    No_SJ_Vendor: g.vendor_sj_no || '-',
                    Kode_Item: it.item.item_code,
                    Nama_Barang: it.item.item_name,
                    No_Batch: it.batch_number,
                    Expired_Date: format(new Date(it.expired_date), 'yyyy-MM-dd'),
                    Lokasi_Rak: it.location.bin_code,
                    Qty_Diterima: it.qty_received,
                    UOM: it.item.uom,
                  }))
                )
                exportSheetWithHeaders(
                  rows,
                  ['No_GRN', 'No_PO', 'Vendor', 'Tanggal_Terima', 'Diterima_Oleh', 'No_SJ_Vendor', 'Kode_Item', 'Nama_Barang', 'No_Batch', 'Expired_Date', 'Lokasi_Rak', 'Qty_Diterima', 'UOM'],
                  'Penerimaan_History',
                  'penerimaan_barang',
                  'history'
                )
              }
            }}
            className="flex items-center gap-2 text-xs whitespace-nowrap"
          >
            <Download className="h-4 w-4" /> Export Excel
          </Button>
        </div>
      </div>

      {receivablePOs.length === 0 && (
        <div className="no-print p-4 bg-amber-50 text-amber-900 rounded-lg border border-amber-200 text-sm">
          Tidak ada Purchase Order dengan status OPEN atau PARTIAL. Silakan buat PO terlebih dahulu di menu Purchase Orders.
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
            placeholder={
              view === 'active' ? 'Cari No. PO, Vendor, Item...' : 'Cari No. GRN, PO, Vendor...'
            }
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {view === 'history' && (
          <>
            <select
              aria-label="Filter Vendor Riwayat GRN"
              className="border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-10"
              value={historyVendorFilter}
              onChange={(e) => setHistoryVendorFilter(e.target.value)}
            >
              <option value="ALL">Semua Vendor</option>
              {historyVendors.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-slate-500">Dari</span>
              <input
                type="date"
                aria-label="Riwayat GRN Dari Tanggal"
                value={historyFrom}
                onChange={(e) => setHistoryFrom(e.target.value)}
                className="h-10 rounded-md border border-slate-300 bg-white px-2 text-xs"
              />
              <span className="text-slate-500">s.d.</span>
              <input
                type="date"
                aria-label="Riwayat GRN Sampai Tanggal"
                value={historyTo}
                onChange={(e) => setHistoryTo(e.target.value)}
                className="h-10 rounded-md border border-slate-300 bg-white px-2 text-xs"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-10 text-xs"
                onClick={() => {
                  setHistoryFrom(defaultHistoryFrom)
                  setHistoryTo(defaultHistoryTo)
                }}
              >
                Bulan Berjalan
              </Button>
              {(historyFrom || historyTo) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-10 text-xs"
                  onClick={() => {
                    setHistoryFrom('')
                    setHistoryTo('')
                  }}
                >
                  Semua Tanggal
                </Button>
              )}
            </div>
          </>
        )}
      </div>

      <ViewTabs
        value={view}
        onChange={setView}
        activeCount={activeCount}
        historyCount={historyCount}
        activeLabel="Active (Menunggu Penerimaan)"
        historyLabel="History (Sudah Diterima / GRN)"
      />

      {view === 'active' ? (
        <Card className="no-print">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
            <CardTitle className="text-base">
              PO Menunggu Penerimaan — Item Belum Diterima ({filteredActivePOs.length})
            </CardTitle>
            <PageSizeSelect id="grn-active-page-size" value={grnActivePag.pageSize} onChange={grnActivePag.setPageSize} />
          </CardHeader>
          <CardContent>
            <div className="border rounded-lg overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nomor PO</TableHead>
                    <TableHead>Vendor</TableHead>
                    <TableHead>Status PO</TableHead>
                    <TableHead>Item Belum Diterima (Sisa Qty)</TableHead>
                    <TableHead className="text-center">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {grnActivePag.paginatedItems.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center py-6 text-slate-400">
                        Tidak ada item PO yang menunggu penerimaan
                      </TableCell>
                    </TableRow>
                  ) : (
                    grnActivePag.paginatedItems.map((po) => {
                      const unreceivedLines = po.items.filter(
                        (it) => it.qty_ordered - it.qty_received > 0
                      )
                      return (
                        <TableRow key={po.id}>
                          <TableCell className="font-mono text-xs font-bold text-blue-700 align-middle">
                            {po.po_number}
                          </TableCell>
                          <TableCell className="text-xs font-medium align-middle">
                            {po.vendor_name}
                          </TableCell>
                          <TableCell className="align-middle">
                            <Badge variant={po.status === 'PARTIAL' ? 'warning' : 'default'}>
                              {po.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs space-y-1">
                            {unreceivedLines.map((line) => (
                              <div key={line.id} className="flex items-center justify-between gap-2">
                                <span>
                                  <span className="font-mono text-slate-500">
                                    {line.item.item_code}
                                  </span>{' '}
                                  — {line.item.item_name}
                                </span>
                                <Badge variant="outline" className="font-mono text-[11px] shrink-0">
                                  Sisa {line.qty_ordered - line.qty_received} {line.item.uom}
                                </Badge>
                              </div>
                            ))}
                          </TableCell>
                          <TableCell className="text-right align-middle">
                            {canCreate && (
                              <Button
                                size="sm"
                                onClick={() => {
                                  setErrorMsg(null)
                                  handlePOChange(po.id)
                                  setOpenModal(true)
                                }}
                                className="h-8 gap-1.5"
                              >
                                <Plus className="h-3.5 w-3.5" /> Terima Barang
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </div>
            <TablePaginationFooter
              totalItems={grnActivePag.totalItems}
              pageSize={grnActivePag.pageSize}
              currentPage={grnActivePag.currentPage}
              onPageChange={grnActivePag.setCurrentPage}
              itemLabel="PO"
            />
          </CardContent>
        </Card>
      ) : (
        <Card className="no-print">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
            <CardTitle className="text-base">
              Riwayat Bukti Penerimaan Barang / GRN ({filteredGRNs.length})
            </CardTitle>
            <PageSizeSelect id="grn-history-page-size" value={grnHistoryPag.pageSize} onChange={grnHistoryPag.setPageSize} />
          </CardHeader>
          <CardContent>
            <div className="border rounded-lg overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nomor GRN</TableHead>
                    <TableHead>Ref. Nomor PO</TableHead>
                    <TableHead>Nama Vendor</TableHead>
                    <TableHead>Surat Jalan Vendor</TableHead>
                    <TableHead>Tanggal Terima</TableHead>
                    <TableHead>Diterima Oleh</TableHead>
                    <TableHead className="text-center">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {grnHistoryPag.paginatedItems.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center py-6 text-slate-400">
                        Belum ada catatan penerimaan barang sesuai filter
                      </TableCell>
                    </TableRow>
                  ) : (
                    grnHistoryPag.paginatedItems.map((grn) => (
                      <TableRow key={grn.id}>
                        <TableCell className="font-bold text-emerald-700 font-mono">
                          {grn.grn_number}
                        </TableCell>
                        <TableCell className="font-mono text-xs">{grn.po.po_number}</TableCell>
                        <TableCell className="text-xs font-medium">{grn.po.vendor_name}</TableCell>
                        <TableCell className="text-xs text-slate-600">{grn.vendor_sj_no || '-'}</TableCell>
                        <TableCell className="text-xs text-slate-500">
                          {format(new Date(grn.received_date), 'dd/MM/yyyy HH:mm')}
                        </TableCell>
                        <TableCell className="text-xs text-slate-700">{grn.received_by}</TableCell>
                        <TableCell className="text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handlePrint(grn)}
                            className="h-8 gap-1.5"
                          >
                            <Printer className="h-3.5 w-3.5" /> Cetak GRN
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
            <TablePaginationFooter
              totalItems={grnHistoryPag.totalItems}
              pageSize={grnHistoryPag.pageSize}
              currentPage={grnHistoryPag.currentPage}
              onPageChange={grnHistoryPag.setCurrentPage}
              itemLabel="GRN"
            />
          </CardContent>
        </Card>
      )}

      {/* MODAL INPUT PENERIMAAN / GRN */}
      <Dialog open={openModal} onOpenChange={setOpenModal}>
        <DialogContent className="max-w-4xl" onClose={() => setOpenModal(false)}>
          <form onSubmit={handleSubmitGRN}>
            <DialogHeader>
              <DialogTitle>Input Penerimaan Barang (GRN) & Putaway</DialogTitle>
            </DialogHeader>

            <div className="space-y-4 py-2">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-50 p-3 rounded-lg border">
                <div>
                  <Label htmlFor="po_select">Pilih Purchase Order</Label>
                  <select
                    id="po_select"
                    className="w-full mt-1 border border-slate-300 rounded-md p-2 text-sm bg-white"
                    value={activePO?.id || selectedPOId}
                    onChange={(e) => handlePOChange(Number(e.target.value))}
                  >
                    {receivablePOs.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.po_number} - {p.vendor_name} ({p.status})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label htmlFor="vendor_sj">No. Surat Jalan Vendor</Label>
                  <Input
                    id="vendor_sj"
                    placeholder="e.g. SJ-VENDOR-9921"
                    value={vendorSjNo}
                    onChange={(e) => setVendorSjNo(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="received_by">Petugas Penerima Gudang</Label>
                  <Input
                    id="received_by"
                    required
                    value={receivedBy}
                    onChange={(e) => setReceivedBy(e.target.value)}
                  />
                </div>
              </div>

              {/* QC Kedatangan */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-emerald-50/50 p-3 rounded-lg border border-emerald-200 items-center">
                <div>
                  <Label htmlFor="arrival_temp" className="text-xs">
                    Suhu Kedatangan (Opsional / CCP)
                  </Label>
                  <Input
                    id="arrival_temp"
                    placeholder="e.g. 2-8°C atau 22°C"
                    className="h-8 text-xs mt-1 bg-white"
                    value={arrivalTemp}
                    onChange={(e) => setArrivalTemp(e.target.value)}
                  />
                </div>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer pt-4">
                  <input
                    type="checkbox"
                    checked={packagingOk}
                    onChange={(e) => setPackagingOk(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  Kemasan &amp; Segel Utuh (Baik)
                </label>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer pt-4">
                  <input
                    type="checkbox"
                    checked={coaAttached}
                    onChange={(e) => setCoaAttached(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  CoA (Certificate of Analysis) Terlampir
                </label>
              </div>

              {/* Outstanding items on PO banner */}
              {activePO && (
                <div className="bg-blue-50 border border-blue-200 p-3 rounded-md text-xs">
                  <div className="font-semibold text-blue-900 mb-1">
                    Item yang Belum Selesai Diterima pada PO Terpilih:
                  </div>
                  <div className="flex flex-wrap gap-4 text-blue-800">
                    {remainingPOItems.map((item) => (
                      <span key={item.id}>
                        • <strong>{item.item.item_name}</strong>: Dipesan {item.qty_ordered}, Sudah Diterima {item.qty_received} (<strong>Sisa Belum Diterima: {item.qty_ordered - item.qty_received}</strong>)
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Receipt Lines (Split batch & location) */}
              <div className="border rounded-lg p-3">
                <div className="flex justify-between items-center mb-2">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-800">
                      Rincian Batch & Alokasi Rak (Putaway)
                    </h4>
                    <p className="text-xs text-slate-500">
                      Bisa memasukkan banyak batch atau membagi ke beberapa lokasi rak (misal: 27-A Karantina sebelum QC rilis, atau langsung ke 01-A / 03-A).
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleLoadAllRemainingItems}
                      disabled={remainingPOItems.length === 0}
                      className="h-8 gap-1 text-xs"
                    >
                      Muat Semua Sisa Item PO ({remainingPOItems.length})
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleAddReceiptLine}
                      className="h-8 gap-1 text-xs"
                    >
                      <Plus className="h-3.5 w-3.5" /> Tambah Baris Batch
                    </Button>
                  </div>
                </div>

                <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                  {receiptLines.map((row, idx) => {
                    const targetLoc = locations.find((l) => l.id === row.location_id)
                    const todayStart = new Date()
                    todayStart.setHours(0, 0, 0, 0)
                    const minEdLimit = addMonths(todayStart, warehouseConfig.min_ed_months_receive)
                    const parsedEd = row.expired_date ? new Date(`${row.expired_date}T00:00:00`) : null
                    const isExpiredEd = Boolean(parsedEd && parsedEd <= todayStart)
                    const isShortEd = Boolean(parsedEd && !isExpiredEd && parsedEd < minEdLimit)
                    const edGuardWarning =
                      (isExpiredEd || isShortEd) && targetLoc?.is_salable
                        ? isExpiredEd
                          ? `ED sudah kadaluarsa — wajib diarahkan ke rak Non-Salable (Karantina / Expired)!`
                          : `ED < ${warehouseConfig.min_ed_months_receive} bulan — ${
                              warehouseConfig.block_short_ed_receive
                                ? 'DIBLOKIR masuk rak Salable! Pindahkan ke Karantina / Non-Salable.'
                                : 'Peringatan ED Pendek pada rak Salable.'
                            }`
                        : null

                    return (
                    <div
                      key={idx}
                      className="grid grid-cols-12 gap-2 bg-slate-50 p-2.5 rounded-md border items-center text-xs"
                    >
                      {/* Item (ONLY items with remaining unreceived qty) */}
                      <div className="col-span-3">
                        <Label className="text-[11px] text-slate-500">Item Obat (Belum Lunas)</Label>
                        <select
                          className="w-full border border-slate-300 rounded-md p-1.5 bg-white text-xs"
                          value={row.item_id}
                          onChange={(e) => handleLineChange(idx, 'item_id', Number(e.target.value))}
                        >
                          {remainingPOItems.map((pi) => (
                            <option key={pi.item_id} value={pi.item_id}>
                              {pi.item.item_code} - {pi.item.item_name} (Sisa: {pi.qty_ordered - pi.qty_received})
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Batch Number */}
                      <div className="col-span-2">
                        <Label className="text-[11px] text-slate-500">No. Batch</Label>
                        <Input
                          required
                          placeholder="e.g. BTC-241"
                          className="h-8 text-xs font-mono uppercase"
                          value={row.batch_number}
                          onChange={(e) =>
                            handleLineChange(idx, 'batch_number', e.target.value.toUpperCase())
                          }
                        />
                      </div>

                      {/* Expired Date */}
                      <div className="col-span-2">
                        <Label className="text-[11px] text-slate-500">Tgl. Expired (ED)</Label>
                        <Input
                          type="date"
                          required
                          className="h-8 text-xs font-mono"
                          value={row.expired_date}
                          onChange={(e) => handleLineChange(idx, 'expired_date', e.target.value)}
                        />
                      </div>

                      {/* Target Location / Bin */}
                      <div className="col-span-2">
                        <Label className="text-[11px] text-slate-500">Target Rak (Putaway)</Label>
                        <select
                          className="w-full border border-slate-300 rounded-md p-1.5 bg-white text-xs"
                          value={row.location_id}
                          onChange={(e) =>
                            handleLineChange(idx, 'location_id', Number(e.target.value))
                          }
                        >
                          {locations.map((loc) => (
                            <option key={loc.id} value={loc.id}>
                              {loc.bin_code} — {loc.zone_name.split('/')[0]} {loc.is_salable ? '✓' : '⚠️'}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Qty Received */}
                      <div className="col-span-1">
                        <Label className="text-[11px] text-slate-500">Qty</Label>
                        <Input
                          type="number"
                          min={1}
                          required
                          className="h-8 text-xs font-mono"
                          value={row.qty_received}
                          onChange={(e) =>
                            handleLineChange(idx, 'qty_received', Number(e.target.value))
                          }
                        />
                      </div>

                      {/* Split Batch & Delete */}
                      <div className="col-span-2 flex items-center justify-end gap-1 pt-4">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleSplitBatchLine(idx)}
                          title="Tambah baris batch lain untuk item ini dengan sisa qty"
                          className="h-8 px-2 text-[11px] gap-1"
                        >
                          <Plus className="h-3 w-3" /> Batch
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleRemoveReceiptLine(idx)}
                          disabled={receiptLines.length === 1}
                          className="h-8 w-8 p-0 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>

                      {edGuardWarning && (
                        <div className="col-span-12 flex items-center gap-1.5 rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-700">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                          <span>{edGuardWarning}</span>
                        </div>
                      )}
                    </div>
                  )
                  })}
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpenModal(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={loading}>
                {loading ? 'Menyimpan Penerimaan...' : 'Konfirmasi Penerimaan & Putaway'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* DEDICATED A4 PRINT VIEW FOR GRN (BUKTI PENERIMAAN BARANG) */}
      {printGRN && (() => {
        const grnPages = measuredGrnPages || [
          {
            pageNumber: 1,
            totalPages: 1,
            startIndex: 0,
            items: printGRN.items,
            isLastPage: true,
          },
        ]
        return (
        <>
        <div
          ref={grnMeasureRef}
          aria-hidden="true"
          className="no-print fixed -left-[9999px] top-0 w-[186mm] opacity-0 pointer-events-none bg-white text-black font-sans"
        >
          <div ref={grnHeightProbeRef} style={{ height: '266mm', width: '1px', position: 'absolute', top: 0, left: 0 }} />
          <div data-measure-doc={0}>
            <div data-measure-header="">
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
                    {warehouseConfig.cdob_ccp_active !== false && <div>No. Sertifikasi CDOB CCP : {warehouseConfig.cdob_ccp || ''}</div>}
                    <div>No. Sertifikasi CDOB : {warehouseConfig.cdob_lainnya || ''}</div>
                    {warehouseConfig.cdakb_active !== false && <div>No. Sertifikasi CDAKB : {warehouseConfig.cdakb_number || ''}</div>}
                  </div>
                </div>
                <div className="text-right flex flex-col items-end">
                  <div className="border-2 border-black px-3 py-1 font-bold text-xs uppercase tracking-wider mb-1.5">
                    BUKTI PENERIMAAN BARANG (GRN)
                  </div>
                  <Code128Barcode value={printGRN.grn_number} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 text-xs mb-3">
                <table className="w-full">
                  <tbody>
                    <tr><td className="font-semibold py-1 w-36">No. Purchase Order:</td><td className="font-mono font-bold">{printGRN.po.po_number}</td></tr>
                    <tr><td className="font-semibold py-1">Nama Vendor / PBF:</td><td>{printGRN.po.vendor_name}</td></tr>
                    <tr><td className="font-semibold py-1">No. Surat Jalan Vendor:</td><td>{printGRN.vendor_sj_no || '-'}</td></tr>
                  </tbody>
                </table>
                <table className="w-full">
                  <tbody>
                    <tr><td className="font-semibold py-1 w-36">Tanggal Penerimaan:</td><td>{format(new Date(printGRN.received_date), 'dd MMMM yyyy HH:mm')}</td></tr>
                    <tr><td className="font-semibold py-1">Diterima Oleh:</td><td className="font-bold">{printGRN.received_by}</td></tr>
                    <tr>
                      <td className="font-semibold py-1">QC Kedatangan:</td>
                      <td>
                        {printGRN.packaging_ok === false ? 'Kemasan Bermasalah' : 'Kemasan Utuh'}
                        {printGRN.arrival_temp ? ` · Suhu: ${printGRN.arrival_temp}` : ''}
                        {printGRN.coa_attached ? ' · CoA Terlampir' : ''}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div className="mb-3">
              <table className="w-full border-collapse border border-black text-xs">
                <thead data-measure-thead="">
                  <tr className="bg-slate-100">
                    <th className="border border-black p-2 text-center w-8">No</th>
                    <th className="border border-black p-2 text-left">Kode Item</th>
                    <th className="border border-black p-2 text-left">Nama Obat / Produk</th>
                    <th className="border border-black p-2 text-left">No. Batch</th>
                    <th className="border border-black p-2 text-center">Expired Date</th>
                    <th className="border border-black p-2 text-center">Target Bin / Rak</th>
                    <th className="border border-black p-2 text-right">Qty Diterima</th>
                    <th className="border border-black p-2 text-center">Satuan</th>
                  </tr>
                </thead>
                <tbody>
                  {printGRN.items.map((item, idx) => (
                    <tr key={item.id} data-measure-row="">
                      <td className="border border-black p-2 text-center">{idx + 1}</td>
                      <td className="border border-black p-2 font-mono font-bold">{item.item.item_code}</td>
                      <td className="border border-black p-2 font-medium">{item.item.item_name}</td>
                      <td className="border border-black p-2 font-mono font-bold">{item.batch_number}</td>
                      <td className="border border-black p-2 text-center font-mono">{format(new Date(item.expired_date), 'dd/MM/yyyy')}</td>
                      <td className="border border-black p-2 text-center font-bold font-mono">{item.location.bin_code}</td>
                      <td className="border border-black p-2 text-right font-bold font-mono">{item.qty_received}</td>
                      <td className="border border-black p-2 text-center">{item.item.uom}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div data-measure-sig="" className="grid grid-cols-2 gap-12 text-center text-xs mt-3 pt-1">
              <div><p className="font-semibold mb-[90px]">Penerima,</p><p className="border-t border-black pt-1 mx-12 font-bold">{printGRN.received_by}</p><p className="text-[10px]">Staf</p></div>
              <div><p className="font-semibold mb-[90px]">Apoteker Penanggung Jawab,</p><p className="border-t border-black pt-1 mx-12 font-bold">( {warehouseConfig.apj_name} )</p><p className="text-[10px]">STRA</p></div>
            </div>
            <div data-measure-footer="" className="mt-2 pt-1.5 border-t border-black/40 text-[9.5px] flex items-center justify-between font-mono">
              <span>No. GRN: <strong>{printGRN.grn_number}</strong> | No. PO: {printGRN.po.po_number}</span>
              <span>Halaman <strong>1 / 1</strong></span>
            </div>
          </div>
        </div>

        <div className="print-only p-0 text-black bg-white w-full font-sans">
          {grnPages.map((page) => (
          <div
            key={`grn-${printGRN.id}-p${page.pageNumber}`}
            className="print-do-page"
          >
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
                BUKTI PENERIMAAN BARANG (GRN)
              </div>
              <Code128Barcode value={printGRN.grn_number} />
            </div>
          </div>

          {/* Meta Info */}
          <div className="grid grid-cols-2 gap-4 text-xs mb-3">
            <table className="w-full">
              <tbody>
                <tr>
                  <td className="font-semibold py-1 w-36">No. Purchase Order:</td>
                  <td className="font-mono font-bold">{printGRN.po.po_number}</td>
                </tr>
                <tr>
                  <td className="font-semibold py-1">Nama Vendor / PBF:</td>
                  <td>{printGRN.po.vendor_name}</td>
                </tr>
                <tr>
                  <td className="font-semibold py-1">No. Surat Jalan Vendor:</td>
                  <td>{printGRN.vendor_sj_no || '-'}</td>
                </tr>
              </tbody>
            </table>
            <table className="w-full">
              <tbody>
                <tr>
                  <td className="font-semibold py-1 w-36">Tanggal Penerimaan:</td>
                  <td>{format(new Date(printGRN.received_date), 'dd MMMM yyyy HH:mm')}</td>
                </tr>
                <tr>
                  <td className="font-semibold py-1">Diterima Oleh:</td>
                  <td className="font-bold">{printGRN.received_by}</td>
                </tr>
                <tr>
                  <td className="font-semibold py-1">QC Kedatangan:</td>
                  <td>
                    {printGRN.packaging_ok === false ? 'Kemasan Bermasalah' : 'Kemasan Utuh'}
                    {printGRN.arrival_temp ? ` · Suhu: ${printGRN.arrival_temp}` : ''}
                    {printGRN.coa_attached ? ' · CoA Terlampir' : ''}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Items Table */}
          <div className="mb-3">
            <table className="w-full border-collapse border border-black text-xs">
              <thead>
                <tr className="bg-slate-100">
                  <th className="border border-black p-2 text-center w-8">No</th>
                  <th className="border border-black p-2 text-left">Kode Item</th>
                  <th className="border border-black p-2 text-left">Nama Obat / Produk</th>
                  <th className="border border-black p-2 text-left">No. Batch</th>
                  <th className="border border-black p-2 text-center">Expired Date</th>
                  <th className="border border-black p-2 text-center">Target Bin / Rak</th>
                  <th className="border border-black p-2 text-right">Qty Diterima</th>
                  <th className="border border-black p-2 text-center">Satuan</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((item, idx) => (
                  <tr
                    key={item.id}
                    className="break-inside-avoid"
                    style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
                  >
                    <td className="border border-black p-2 text-center">{page.startIndex + idx + 1}</td>
                    <td className="border border-black p-2 font-mono font-bold">{item.item.item_code}</td>
                    <td className="border border-black p-2 font-medium">{item.item.item_name}</td>
                    <td className="border border-black p-2 font-mono font-bold">{item.batch_number}</td>
                    <td className="border border-black p-2 text-center font-mono">
                      {format(new Date(item.expired_date), 'dd/MM/yyyy')}
                    </td>
                    <td className="border border-black p-2 text-center font-bold font-mono">
                      {item.location.bin_code}
                    </td>
                    <td className="border border-black p-2 text-right font-bold font-mono">
                      {item.qty_received}
                    </td>
                    <td className="border border-black p-2 text-center">{item.item.uom}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Signature Blocks (only on last page) */}
          {page.isLastPage && (
          <div
            className="grid grid-cols-2 gap-12 text-center text-xs mt-3 pt-1 break-inside-avoid"
            style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
          >
            <div>
              <p className="font-semibold mb-[90px]">Penerima,</p>
              <p className="border-t border-black pt-1 mx-12 font-bold">{printGRN.received_by}</p>
              <p className="text-[10px] text-slate-500">
                {userRoleByName[printGRN.received_by.trim().toLowerCase()] ||
                  currentUserRoleLabel ||
                  'Petugas Gudang'}
              </p>
            </div>
            <div>
              <p className="font-semibold mb-[90px]">Apoteker Penanggung Jawab,</p>
              <p className="border-t border-black pt-1 mx-12 font-bold">( {warehouseConfig.apj_name} )</p>
              <p className="text-[10px] text-slate-500">STRA: {warehouseConfig.apj_stra}</p>
            </div>
          </div>
          )}
          </div>
          <div className="mt-2 pt-1.5 border-t border-black/40 text-[9.5px] leading-tight flex items-center justify-between font-mono">
            <span>
              No. GRN: <strong>{printGRN.grn_number}</strong> | No. PO: {printGRN.po.po_number}
            </span>
            <span>
              Halaman <strong>{page.pageNumber} / {page.totalPages}</strong>
            </span>
          </div>
          </div>
          ))}
        </div>
        </>
        )
      })()}
    </div>
  )
}
