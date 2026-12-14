'use client'

import React, { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import * as XLSX from 'xlsx'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import {
  cancelOutboundOrder,
  startOutboundPicking,
  startWavePicking,
  completeOutboundPacking,
  completeWavePacking,
} from '@/lib/actions'
import {
  DEFAULT_WAREHOUSE_CONFIG,
  isCCPItem,
  type ContactLicenseDTO,
  type WarehouseConfigDTO,
} from '@/lib/cdob-types'
import ViewTabs, { type ViewMode } from '@/components/view-tabs'
import HistoryDateFilter, { getCurrentMonthDateRange } from '@/components/history-date-filter'
import Code128Barcode from '@/components/code128-barcode'
import { exportSheetWithHeaders } from '@/lib/excel-export'
import { measureDomPrintPages, type MeasuredPrintPage } from '@/lib/print-pagination'
import { PageSizeSelect, TablePaginationFooter, usePagination } from '@/components/table-pagination'
import { Search, Printer, Download, CheckCircle2, AlertCircle, Eye, XCircle, Layers, ScanLine, Send } from 'lucide-react'
import { format } from 'date-fns'

interface MasterItemSimple {
  id: number
  item_code: string
  item_name: string
  uom: string
  default_zone_code: string
  sale_price?: number
}

interface CustomerOption {
  id: number
  contact_code: string
  name: string
  address: string | null
  licenses?: ContactLicenseDTO[]
}

interface AllocationDetail {
  id: number
  outbound_id: number
  inventory_batch_id: number
  item_id: number
  bin_code: string
  batch_number: string
  expired_date: Date
  qty_allocated: number
  item: MasterItemSimple
}

interface OutboundOrderWithDetails {
  id: number
  do_number: string
  customer_name: string
  destination: string
  order_date: Date
  status: string
  source_zone_code?: string | null
  allocations: AllocationDetail[]
  shipments: { id: number; shipment_number: string }[]
}

export default function OutboundClient({
  initialOutbounds,
  warehouseConfig = DEFAULT_WAREHOUSE_CONFIG,
  canOperate = true,
  canCancel = true,
}: {
  initialOutbounds: OutboundOrderWithDetails[]
  masterItems: MasterItemSimple[]
  customers?: CustomerOption[]
  warehouseConfig?: WarehouseConfigDTO
  canOperate?: boolean
  canCancel?: boolean
}) {
  const router = useRouter()
  const [outbounds, setOutbounds] = useState<OutboundOrderWithDetails[]>(initialOutbounds)
  useEffect(() => {
    setOutbounds(initialOutbounds)
  }, [initialOutbounds])
  const [pickingOrderId, setPickingOrderId] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const [view, setView] = useState<'allocated' | 'picking' | 'packing' | 'history'>('allocated')
  const defaultRange = getCurrentMonthDateRange()
  const [historyFrom, setHistoryFrom] = useState(defaultRange.from)
  const [historyTo, setHistoryTo] = useState(defaultRange.to)
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'ALL' | 'SHIPPED' | 'CANCELLED'>('ALL')
  const [openDetailModal, setOpenDetailModal] = useState(false)
  const [selectedOrder, setSelectedOrder] = useState<OutboundOrderWithDetails | null>(null)
  const [printOrder, setPrintOrder] = useState<OutboundOrderWithDetails | null>(null)
  const [doPrintTriggerId, setDoPrintTriggerId] = useState(0)
  const [measuredDoPages, setMeasuredDoPages] = useState<MeasuredPrintPage<AllocationDetail>[] | null>(null)
  const doMeasureRef = useRef<HTMLDivElement | null>(null)
  const doHeightProbeRef = useRef<HTMLDivElement | null>(null)

  const [cancellingId, setCancellingId] = useState<number | null>(null)
  const [selectedWaveIds, setSelectedWaveIds] = useState<number[]>([])
  const [waveLoading, setWaveLoading] = useState(false)
  const [printWaveOrders, setPrintWaveOrders] = useState<OutboundOrderWithDetails[] | null>(null)
  const [verifyPackingOrders, setVerifyPackingOrders] = useState<OutboundOrderWithDetails[]>([])
  const [verifiedAllocIds, setVerifiedAllocIds] = useState<number[]>([])
  const [scanInput, setScanInput] = useState('')
  const [scanFeedback, setScanFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [packingSubmitting, setPackingSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const handlePrint = (order: OutboundOrderWithDetails) => {
    setPrintWaveOrders(null)
    setPrintOrder(order)
    setMeasuredDoPages(null)
    setDoPrintTriggerId((c) => c + 1)
  }

  useEffect(() => {
    if (!printOrder || doPrintTriggerId === 0) return
    let raf1 = 0
    let raf2 = 0
    let timer: ReturnType<typeof setTimeout> | null = null

    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const pages = measureDomPrintPages(
          doMeasureRef.current,
          doHeightProbeRef.current,
          0,
          printOrder.allocations
        )
        setMeasuredDoPages(pages)
        timer = setTimeout(() => window.print(), 80)
      })
    })

    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
      if (timer) clearTimeout(timer)
    }
  }, [printOrder, doPrintTriggerId])

  const handlePrintWave = (orders: OutboundOrderWithDetails[]) => {
    if (orders.length === 0) return
    setPrintOrder(null)
    setPrintWaveOrders(orders)
    setTimeout(() => {
      window.print()
    }, 200)
  }

  const lockedPackingOrder =
    view === 'packing' && selectedWaveIds.length > 0
      ? outbounds.find((o) => o.id === selectedWaveIds[0] && o.status === 'PACKED') || null
      : null
  const lockedPackingCustomerKey = lockedPackingOrder
    ? lockedPackingOrder.customer_name.trim().toLowerCase()
    : null

  const toggleWaveId = (id: number) => {
    const target = outbounds.find((o) => o.id === id)
    if (!target) return
    setSelectedWaveIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id)
      if (view === 'packing' && prev.length > 0) {
        const first = outbounds.find((o) => o.id === prev[0])
        if (
          first &&
          first.customer_name.trim().toLowerCase() !== target.customer_name.trim().toLowerCase()
        ) {
          setErrorMsg('Gabung pengiriman di tab Packing hanya bisa memilih DO dengan Customer yang sama.')
          return prev
        }
      }
      setErrorMsg(null)
      return [...prev, id]
    })
  }

  const handleStartWavePicking = async () => {
    if (selectedWaveIds.length === 0) return
    setWaveLoading(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    const res = await startWavePicking(selectedWaveIds)
    if (res.success) {
      const movedIds = [...selectedWaveIds]
      setOutbounds((prev) =>
        prev.map((o) => (movedIds.includes(o.id) ? { ...o, status: 'PICKING' } : o))
      )
      setSelectedWaveIds([])
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal memulai Wave Picking')
    }
    setWaveLoading(false)
  }

  const openVerifyPackingModal = (ordersInput: OutboundOrderWithDetails | OutboundOrderWithDetails[]) => {
    const list = Array.isArray(ordersInput) ? ordersInput : [ordersInput]
    if (list.length === 0) return
    setVerifyPackingOrders(list)
    setVerifiedAllocIds([])
    setScanInput('')
    setScanFeedback(null)
  }

  const allVerifyAllocations = verifyPackingOrders.flatMap((o) =>
    o.allocations.map((alloc) => ({ order: o, alloc }))
  )

  const consolidateAllocations = (orders: OutboundOrderWithDetails[]) => {
    const map = new Map<
      string,
      {
        key: string
        bin_code: string
        batch_number: string
        expired_date: Date
        item: MasterItemSimple
        totalQty: number
        allocIds: number[]
        doBreakdown: { do_number: string; customer_name: string; qty: number }[]
      }
    >()
    for (const order of orders) {
      for (const alloc of order.allocations) {
        const key = `${alloc.bin_code}__${alloc.item_id}__${alloc.batch_number}`
        const existing = map.get(key)
        if (existing) {
          existing.totalQty += alloc.qty_allocated
          existing.allocIds.push(alloc.id)
          const existingDo = existing.doBreakdown.find((d) => d.do_number === order.do_number)
          if (existingDo) existingDo.qty += alloc.qty_allocated
          else
            existing.doBreakdown.push({
              do_number: order.do_number,
              customer_name: order.customer_name,
              qty: alloc.qty_allocated,
            })
        } else {
          map.set(key, {
            key,
            bin_code: alloc.bin_code,
            batch_number: alloc.batch_number,
            expired_date: alloc.expired_date,
            item: alloc.item,
            totalQty: alloc.qty_allocated,
            allocIds: [alloc.id],
            doBreakdown: [
              {
                do_number: order.do_number,
                customer_name: order.customer_name,
                qty: alloc.qty_allocated,
              },
            ],
          })
        }
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => a.bin_code.localeCompare(b.bin_code) || a.item.item_name.localeCompare(b.item.item_name)
    )
  }

  const consolidatedVerifyGroups = consolidateAllocations(verifyPackingOrders)

  const handleScanMatch = (rawCode: string) => {
    if (verifyPackingOrders.length === 0) return
    const code = rawCode.trim().toLowerCase()
    if (!code) return
    const matches = allVerifyAllocations
      .map((x) => x.alloc)
      .filter((a) => a.bin_code.toLowerCase() === code || a.batch_number.toLowerCase() === code)
    if (matches.length === 0) {
      setScanFeedback({ type: 'err', text: `Kode "${rawCode.trim()}" tidak cocok dengan Bin atau Batch di DO terpilih.` })
      return
    }
    const newlyVerified = matches.filter((m) => !verifiedAllocIds.includes(m.id))
    const targetIds = newlyVerified.length > 0 ? newlyVerified.map((m) => m.id) : matches.map((m) => m.id)
    setVerifiedAllocIds((prev) => Array.from(new Set([...prev, ...targetIds])))
    setScanInput('')
    setScanFeedback({
      type: 'ok',
      text: `Terverifikasi ${matches.map((m) => `${m.bin_code} / ${m.batch_number}`).join(', ')}`,
    })
  }

  const handleConfirmVerifyPacking = async () => {
    if (verifyPackingOrders.length === 0) return
    setPackingSubmitting(true)
    setErrorMsg(null)
    const res =
      verifyPackingOrders.length === 1
        ? await completeOutboundPacking(verifyPackingOrders[0].id)
        : await completeWavePacking(verifyPackingOrders.map((o) => o.id))
    if (res.success) {
      const packedIds = verifyPackingOrders.map((o) => o.id)
      setOutbounds((prev) =>
        prev.map((o) => (packedIds.includes(o.id) ? { ...o, status: 'PACKED' } : o))
      )
      setVerifyPackingOrders([])
      setSelectedWaveIds([])
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal menyelesaikan packing')
    }
    setPackingSubmitting(false)
  }

  const handleSendPackedToShipment = (ids: number[]) => {
    const selected = outbounds.filter((o) => ids.includes(o.id) && o.status === 'PACKED')
    if (selected.length === 0) return
    const uniqueCust = new Set(selected.map((o) => o.customer_name.trim().toLowerCase()))
    if (uniqueCust.size > 1) {
      setErrorMsg('Gabung pengiriman hanya bisa memilih DO untuk Customer / Klinik yang sama.')
      return
    }
    setErrorMsg(null)
    window.location.href = `/shipment?doIds=${selected.map((o) => o.id).join(',')}`
  }

  const handleCancelOrder = async (order: OutboundOrderWithDetails) => {
    if (
      !window.confirm(
        `Batalkan DO ${order.do_number} (${order.customer_name})? Reservasi batch akan dikembalikan ke stok tersedia dan order akan dikembalikan ke Permintaan Barang (OPEN).`
      )
    ) {
      return
    }
    setCancellingId(order.id)
    setErrorMsg(null)
    setSuccessMsg(null)

    const res = await cancelOutboundOrder(order.id)
    if (res.success) {
      setSuccessMsg(
        res.request_number
          ? `Order ${order.do_number} berhasil dibatalkan, reservasi stok dikembalikan, dan masuk ke Permintaan Barang (${res.request_number}).`
          : `Order ${order.do_number} berhasil dibatalkan dan reservasi stok telah dikembalikan.`
      )
      setOpenDetailModal(false)
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal membatalkan DO')
    }
    setCancellingId(null)
  }

  const allocatedCount = outbounds.filter((o) => o.status === 'ALLOCATED').length
  const pickingCount = outbounds.filter((o) => o.status === 'PICKING').length
  const packingCount = outbounds.filter((o) => o.status === 'PACKED').length
  const historyCount = outbounds.filter((o) => {
    if (o.status !== 'SHIPPED' && o.status !== 'CANCELLED') return false
    const ordDay = format(new Date(o.order_date), 'yyyy-MM-dd')
    if (historyFrom && ordDay < historyFrom) return false
    if (historyTo && ordDay > historyTo) return false
    return true
  }).length

  const filteredOutbounds = outbounds.filter((o) => {
    if (view === 'allocated') {
      if (o.status !== 'ALLOCATED') return false
    } else if (view === 'picking') {
      if (o.status !== 'PICKING') return false
    } else if (view === 'packing') {
      if (o.status !== 'PACKED') return false
    } else {
      if (o.status !== 'SHIPPED' && o.status !== 'CANCELLED') return false
      if (historyStatusFilter !== 'ALL' && o.status !== historyStatusFilter) return false
      const ordDay = format(new Date(o.order_date), 'yyyy-MM-dd')
      if (historyFrom && ordDay < historyFrom) return false
      if (historyTo && ordDay > historyTo) return false
    }
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (
      o.do_number.toLowerCase().includes(q) ||
      o.customer_name.toLowerCase().includes(q) ||
      o.destination.toLowerCase().includes(q) ||
      o.status.toLowerCase().includes(q)
    )
  })

  const outPag = usePagination(filteredOutbounds, 10)

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto print:p-0 print:space-y-0 print:max-w-none">
      <div className="no-print flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Pengeluaran Barang
          </h1>
          <p className="text-sm text-slate-500">
            Pengeluaran otomatis berdasarkan First-Expired First-Out (FEFO) dari zona salable (01 Cold, 02 Cool, 03 Ambient). Batch expired / karantina dilarang dialokasikan.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={() => {
              const rows = filteredOutbounds.flatMap((o) =>
                o.allocations.map((a) => ({
                  ContactName: o.customer_name,
                  DONumber: o.do_number,
                  Status: o.status,
                  Reference: `BATCH:${a.batch_number}`,
                  OrderDate: format(new Date(o.order_date), 'yyyy-MM-dd'),
                  DueDate: format(new Date(o.order_date), 'yyyy-MM-dd'),
                  InventoryItemCode: a.item.item_code,
                  Description: `${a.item.item_name} (Batch ${a.batch_number})`,
                  Quantity: a.qty_allocated,
                  UnitAmount: a.item.sale_price ?? 0,
                }))
              )
              exportSheetWithHeaders(
                rows,
                ['ContactName', 'DONumber', 'Status', 'Reference', 'OrderDate', 'DueDate', 'InventoryItemCode', 'Description', 'Quantity', 'UnitAmount'],
                'Outbound_DO',
                'pengeluaran_barang',
                view === 'history' ? 'history' : 'active'
              )
            }}
            className="flex items-center gap-2 text-xs"
          >
            <Download className="h-4 w-4" /> Export Excel
          </Button>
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
            placeholder="Cari No. DO, Customer, Alamat Customer..."
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {view === 'history' && (
          <>
            <select
              aria-label="Filter Status History Pengeluaran"
              className="border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-10"
              value={historyStatusFilter}
              onChange={(e) =>
                setHistoryStatusFilter(e.target.value as 'ALL' | 'SHIPPED' | 'CANCELLED')
              }
            >
              <option value="ALL">Semua Status</option>
              <option value="SHIPPED">SHIPPED</option>
              <option value="CANCELLED">CANCELLED</option>
            </select>
            <HistoryDateFilter
              from={historyFrom}
              to={historyTo}
              onFromChange={setHistoryFrom}
              onToChange={setHistoryTo}
              defaultFrom={defaultRange.from}
              defaultTo={defaultRange.to}
              labelPrefix="History Pengeluaran"
            />
          </>
        )}
      </div>

      <div className="no-print flex border-b border-slate-200 overflow-x-auto">
        {(
          [
            { key: 'allocated', label: 'Allocated', count: allocatedCount },
            { key: 'picking', label: 'Picking', count: pickingCount },
            { key: 'packing', label: 'Packing (Siap Kirim)', count: packingCount },
            { key: 'history', label: 'History (Shipped / Cancelled)', count: historyCount },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => {
              setView(t.key)
              setSelectedWaveIds([])
              outPag.setCurrentPage(1)
            }}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
              view === t.key
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t.label}
            <span
              className={`ml-2 rounded-full px-2 py-0.5 text-xs ${
                view === t.key ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-600'
              }`}
            >
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {/* BATCH ACTION BAR (ALLOCATED / PICKING / PACKING TABS) */}
      {view === 'allocated' && canOperate && (
        <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs">
          <div className="flex items-center gap-2 text-blue-900">
            <Layers className="h-4 w-4 text-blue-600" />
            <span>
              <strong>Wave Picking:</strong> Pilih beberapa DO di bawah untuk mulai picking &amp; cetak daftar ambil rak gabungan per zona/bin.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono font-semibold text-blue-800">{selectedWaveIds.length} DO dipilih</span>
            <Button
              size="sm"
              variant="outline"
              disabled={selectedWaveIds.length === 0}
              onClick={() => handlePrintWave(outbounds.filter((o) => selectedWaveIds.includes(o.id)))}
              className="h-7 text-xs gap-1 bg-white"
            >
              <Printer className="h-3.5 w-3.5" /> Cetak Wave List
            </Button>
            <Button
              size="sm"
              disabled={selectedWaveIds.length === 0 || waveLoading}
              onClick={handleStartWavePicking}
              className="h-7 text-xs gap-1 bg-blue-600 hover:bg-blue-700"
            >
              <Layers className="h-3.5 w-3.5" /> {waveLoading ? 'Memproses...' : 'Mulai Wave Picking'}
            </Button>
          </div>
        </div>
      )}

      {view === 'picking' && canOperate && (
        <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs">
          <div className="flex items-center gap-2 text-emerald-900">
            <ScanLine className="h-4 w-4 text-emerald-600" />
            <span>
              <strong>Batch Selesai Picking → Packing:</strong> Pilih beberapa DO untuk verifikasi &amp; selesaikan packing sekaligus.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono font-semibold text-emerald-800">{selectedWaveIds.length} DO dipilih</span>
            <Button
              size="sm"
              variant="outline"
              disabled={selectedWaveIds.length === 0}
              onClick={() => handlePrintWave(outbounds.filter((o) => selectedWaveIds.includes(o.id)))}
              className="h-7 text-xs gap-1 bg-white"
            >
              <Printer className="h-3.5 w-3.5" /> Cetak Wave List
            </Button>
            <Button
              size="sm"
              disabled={selectedWaveIds.length === 0}
              onClick={() => openVerifyPackingModal(outbounds.filter((o) => selectedWaveIds.includes(o.id)))}
              className="h-7 text-xs gap-1 bg-emerald-600 hover:bg-emerald-700"
            >
              <ScanLine className="h-3.5 w-3.5" /> Selesai Packing ({selectedWaveIds.length} DO)
            </Button>
          </div>
        </div>
      )}

      {view === 'packing' && canOperate && (
        <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-indigo-900">
            <Send className="h-4 w-4 text-indigo-600" />
            <span>
              <strong>Batch Siap Kirim → Shipment:</strong> Hanya DO dengan <strong>Customer yang sama</strong> yang bisa digabung ke 1 nomor pengiriman.
            </span>
            {lockedPackingOrder && (
              <Badge variant="default" className="bg-indigo-100 text-indigo-800 border-indigo-300">
                Customer terkunci: {lockedPackingOrder.customer_name}
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono font-semibold text-indigo-800">{selectedWaveIds.length} DO dipilih</span>
            {selectedWaveIds.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setSelectedWaveIds([])}
                className="h-7 px-2 text-xs text-slate-600"
              >
                Reset
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={selectedWaveIds.length === 0}
              onClick={() => handlePrintWave(outbounds.filter((o) => selectedWaveIds.includes(o.id)))}
              className="h-7 text-xs gap-1 bg-white"
            >
              <Printer className="h-3.5 w-3.5" /> Cetak Daftar Gabungan
            </Button>
            <Button
              size="sm"
              disabled={selectedWaveIds.length === 0}
              onClick={() => handleSendPackedToShipment(selectedWaveIds)}
              className="h-7 text-xs gap-1 bg-indigo-600 hover:bg-indigo-700"
            >
              <Send className="h-3.5 w-3.5" /> Proses Kirim ({selectedWaveIds.length} DO)
            </Button>
          </div>
        </div>
      )}

      {/* TABLE OUTBOUND ORDERS */}
      <Card className="no-print">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base">Daftar Order Pengeluaran / DO ({filteredOutbounds.length})</CardTitle>
          <PageSizeSelect id="outbound-page-size" value={outPag.pageSize} onChange={outPag.setPageSize} />
        </CardHeader>
        <CardContent>
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  {view !== 'history' && canOperate && (
                    <TableHead className="w-10 text-center">
                      {(() => {
                        const targetPackCust =
                          view === 'packing'
                            ? lockedPackingCustomerKey ||
                              outPag.paginatedItems[0]?.customer_name.trim().toLowerCase() ||
                              null
                            : null
                        const eligibleHeaderItems =
                          view === 'packing'
                            ? targetPackCust
                              ? filteredOutbounds.filter(
                                  (o) => o.customer_name.trim().toLowerCase() === targetPackCust
                                )
                              : []
                            : outPag.paginatedItems
                        const allChecked =
                          eligibleHeaderItems.length > 0 &&
                          eligibleHeaderItems.every((o) => selectedWaveIds.includes(o.id))
                        return (
                          <input
                            type="checkbox"
                            disabled={eligibleHeaderItems.length === 0}
                            aria-label={
                              view === 'packing'
                                ? 'Pilih semua DO untuk customer yang sama'
                                : 'Pilih semua DO di halaman ini'
                            }
                            title={
                              view === 'packing'
                                ? 'Pilih semua DO Siap Kirim untuk 1 Customer yang sama'
                                : 'Pilih semua DO di halaman ini'
                            }
                            checked={allChecked}
                            onChange={(e) => {
                              const ids = eligibleHeaderItems.map((o) => o.id)
                              if (e.target.checked) {
                                setSelectedWaveIds((prev) =>
                                  view === 'packing' ? ids : Array.from(new Set([...prev, ...ids]))
                                )
                              } else {
                                setSelectedWaveIds((prev) =>
                                  view === 'packing' ? [] : prev.filter((id) => !ids.includes(id))
                                )
                              }
                            }}
                          />
                        )
                      })()}
                    </TableHead>
                  )}
                  <TableHead>Nomor DO</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Alamat Customer</TableHead>
                  <TableHead>Tanggal Order</TableHead>
                  <TableHead className="text-center">Alokasi Batch</TableHead>
                  <TableHead className="text-center">Status</TableHead>
                  <TableHead className="text-center">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {outPag.paginatedItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={view !== 'history' && canOperate ? 8 : 7} className="text-center py-6 text-slate-400">
                      Belum ada order pengeluaran
                    </TableCell>
                  </TableRow>
                ) : (
                  outPag.paginatedItems.map((order) => {
                    const totalQty = order.allocations.reduce((acc, a) => acc + a.qty_allocated, 0)
                    const isDifferentPackingCustomer =
                      view === 'packing' &&
                      Boolean(
                        lockedPackingCustomerKey &&
                          order.customer_name.trim().toLowerCase() !== lockedPackingCustomerKey
                      )
                    return (
                      <TableRow key={order.id} className={isDifferentPackingCustomer ? 'opacity-60' : ''}>
                        {view !== 'history' && canOperate && (
                          <TableCell className="text-center">
                            <input
                              type="checkbox"
                              aria-label={`Pilih ${order.do_number}`}
                              disabled={isDifferentPackingCustomer}
                              title={
                                isDifferentPackingCustomer
                                  ? 'Tidak dapat digabung: Customer berbeda dengan DO yang sudah dipilih'
                                  : undefined
                              }
                              checked={selectedWaveIds.includes(order.id)}
                              onChange={() => toggleWaveId(order.id)}
                            />
                          </TableCell>
                        )}
                        <TableCell className="font-bold text-blue-700 font-mono">
                          <div>{order.do_number}</div>
                          {order.source_zone_code && (
                            <Badge className="mt-0.5 text-[10px] font-sans bg-indigo-100 text-indigo-800 border-indigo-200 hover:bg-indigo-100">
                              {order.source_zone_code.includes('-') ? `BIN ${order.source_zone_code}` : `ZONA ${order.source_zone_code}`} (RAB)
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="font-semibold text-slate-900">
                          {order.customer_name}
                        </TableCell>
                        <TableCell className="text-xs text-slate-600">{order.destination}</TableCell>
                        <TableCell className="text-xs text-slate-500">
                          {format(new Date(order.order_date), 'dd/MM/yyyy HH:mm')}
                        </TableCell>
                        <TableCell className="text-center">
                          <span className="text-xs font-mono font-medium">
                            {order.allocations.length} Alokasi ({totalQty} Qty)
                          </span>
                        </TableCell>
                        <TableCell className="text-center">
                          {order.status === 'SHIPPED' ? (
                            <Badge variant="success">SHIPPED</Badge>
                          ) : order.status === 'CANCELLED' ? (
                            <Badge variant="danger">CANCELLED</Badge>
                          ) : order.status === 'PACKED' ? (
                            <Badge variant="success">PACKED (SIAP KIRIM)</Badge>
                          ) : order.status === 'PICKING' ? (
                            <Badge variant="default">PICKING</Badge>
                          ) : (
                            <Badge variant="warning">ALLOCATED (RESERVED)</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-col items-end gap-1 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              {canOperate && order.status === 'ALLOCATED' && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={pickingOrderId === order.id}
                                  onClick={async () => {
                                    if (pickingOrderId === order.id) return
                                    setPickingOrderId(order.id)
                                    setErrorMsg(null)
                                    try {
                                      const res = await startOutboundPicking(order.id)
                                      if (res.success) {
                                        setOutbounds((prev) =>
                                          prev.map((o) =>
                                            o.id === order.id ? { ...o, status: 'PICKING' } : o
                                          )
                                        )
                                        router.refresh()
                                      } else {
                                        setErrorMsg(res.error || 'Gagal memulai picking')
                                      }
                                    } finally {
                                      setPickingOrderId(null)
                                    }
                                  }}
                                  className="h-7 text-xs text-blue-700 border-blue-200 hover:bg-blue-50"
                                >
                                  {pickingOrderId === order.id ? 'Memproses...' : 'Mulai Picking'}
                                </Button>
                              )}
                              {canOperate && order.status === 'PICKING' && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => openVerifyPackingModal(order)}
                                  className="h-7 text-xs text-emerald-700 border-emerald-200 hover:bg-emerald-50 gap-1"
                                >
                                  <ScanLine className="h-3.5 w-3.5" /> Selesai Packing
                                </Button>
                              )}
                              {canOperate && order.status === 'PACKED' && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => handleSendPackedToShipment([order.id])}
                                  className="h-7 text-xs text-indigo-700 border-indigo-200 hover:bg-indigo-50 gap-1"
                                >
                                  <Send className="h-3.5 w-3.5" /> Kirim
                                </Button>
                              )}
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  setSelectedOrder(order)
                                  setOpenDetailModal(true)
                                }}
                                className="h-7 gap-1 text-xs"
                              >
                                <Eye className="h-3.5 w-3.5" /> Detail
                              </Button>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Button
                                variant="default"
                                size="sm"
                                onClick={() => handlePrint(order)}
                                className="h-7 gap-1 text-xs bg-slate-800 hover:bg-slate-900"
                              >
                                <Printer className="h-3.5 w-3.5" /> Picking List
                              </Button>
                              {order.status === 'ALLOCATED' && canCancel && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={cancellingId === order.id}
                                  onClick={() => handleCancelOrder(order)}
                                  className="h-7 gap-1 text-xs text-rose-600 border-rose-200 hover:bg-rose-50"
                                >
                                  <XCircle className="h-3.5 w-3.5" />
                                  {cancellingId === order.id ? 'Membatalkan...' : 'Batalkan'}
                                </Button>
                              )}
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>
          <TablePaginationFooter
            totalItems={outPag.totalItems}
            pageSize={outPag.pageSize}
            currentPage={outPag.currentPage}
            onPageChange={outPag.setCurrentPage}
            itemLabel="DO"
          />
        </CardContent>
      </Card>

      {/* DETAIL ORDER & ALLOCATIONS MODAL */}
      <Dialog open={openDetailModal} onOpenChange={setOpenDetailModal}>
        <DialogContent className="max-w-3xl" onClose={() => setOpenDetailModal(false)}>
          {selectedOrder && (
            <div>
              <DialogHeader>
                <div className="flex items-center justify-between">
                  <DialogTitle>Rincian Alokasi FEFO: {selectedOrder.do_number}</DialogTitle>
                  <Badge
                    variant={
                      selectedOrder.status === 'SHIPPED'
                        ? 'success'
                        : selectedOrder.status === 'CANCELLED'
                        ? 'danger'
                        : 'warning'
                    }
                  >
                    {selectedOrder.status}
                  </Badge>
                </div>
              </DialogHeader>

              <div className="grid grid-cols-2 gap-2 text-xs py-2 bg-slate-50 p-3 rounded-md mb-4 border">
                <div>
                  <span className="text-slate-500">Customer: </span>
                  <strong className="text-slate-800">{selectedOrder.customer_name}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Tujuan: </span>
                  <strong className="text-slate-800">{selectedOrder.destination}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Tanggal Order: </span>
                  <span>{format(new Date(selectedOrder.order_date), 'dd MMMM yyyy HH:mm')}</span>
                </div>
                <div>
                  <span className="text-slate-500">Status Fisik: </span>
                  <span
                    className={`font-semibold ${
                      selectedOrder.status === 'CANCELLED'
                        ? 'text-rose-700'
                        : selectedOrder.status === 'SHIPPED'
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }`}
                  >
                    {selectedOrder.status === 'ALLOCATED'
                      ? 'Stok Tersedia Direservasi (Belum Terpotong Fisik)'
                      : selectedOrder.status === 'CANCELLED'
                      ? 'Order Dibatalkan — Reservasi Stok Telah Dikembalikan'
                      : 'Stok Fisik Telah Dipotong & Dikirim'}
                  </span>
                </div>
              </div>

              <h4 className="text-xs font-semibold text-slate-700 uppercase tracking-wider mb-2">
                Batch & Lokasi Rak yang Terpilih oleh Engine FEFO
              </h4>
              <div className="border rounded-md overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Kode Rak (Bin)</TableHead>
                      <TableHead>Kode Item</TableHead>
                      <TableHead>Nama Obat</TableHead>
                      <TableHead>No. Batch</TableHead>
                      <TableHead className="text-center">Expired Date</TableHead>
                      <TableHead className="text-right">Qty Dialokasikan</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {selectedOrder.allocations.map((alloc) => (
                      <TableRow key={alloc.id}>
                        <TableCell className="font-bold font-mono text-emerald-800 bg-emerald-50/50">
                          {alloc.bin_code}
                        </TableCell>
                        <TableCell className="font-mono text-xs font-bold">
                          {alloc.item.item_code}
                        </TableCell>
                        <TableCell className="text-xs">{alloc.item.item_name}</TableCell>
                        <TableCell className="font-mono text-xs">{alloc.batch_number}</TableCell>
                        <TableCell className="text-center font-mono text-xs">
                          {format(new Date(alloc.expired_date), 'dd/MM/yyyy')}
                        </TableCell>
                        <TableCell className="text-right font-mono font-bold text-xs text-blue-700">
                          {alloc.qty_allocated} {alloc.item.uom}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <DialogFooter className="flex justify-between sm:justify-between items-center">
                <div className="flex items-center gap-2">
                  <Button
                    variant="default"
                    onClick={() => {
                      setOpenDetailModal(false)
                      handlePrint(selectedOrder)
                    }}
                    className="gap-1.5"
                  >
                    <Printer className="h-4 w-4" /> Cetak Picking List
                  </Button>
                  {selectedOrder.status === 'ALLOCATED' && canCancel && (
                    <Button
                      variant="outline"
                      disabled={cancellingId === selectedOrder.id}
                      onClick={() => handleCancelOrder(selectedOrder)}
                      className="gap-1.5 text-rose-600 border-rose-200 hover:bg-rose-50"
                    >
                      <XCircle className="h-4 w-4" />
                      {cancellingId === selectedOrder.id ? 'Membatalkan...' : 'Batalkan DO'}
                    </Button>
                  )}
                </div>
                <Button variant="outline" onClick={() => setOpenDetailModal(false)}>
                  Tutup
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* DEDICATED A4 PRINT VIEW FOR PICKING LIST (PETUNJUK PENGAMBILAN RAK) */}
      {printOrder && (() => {
        const doPages = measuredDoPages || [
          {
            pageNumber: 1,
            totalPages: 1,
            startIndex: 0,
            items: printOrder.allocations,
            isLastPage: true,
          },
        ]
        return (
        <>
        <div
          ref={doMeasureRef}
          aria-hidden="true"
          className="no-print fixed -left-[9999px] top-0 w-[186mm] opacity-0 pointer-events-none bg-white text-black font-sans"
        >
          <div ref={doHeightProbeRef} style={{ height: '266mm', width: '1px', position: 'absolute', top: 0, left: 0 }} />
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
                    PICKING LIST (PENGELUARAN)
                  </div>
                  <Code128Barcode value={printOrder.do_number} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 text-xs mb-3">
                <table className="w-full">
                  <tbody>
                    <tr><td className="font-semibold py-1 w-36">Tujuan Pemesan:</td><td className="font-bold text-sm">{printOrder.customer_name}</td></tr>
                    <tr><td className="font-semibold py-1">Alamat Tujuan:</td><td>{printOrder.destination}</td></tr>
                  </tbody>
                </table>
                <table className="w-full">
                  <tbody>
                    <tr><td className="font-semibold py-1 w-36">Tanggal Alokasi:</td><td>{format(new Date(printOrder.order_date), 'dd MMMM yyyy HH:mm')}</td></tr>
                    <tr><td className="font-semibold py-1">Petunjuk Picker:</td><td className="italic">Ambil barang persis sesuai Lokasi Rak &amp; No. Batch tertera!</td></tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div className="mb-2">
              <table className="w-full border-collapse border border-black text-xs">
                <thead data-measure-thead="">
                  <tr className="bg-slate-200">
                    <th className="border border-black p-2 text-center w-8">No</th>
                    <th className="border border-black p-2 text-center bg-yellow-100 font-bold w-24">LOKASI RAK (BIN)</th>
                    <th className="border border-black p-2 text-left">Kode Item</th>
                    <th className="border border-black p-2 text-left">Nama Obat / Alkes</th>
                    <th className="border border-black p-2 text-left">Nomor Batch</th>
                    <th className="border border-black p-2 text-center">Expired Date</th>
                    <th className="border border-black p-2 text-right">Qty Ambil</th>
                    <th className="border border-black p-2 text-center">Satuan</th>
                    <th className="border border-black p-2 text-center w-16">Cek (✓)</th>
                  </tr>
                </thead>
                <tbody>
                  {printOrder.allocations.map((alloc, idx) => (
                    <tr key={alloc.id} data-measure-row="">
                      <td className="border border-black p-2 text-center">{idx + 1}</td>
                      <td className="border border-black p-2 text-center font-mono font-bold text-sm bg-yellow-50">{alloc.bin_code}</td>
                      <td className="border border-black p-2 font-mono font-bold">{alloc.item.item_code}</td>
                      <td className={`border border-black p-2 ${isCCPItem(alloc.bin_code) ? 'font-bold' : 'font-medium'}`}>{alloc.item.item_name}{isCCPItem(alloc.bin_code) ? ' *' : ''}</td>
                      <td className="border border-black p-2 font-mono font-bold">{alloc.batch_number}</td>
                      <td className="border border-black p-2 text-center font-mono">{format(new Date(alloc.expired_date), 'dd/MM/yyyy')}</td>
                      <td className="border border-black p-2 text-right font-bold font-mono text-sm">{alloc.qty_allocated}</td>
                      <td className="border border-black p-2 text-center">{alloc.item.uom}</td>
                      <td className="border border-black p-2 text-center">[   ]</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div data-measure-sig="">
              <div className="border border-dashed border-black p-3 mb-3 text-xs">
                <strong>Catatan Petugas Pengambil (Picker):</strong>
                <p className="mt-1">1. Pastikan batch.<br />2. Laporkan kerusakan.<br />3. Centang [✓].</p>
              </div>
              <div className="grid grid-cols-3 gap-6 text-center text-xs mt-2 pt-1">
                <div><p className="font-semibold mb-[64px]">Picker,</p><p className="border-t border-black pt-1 mx-4 font-bold">( ... )</p><p className="text-[10px]">Staf</p></div>
                <div><p className="font-semibold mb-[64px]">Checker,</p><p className="border-t border-black pt-1 mx-4 font-bold">( ... )</p><p className="text-[10px]">QC</p></div>
                <div><p className="font-semibold mb-[64px]">APJ,</p><p className="border-t border-black pt-1 mx-4 font-bold">( APJ )</p><p className="text-[10px]">APJ</p></div>
              </div>
            </div>
            <div data-measure-footer="" className="mt-2 pt-1.5 border-t border-black/40 text-[9.5px] flex items-center justify-between font-mono">
              <span>No. DO: <strong>{printOrder.do_number}</strong> | {printOrder.customer_name}</span>
              <span>Halaman <strong>1 / 1</strong></span>
            </div>
          </div>
        </div>

        <div className="print-only p-0 text-black bg-white w-full font-sans">
          {doPages.map((page) => (
          <div key={`do-${printOrder.id}-p${page.pageNumber}`} className="print-do-page">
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
                PICKING LIST (PENGELUARAN)
              </div>
              <Code128Barcode value={printOrder.do_number} />
            </div>
          </div>

          {/* Meta Info */}
          <div className="grid grid-cols-2 gap-4 text-xs mb-3">
            <table className="w-full">
              <tbody>
                <tr>
                  <td className="font-semibold py-1 w-36">Tujuan Pemesan:</td>
                  <td className="font-bold text-sm">{printOrder.customer_name}</td>
                </tr>
                <tr>
                  <td className="font-semibold py-1">Alamat Tujuan:</td>
                  <td>{printOrder.destination}</td>
                </tr>
              </tbody>
            </table>
            <table className="w-full">
              <tbody>
                <tr>
                  <td className="font-semibold py-1 w-36">Tanggal Alokasi:</td>
                  <td>{format(new Date(printOrder.order_date), 'dd MMMM yyyy HH:mm')}</td>
                </tr>
                <tr>
                  <td className="font-semibold py-1">Petunjuk Picker:</td>
                  <td className="italic">Ambil barang persis sesuai Lokasi Rak & No. Batch tertera!</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Allocation Table (Highlights exact bin location for pickers) */}
          <div className="mb-2">
            <table className="w-full border-collapse border border-black text-xs">
              <thead>
                <tr className="bg-slate-200">
                  <th className="border border-black p-2 text-center w-8">No</th>
                  <th className="border border-black p-2 text-center bg-yellow-100 font-bold w-24">
                    LOKASI RAK (BIN)
                  </th>
                  <th className="border border-black p-2 text-left">Kode Item</th>
                  <th className="border border-black p-2 text-left">Nama Obat / Alkes</th>
                  <th className="border border-black p-2 text-left">Nomor Batch</th>
                  <th className="border border-black p-2 text-center">Expired Date</th>
                  <th className="border border-black p-2 text-right">Qty Ambil</th>
                  <th className="border border-black p-2 text-center">Satuan</th>
                  <th className="border border-black p-2 text-center w-16">Cek (✓)</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((alloc, idx) => (
                  <tr
                    key={alloc.id}
                    className="break-inside-avoid"
                    style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
                  >
                    <td className="border border-black p-2 text-center">{page.startIndex + idx + 1}</td>
                    <td className="border border-black p-2 text-center font-mono font-bold text-sm bg-yellow-50">
                      {alloc.bin_code}
                    </td>
                    <td className="border border-black p-2 font-mono font-bold">{alloc.item.item_code}</td>
                    <td className={`border border-black p-2 ${isCCPItem(alloc.bin_code) ? 'font-bold' : 'font-medium'}`}>
                      {alloc.item.item_name}{isCCPItem(alloc.bin_code) ? ' *' : ''}
                    </td>
                    <td className="border border-black p-2 font-mono font-bold">{alloc.batch_number}</td>
                    <td className="border border-black p-2 text-center font-mono">
                      {format(new Date(alloc.expired_date), 'dd/MM/yyyy')}
                    </td>
                    <td className="border border-black p-2 text-right font-bold font-mono text-sm">
                      {alloc.qty_allocated}
                    </td>
                    <td className="border border-black p-2 text-center">{alloc.item.uom}</td>
                    <td className="border border-black p-2 text-center">[   ]</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Instructions and Signatures (only on last page of DO) */}
          {page.isLastPage && (
          <div
            className="break-inside-avoid"
            style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
          >
            <div className="border border-dashed border-black p-3 mb-3 text-xs text-slate-800">
              <strong>Catatan Petugas Pengambil (Picker):</strong>
              <p className="mt-1">
                1. Pastikan nomor batch dan tanggal kedaluwarsa fisik pada kemasan identik dengan lembar ini.<br />
                2. Jika ditemukan kerusakan kemasan, jangan diambil dan segera laporkan ke Apoteker.<br />
                3. Beri tanda centang [✓] pada kolom cek setelah obat diambil dari rak.
              </p>
            </div>

            <div
              className="grid grid-cols-3 gap-6 text-center text-xs mt-2 pt-1 break-inside-avoid"
              style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
            >
              <div>
                <p className="font-semibold mb-[64px]">Petugas Pengambil (Picker),</p>
                <p className="border-t border-black pt-1 mx-4 font-bold">( ........................................ )</p>
                <p className="text-[10px] text-slate-500">Staf Gudang</p>
              </div>
              <div>
                <p className="font-semibold mb-[64px]">Petugas Pemeriksa (Checker),</p>
                <p className="border-t border-black pt-1 mx-4 font-bold">( ........................................ )</p>
                <p className="text-[10px] text-slate-500">Quality Checker</p>
              </div>
              <div>
                <p className="font-semibold mb-[64px]">Apoteker Penanggung Jawab,</p>
                <p className="border-t border-black pt-1 mx-4 font-bold">( {warehouseConfig.apj_name} )</p>
                <p className="text-[10px] text-slate-500">APJ Logistik Farmasi</p>
              </div>
            </div>
          </div>
          )}
          </div>
          <div className="mt-2 pt-1.5 border-t border-black/40 text-[9.5px] leading-tight flex items-center justify-between font-mono">
            <span>
              No. DO: <strong>{printOrder.do_number}</strong> | {printOrder.customer_name}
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

      {/* MODAL VERIFIKASI BATCH & BIN (PICKING -> PACKING, SINGLE OR MULTI-DO) */}
      <Dialog open={verifyPackingOrders.length > 0} onOpenChange={(open) => !open && setVerifyPackingOrders([])}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ScanLine className="h-5 w-5 text-emerald-600" />
              Verifikasi Batch &amp; Bin FEFO —{' '}
              {verifyPackingOrders.length === 1
                ? verifyPackingOrders[0].do_number
                : `${verifyPackingOrders.length} DO Gabungan`}
            </DialogTitle>
          </DialogHeader>
          {verifyPackingOrders.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-slate-600">
                  Scan atau ketik <strong>Kode Bin</strong> / <strong>Nomor Batch</strong> (atau centang pemeriksaan fisik) sebelum status berubah ke <strong>PACKED</strong>.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (verifiedAllocIds.length === allVerifyAllocations.length) {
                      setVerifiedAllocIds([])
                    } else {
                      setVerifiedAllocIds(allVerifyAllocations.map((x) => x.alloc.id))
                    }
                  }}
                  className="h-7 text-xs shrink-0"
                >
                  {verifiedAllocIds.length === allVerifyAllocations.length ? 'Reset Centang' : 'Centang Semua'}
                </Button>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  handleScanMatch(scanInput)
                }}
                className="flex gap-2"
              >
                <Input
                  autoFocus
                  placeholder="Scan barcode Bin (mis. 01-A) atau Batch..."
                  value={scanInput}
                  onChange={(e) => setScanInput(e.target.value)}
                  className="font-mono text-xs"
                />
                <Button type="submit" size="sm" variant="secondary">
                  Verifikasi
                </Button>
              </form>
              {scanFeedback && (
                <div
                  className={`rounded-md border px-3 py-1.5 text-xs ${
                    scanFeedback.type === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                  }`}
                >
                  {scanFeedback.text}
                </div>
              )}
              <div className="border rounded-md overflow-hidden max-h-64 overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10 text-center">OK</TableHead>
                      <TableHead>Bin</TableHead>
                      <TableHead>Item &amp; Pembagian DO</TableHead>
                      <TableHead>Batch</TableHead>
                      <TableHead className="text-right">Total Qty</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {consolidatedVerifyGroups.map((group) => {
                      const isOk = group.allocIds.every((id) => verifiedAllocIds.includes(id))
                      return (
                        <TableRow key={group.key} className={isOk ? 'bg-emerald-50/60' : ''}>
                          <TableCell className="text-center">
                            <input
                              type="checkbox"
                              checked={isOk}
                              onChange={() =>
                                setVerifiedAllocIds((prev) =>
                                  isOk
                                    ? prev.filter((id) => !group.allocIds.includes(id))
                                    : Array.from(new Set([...prev, ...group.allocIds]))
                                )
                              }
                            />
                          </TableCell>
                          <TableCell className="font-mono text-xs font-bold text-blue-800">{group.bin_code}</TableCell>
                          <TableCell className="text-xs">
                            <div className="font-medium text-slate-900">{group.item.item_name}</div>
                            {verifyPackingOrders.length > 1 && (
                              <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                                {group.doBreakdown.map((d) => `${d.do_number} (${d.qty})`).join(' • ')}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="font-mono text-xs">{group.batch_number}</TableCell>
                          <TableCell className="text-right font-mono text-xs font-bold">
                            {group.totalQty} {group.item.uom}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
              <DialogFooter className="flex items-center justify-between sm:justify-between">
                <span className="text-xs text-slate-500">
                  Terverifikasi:{' '}
                  <strong>
                    {consolidatedVerifyGroups.filter((g) => g.allocIds.every((id) => verifiedAllocIds.includes(id))).length}
                  </strong>{' '}
                  / {consolidatedVerifyGroups.length} grup lokasi ({verifyPackingOrders.length} DO)
                </span>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" onClick={() => setVerifyPackingOrders([])}>
                    Batal
                  </Button>
                  <Button
                    type="button"
                    disabled={
                      packingSubmitting ||
                      verifiedAllocIds.length < allVerifyAllocations.length
                    }
                    onClick={handleConfirmVerifyPacking}
                    className="bg-emerald-600 hover:bg-emerald-700"
                  >
                    {packingSubmitting
                      ? 'Menyimpan...'
                      : `Konfirmasi & Selesai Packing (${verifyPackingOrders.length} DO)`}
                  </Button>
                </div>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* PRINT WAVE PICKING LIST (1 TABEL KONTINU PENUH A4 + HEADER HALAMAN 1 SAJA + FOOTER @page) */}
      {printWaveOrders && printWaveOrders.length > 0 && (() => {
        const waveRows = consolidateAllocations(printWaveOrders)
        const waveDocNo = `WAVE-${printWaveOrders[0].do_number}`
        return (
        <div className="print-only print-wave-native p-0 text-black bg-white w-full font-sans">
          <style>{`@media print { @page { size: A4 portrait; margin: 10mm 10mm 14mm 10mm; @bottom-left { content: "WAVE PICKING LIST"; font-size: 8.5pt; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #000000; } @bottom-right { content: "Halaman " counter(page) " / " counter(pages); font-size: 8.5pt; font-weight: 700; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #000000; } } }`}</style>
          {/* Top Header Band (Halaman 1 saja) */}
          <div className="flex justify-between items-start gap-4 mb-3 pb-2.5 border-b-2 border-black">
            <div className="max-w-[60%]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo-pt.png"
                alt={warehouseConfig.company_name || 'PT. MEDIKA NUSANTARA DEMO'}
                className="h-[14px] w-auto max-w-full object-contain object-left mb-1.5 block"
              />
              <div className="text-[10px] leading-snug">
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
              <div className="border-2 border-black px-2.5 py-1 font-bold text-[11px] uppercase tracking-wider mb-1">
                WAVE PICKING LIST (PENGELUARAN)
              </div>
              <Code128Barcode value={waveDocNo} />
            </div>
          </div>

          {/* Meta Info (Halaman 1 saja) */}
          <div className="grid grid-cols-2 gap-4 text-[11px] mb-2.5">
            <table className="w-full">
              <tbody>
                <tr>
                  <td className="py-0.5 w-28 text-slate-600">Jumlah DO</td>
                  <td className="py-0.5 font-bold font-mono">: {printWaveOrders.length} DO Gabungan</td>
                </tr>
                <tr>
                  <td className="py-0.5 text-slate-600 align-top">Daftar No. DO</td>
                  <td className="py-0.5 font-mono text-[10.5px]">
                    : {printWaveOrders.map((o) => o.do_number).join(', ')}
                  </td>
                </tr>
              </tbody>
            </table>
            <table className="w-full">
              <tbody>
                <tr>
                  <td className="py-0.5 w-28 text-slate-600 align-top">Customer</td>
                  <td className="py-0.5 font-bold">
                    : {Array.from(new Set(printWaveOrders.map((o) => o.customer_name))).join(', ')}
                  </td>
                </tr>
                <tr>
                  <td className="py-0.5 text-slate-600">Tanggal Cetak</td>
                  <td className="py-0.5">: {format(new Date(), 'dd/MM/yyyy HH:mm')}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* 1 Tabel Kontinu Penuh A4 (thead otomatis terulang di halaman 2+, nol kertas terbuang) */}
          <table className="w-full border-collapse border border-black text-[11px] mb-3">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-black px-1.5 py-1 text-center w-8">No</th>
                <th className="border border-black px-1.5 py-1 text-left w-20">Lokasi Rak</th>
                <th className="border border-black px-1.5 py-1 text-left">Nama Barang</th>
                <th className="border border-black px-1.5 py-1 text-center w-24">No. Batch</th>
                <th className="border border-black px-1.5 py-1 text-center w-20">Exp. Date</th>
                <th className="border border-black px-1.5 py-1 text-center w-20">Total Ambil</th>
                <th className="border border-black px-1.5 py-1 text-left">Pembagian DO</th>
                <th className="border border-black px-1.5 py-1 text-center w-10">Cek</th>
              </tr>
            </thead>
            <tbody>
              {waveRows.map((group, idx) => (
                <tr
                  key={group.key}
                  className="break-inside-avoid"
                  style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
                >
                  <td className="border border-black px-1.5 py-1 text-center">{idx + 1}</td>
                  <td className="border border-black px-1.5 py-1 font-mono font-bold text-blue-900 whitespace-nowrap">
                    {group.bin_code}
                  </td>
                  <td
                    className={`border border-black px-1.5 py-1 leading-tight ${
                      isCCPItem(group.bin_code) ? 'font-bold' : 'font-medium'
                    }`}
                  >
                    {group.item.item_name}
                    {isCCPItem(group.bin_code) ? ' *' : ''}
                  </td>
                  <td className="border border-black px-1.5 py-1 text-center font-mono whitespace-nowrap">
                    {group.batch_number}
                  </td>
                  <td className="border border-black px-1.5 py-1 text-center whitespace-nowrap">
                    {format(new Date(group.expired_date), 'dd/MM/yyyy')}
                  </td>
                  <td className="border border-black px-1.5 py-1 text-center font-bold whitespace-nowrap">
                    {group.totalQty} {group.item.uom}
                  </td>
                  <td className="border border-black px-1.5 py-1 font-mono text-[10px] leading-tight">
                    {group.doBreakdown.map((d) => `${d.do_number} (${d.qty})`).join(', ')}
                  </td>
                  <td className="border border-black px-1.5 py-1 text-center">[ ]</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Notes & Signatures (paling bawah akhir dokumen) */}
          <div className="break-inside-avoid" style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}>
            <div className="mb-3 text-[11px] border border-black p-2 bg-slate-50">
              <p className="font-bold">Catatan Pengambilan Gudang (FEFO / CDOB):</p>
              <p>
                Petugas wajib mengambil barang sesuai Lokasi Rak (Bin) dan Nomor Batch di atas secara berurutan. Tanda (*) menandakan produk Cold Chain (2–8°C).
              </p>
            </div>

            <div
              className="grid grid-cols-3 gap-6 text-center text-xs mt-2 pt-1 break-inside-avoid"
              style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
            >
              <div>
                <p className="font-semibold mb-[64px]">Petugas Pengambil (Picker),</p>
                <p className="border-t border-black pt-1 mx-4 font-bold">( ........................................ )</p>
                <p className="text-[10px] text-slate-500">Staf Gudang</p>
              </div>
              <div>
                <p className="font-semibold mb-[64px]">Petugas Pemeriksa (Checker),</p>
                <p className="border-t border-black pt-1 mx-4 font-bold">( ........................................ )</p>
                <p className="text-[10px] text-slate-500">Quality Checker</p>
              </div>
              <div>
                <p className="font-semibold mb-[64px]">Apoteker Penanggung Jawab,</p>
                <p className="border-t border-black pt-1 mx-4 font-bold">( {warehouseConfig.apj_name} )</p>
                <p className="text-[10px] text-slate-500">APJ Logistik Farmasi</p>
              </div>
            </div>
          </div>
        </div>
        )
      })()}
    </div>
  )
}
