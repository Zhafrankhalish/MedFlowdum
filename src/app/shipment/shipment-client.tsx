'use client'

import React, { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Prisma } from '@prisma/client'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { createShipment } from '@/lib/actions'
import { DEFAULT_WAREHOUSE_CONFIG, isCCPItem, type WarehouseConfigDTO } from '@/lib/cdob-types'
import ViewTabs, { type ViewMode } from '@/components/view-tabs'
import HistoryDateFilter, { getCurrentMonthDateRange } from '@/components/history-date-filter'
import Code128Barcode from '@/components/code128-barcode'
import { exportSheetWithHeaders } from '@/lib/excel-export'
import { PageSizeSelect, TablePaginationFooter, usePagination } from '@/components/table-pagination'
import { Send, Search, Printer, Download, CheckCircle2, AlertCircle, Truck, PackageCheck } from 'lucide-react'
import { format } from 'date-fns'

interface MasterItemSimple {
  id: number
  item_code: string
  item_name: string
  uom: string
}

interface AllocationDetail {
  id: number
  bin_code: string
  batch_number: string
  expired_date: Date
  qty_allocated: number
  item: MasterItemSimple
}

interface AllocatedOrderOption {
  id: number
  do_number: string
  customer_name: string
  destination: string
  order_date: Date
  status: string
  allocations: AllocationDetail[]
}

interface ShipmentRecord {
  id: number
  shipment_number: string
  outbound_id: number
  courier_name: string
  tracking_number: string
  total_colli: number
  total_weight_kg: Prisma.Decimal | number | string
  status?: string
  dispatch_temp?: string | null
  shipping_cost?: number
  shipped_at: Date
  delivered_at?: Date | null
  received_by?: string | null
  delivery_notes?: string | null
  outbound: {
    do_number: string
    customer_name: string
    destination: string
    allocations: AllocationDetail[]
  }
  consolidatedOrders?: {
    id: number
    do_number: string
    customer_name: string
    destination: string
    allocations: AllocationDetail[]
  }[]
}

function getShipmentOrders(s: ShipmentRecord) {
  return s.consolidatedOrders && s.consolidatedOrders.length > 0 ? s.consolidatedOrders : [s.outbound]
}

function getShipmentDoLabel(s: ShipmentRecord) {
  return getShipmentOrders(s)
    .map((o) => o.do_number)
    .join(', ')
}

const DEFAULT_COURIERS = [
  'Armada Internal Cold-Truck Farmasi',
  'Armada Internal Box Ambient',
  'JNE Express Logistics',
  'SiCepat Cargo Express',
  'Indah Logistik Cargo',
]

interface ExpeditionOption {
  id: number
  contact_code: string
  name: string
}

export default function ShipmentClient({
  initialShipments,
  allocatedOrders,
  expeditions = [],
  warehouseConfig = DEFAULT_WAREHOUSE_CONFIG,
  canCreate = true,
}: {
  initialShipments: ShipmentRecord[]
  allocatedOrders: AllocatedOrderOption[]
  expeditions?: ExpeditionOption[]
  warehouseConfig?: WarehouseConfigDTO
  canCreate?: boolean
}) {
  const router = useRouter()
  const shipments = initialShipments
  const courierOptions = Array.from(
    new Set([
      ...expeditions.map((e) => e.name.trim()).filter(Boolean),
      ...DEFAULT_COURIERS,
    ])
  )
  const [search, setSearch] = useState('')
  const [view, setView] = useState<ViewMode>('active')
  const defaultRange = getCurrentMonthDateRange()
  const [historyFrom, setHistoryFrom] = useState(defaultRange.from)
  const [historyTo, setHistoryTo] = useState(defaultRange.to)
  const [historyCourierFilter, setHistoryCourierFilter] = useState('ALL')
  const [openModal, setOpenModal] = useState(false)
  const [printShipment, setPrintShipment] = useState<ShipmentRecord | null>(null)

  // Form State
  const statusRank = (s: string) => (s === 'PACKED' ? 0 : s === 'PICKING' ? 1 : 2)
  const prioritizedOrders = [...allocatedOrders].sort(
    (a, b) => statusRank(a.status) - statusRank(b.status) || new Date(b.order_date).getTime() - new Date(a.order_date).getTime()
  )
  const packedOrders = prioritizedOrders.filter((o) => o.status === 'PACKED')
  const packedCount = packedOrders.length
  const [pendingStatusFilter, setPendingStatusFilter] = useState<'PACKED' | 'ALL'>(
    packedCount > 0 ? 'PACKED' : 'ALL'
  )

  const [selectedOutboundId, setSelectedOutboundId] = useState<number>(packedOrders[0]?.id || 0)
  const [selectedConsolidateIds, setSelectedConsolidateIds] = useState<number[]>([])
  const [courierName, setCourierName] = useState(courierOptions[0] || DEFAULT_COURIERS[0])
  const [trackingNumber, setTrackingNumber] = useState('')
  const [totalColli, setTotalColli] = useState<number>(1)
  const [totalWeight, setTotalWeight] = useState<number>(5.5)
  const [dispatchTemp, setDispatchTemp] = useState('')
  const [shippingCost, setShippingCost] = useState<number>(0)
  const [printColli, setPrintColli] = useState<ShipmentRecord | null>(null)
  const [printManifest, setPrintManifest] = useState(false)

  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const activeOrder = prioritizedOrders.find((o) => o.id === selectedOutboundId)
  const lockedPendingOrder =
    selectedConsolidateIds.length > 0
      ? packedOrders.find((o) => o.id === selectedConsolidateIds[0]) || null
      : null
  const lockedPendingCustomerKey = lockedPendingOrder
    ? lockedPendingOrder.customer_name.trim().toLowerCase()
    : null
  const sameCustomerPackedOrders = activeOrder
    ? packedOrders.filter(
        (o) => o.customer_name.trim().toLowerCase() === activeOrder.customer_name.trim().toLowerCase()
      )
    : []

  const togglePendingSelect = (order: AllocatedOrderOption) => {
    if (order.status !== 'PACKED') return
    setSelectedConsolidateIds((prev) => {
      if (prev.includes(order.id)) return prev.filter((id) => id !== order.id)
      if (prev.length > 0) {
        const first = packedOrders.find((o) => o.id === prev[0])
        if (first && first.customer_name.trim().toLowerCase() !== order.customer_name.trim().toLowerCase()) {
          setErrorMsg('Gabung kirim hanya bisa memilih DO untuk Customer / Klinik yang sama.')
          return prev
        }
      }
      setErrorMsg(null)
      return [...prev, order.id]
    })
  }

  const handleOpenModal = (orderId?: number, consolidatedIds?: number[]) => {
    setErrorMsg(null)
    setSuccessMsg(null)
    const rawIds = consolidatedIds && consolidatedIds.length > 0 ? consolidatedIds : orderId ? [orderId] : packedOrders[0] ? [packedOrders[0].id] : []
    const primaryObj = packedOrders.find((o) => o.id === rawIds[0])
    const primaryCust = primaryObj?.customer_name.trim().toLowerCase()
    const ids = primaryCust
      ? rawIds.filter((id) => {
          const match = packedOrders.find((o) => o.id === id)
          return Boolean(match && match.customer_name.trim().toLowerCase() === primaryCust)
        })
      : rawIds
    if (ids.length > 0) {
      setSelectedOutboundId(ids[0])
      setSelectedConsolidateIds(ids)
      setTrackingNumber(`AWB-${Math.floor(100000 + Math.random() * 900000)}`)
    }
    setOpenModal(true)
  }

  useEffect(() => {
    if (typeof window === 'undefined' || !canCreate) return
    const params = new URLSearchParams(window.location.search)
    const rawDoIds = params.get('doIds')
    if (!rawDoIds) return
    const candidateIds = rawDoIds
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((id) => id > 0 && packedOrders.some((o) => o.id === id))
    const firstOrder = packedOrders.find((o) => o.id === candidateIds[0])
    const firstCustKey = firstOrder?.customer_name.trim().toLowerCase()
    const parsedIds = firstCustKey
      ? candidateIds.filter((id) => {
          const match = packedOrders.find((o) => o.id === id)
          return Boolean(match && match.customer_name.trim().toLowerCase() === firstCustKey)
        })
      : []
    if (parsedIds.length > 0) {
      setSelectedOutboundId(parsedIds[0])
      setSelectedConsolidateIds(parsedIds)
      setTrackingNumber(`AWB-${Math.floor(100000 + Math.random() * 900000)}`)
      setOpenModal(true)
    }
    window.history.replaceState({}, '', '/shipment')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleProcessShipment = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setErrorMsg(null)
    setSuccessMsg(null)

    if (!trackingNumber.trim()) {
      setErrorMsg('Nomor Resi / AWB harus diisi!')
      setLoading(false)
      return
    }

    const finalIds = selectedConsolidateIds.length > 0 ? selectedConsolidateIds : [selectedOutboundId]
    const res = await createShipment({
      outbound_id: finalIds[0] || selectedOutboundId,
      outbound_ids: finalIds,
      courier_name: courierName,
      tracking_number: trackingNumber,
      total_colli: totalColli,
      total_weight_kg: totalWeight,
      dispatch_temp: dispatchTemp || undefined,
      shipping_cost: shippingCost || 0,
    })

    if (res.success && res.data) {
      setSuccessMsg(
        `Pengiriman ${res.data.shipment_number} berhasil dicatat & stok fisik gudang telah terpotong!`
      )
      setOpenModal(false)
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal memproses pengiriman')
    }
    setLoading(false)
  }

  const handlePrint = (shp: ShipmentRecord) => {
    setPrintColli(null)
    setPrintManifest(false)
    setPrintShipment(shp)
    setTimeout(() => {
      window.print()
    }, 200)
  }

  const handlePrintManifest = () => {
    setPrintColli(null)
    setPrintShipment(null)
    setPrintManifest(true)
    setTimeout(() => {
      window.print()
    }, 200)
  }

  const historyCouriers = Array.from(
    new Set(shipments.map((s) => s.courier_name.trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b))

  const historyCount = shipments.filter((s) => {
    const shipDay = format(new Date(s.shipped_at), 'yyyy-MM-dd')
    if (historyFrom && shipDay < historyFrom) return false
    if (historyTo && shipDay > historyTo) return false
    return true
  }).length

  const filteredShipments = shipments.filter((s) => {
    if (historyCourierFilter !== 'ALL' && s.courier_name.trim() !== historyCourierFilter) {
      return false
    }
    const shipDay = format(new Date(s.shipped_at), 'yyyy-MM-dd')
    if (historyFrom && shipDay < historyFrom) return false
    if (historyTo && shipDay > historyTo) return false
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (
      s.shipment_number.toLowerCase().includes(q) ||
      s.tracking_number.toLowerCase().includes(q) ||
      getShipmentDoLabel(s).toLowerCase().includes(q) ||
      s.outbound.customer_name.toLowerCase().includes(q) ||
      s.courier_name.toLowerCase().includes(q)
    )
  })

  const filteredPending = prioritizedOrders.filter(
    (o) =>
      (pendingStatusFilter === 'ALL' || o.status === 'PACKED') &&
      (o.do_number.toLowerCase().includes(search.toLowerCase()) ||
        o.customer_name.toLowerCase().includes(search.toLowerCase()) ||
        o.destination.toLowerCase().includes(search.toLowerCase()))
  )

  const shipPendingPag = usePagination(filteredPending, 10)
  const shipHistoryPag = usePagination(filteredShipments, 10, { urlKey: 'h' })

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto print:p-0 print:space-y-0 print:max-w-none">
      <div className="no-print flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Pengiriman & Serah Terima Ekspedisi (Shipment)
          </h1>
          <p className="text-sm text-slate-500">
            Serah terima order ke kurir/ekspedisi: otomatis memotong saldo stok fisik dan mencatat nomor resi & surat jalan.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            onClick={() => {
              if (view === 'active') {
                const rows = filteredPending.flatMap((o) =>
                  o.allocations.map((a) => ({
                    No_DO: o.do_number,
                    Customer: o.customer_name,
                    Alamat_Customer: o.destination,
                    Tanggal_Order: format(new Date(o.order_date), 'yyyy-MM-dd HH:mm'),
                    Status: o.status,
                    Kode_Item: a.item.item_code,
                    Nama_Barang: a.item.item_name,
                    No_Batch: a.batch_number,
                    Qty: a.qty_allocated,
                    UOM: a.item.uom,
                  }))
                )
                exportSheetWithHeaders(
                  rows,
                  ['No_DO', 'Customer', 'Alamat_Customer', 'Tanggal_Order', 'Status', 'Kode_Item', 'Nama_Barang', 'No_Batch', 'Qty', 'UOM'],
                  'Pengiriman_Active',
                  'pengiriman_barang',
                  'active'
                )
              } else {
                const rows = filteredShipments.flatMap((s) =>
                  getShipmentOrders(s).flatMap((ord) =>
                    ord.allocations.map((a) => ({
                      No_Pengiriman: s.shipment_number,
                      Ref_No_DO: ord.do_number,
                      Customer: ord.customer_name,
                      Alamat_Customer: ord.destination,
                      Ekspedisi_Kurir: s.courier_name,
                      No_Resi: s.tracking_number,
                      Total_Colli: s.total_colli,
                      Berat_Kg: Number(s.total_weight_kg),
                      Waktu_Berangkat: format(new Date(s.shipped_at), 'yyyy-MM-dd HH:mm'),
                      Kode_Item: a.item.item_code,
                      Nama_Barang: a.item.item_name,
                      No_Batch: a.batch_number,
                      Qty: a.qty_allocated,
                      UOM: a.item.uom,
                    }))
                  )
                )
                exportSheetWithHeaders(
                  rows,
                  ['No_Pengiriman', 'Ref_No_DO', 'Customer', 'Alamat_Customer', 'Ekspedisi_Kurir', 'No_Resi', 'Total_Colli', 'Berat_Kg', 'Waktu_Berangkat', 'Kode_Item', 'Nama_Barang', 'No_Batch', 'Qty', 'UOM'],
                  'Pengiriman_History',
                  'pengiriman_barang',
                  'history'
                )
              }
            }}
            className="flex items-center gap-2 text-xs whitespace-nowrap"
          >
            <Download className="h-4 w-4" /> Export Excel
          </Button>
          {canCreate && (
            <Button
              onClick={() => handleOpenModal()}
              disabled={packedOrders.length === 0}
              className="flex items-center gap-2 whitespace-nowrap"
            >
              <Send className="h-4 w-4" /> Proses Pengiriman
            </Button>
          )}
        </div>
      </div>

      {allocatedOrders.length === 0 && view === 'active' && (
        <div className="no-print p-4 bg-emerald-50 text-emerald-900 rounded-lg border border-emerald-200 text-sm flex items-center gap-2">
          <PackageCheck className="h-5 w-5 text-emerald-600 flex-shrink-0" />
          <span>
            Semua order pengeluaran telah diproses kirim. Belum ada order baru berstatus <strong>ALLOCATED</strong> yang siap diambil kurir.
          </span>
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
            placeholder="Cari No. Resi, DO, Kurir..."
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {view === 'history' && (
          <>
            <select
              aria-label="Filter Kurir History Pengiriman"
              className="border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-10"
              value={historyCourierFilter}
              onChange={(e) => setHistoryCourierFilter(e.target.value)}
            >
              <option value="ALL">Semua Kurir</option>
              {historyCouriers.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <HistoryDateFilter
              from={historyFrom}
              to={historyTo}
              onFromChange={setHistoryFrom}
              onToChange={setHistoryTo}
              defaultFrom={defaultRange.from}
              defaultTo={defaultRange.to}
              labelPrefix="History Pengiriman"
            />
            <Button
              type="button"
              variant="outline"
              disabled={filteredShipments.length === 0}
              onClick={handlePrintManifest}
              className="h-10 gap-1.5 text-xs bg-white"
            >
              <Printer className="h-4 w-4" /> Cetak Manifest Kurir ({filteredShipments.length})
            </Button>
          </>
        )}
      </div>

      <ViewTabs
        value={view}
        onChange={setView}
        activeCount={allocatedOrders.length}
        historyCount={historyCount}
        activeLabel="Active (Siap Kirim)"
        historyLabel="History (Terkirim)"
      />

      {/* ACTIVE: ORDERS WAITING FOR COURIER */}
      {view === 'active' && (
        <Card className="no-print">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
            <div className="flex flex-wrap items-center gap-3">
              <CardTitle className="text-base">Order Menunggu Pengiriman ({filteredPending.length})</CardTitle>
              <div className="flex items-center gap-1 rounded-md border bg-slate-50 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setPendingStatusFilter('PACKED')
                    shipPendingPag.setCurrentPage(1)
                  }}
                  className={`rounded px-2.5 py-1 font-medium transition-colors ${
                    pendingStatusFilter === 'PACKED'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Siap Kirim PACKED ({packedCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingStatusFilter('ALL')
                    shipPendingPag.setCurrentPage(1)
                  }}
                  className={`rounded px-2.5 py-1 font-medium transition-colors ${
                    pendingStatusFilter === 'ALL'
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Semua Pending ({prioritizedOrders.length})
                </button>
              </div>
              {selectedConsolidateIds.length > 0 && canCreate && (
                <div className="flex flex-wrap items-center gap-2">
                  {lockedPendingOrder && (
                    <Badge variant="default" className="bg-emerald-100 text-emerald-800 border-emerald-300 text-xs">
                      Customer: {lockedPendingOrder.customer_name}
                    </Badge>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelectedConsolidateIds([])}
                    className="h-7 px-2 text-xs text-slate-600"
                  >
                    Reset
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => handleOpenModal(selectedConsolidateIds[0], selectedConsolidateIds)}
                    className="h-7 gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700"
                  >
                    <Send className="h-3.5 w-3.5" /> Gabung Kirim ({selectedConsolidateIds.length} DO)
                  </Button>
                </div>
              )}
            </div>
            <PageSizeSelect id="ship-pending-page-size" value={shipPendingPag.pageSize} onChange={shipPendingPag.setPageSize} />
          </CardHeader>
          <CardContent>
            <div className="border rounded-lg overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10 text-center">
                      {(() => {
                        const packedInFiltered = filteredPending.filter((o) => o.status === 'PACKED')
                        const targetShipCust =
                          lockedPendingCustomerKey ||
                          shipPendingPag.paginatedItems
                            .find((o) => o.status === 'PACKED')
                            ?.customer_name.trim()
                            .toLowerCase() ||
                          packedInFiltered[0]?.customer_name.trim().toLowerCase() ||
                          null
                        const eligibleSameCust = targetShipCust
                          ? packedInFiltered.filter(
                              (o) => o.customer_name.trim().toLowerCase() === targetShipCust
                            )
                          : []
                        const allChecked =
                          eligibleSameCust.length > 0 &&
                          eligibleSameCust.every((o) => selectedConsolidateIds.includes(o.id))
                        return (
                          <input
                            type="checkbox"
                            disabled={eligibleSameCust.length === 0}
                            aria-label="Pilih semua DO siap kirim untuk customer yang sama"
                            title="Pilih semua DO PACKED untuk 1 Customer yang sama"
                            checked={allChecked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setErrorMsg(null)
                                setSelectedConsolidateIds(eligibleSameCust.map((o) => o.id))
                              } else {
                                setSelectedConsolidateIds([])
                              }
                            }}
                          />
                        )
                      })()}
                    </TableHead>
                    <TableHead>Nomor DO</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead>Alamat Customer</TableHead>
                    <TableHead>Tanggal Order</TableHead>
                    <TableHead className="text-center">Total Qty</TableHead>
                    <TableHead className="text-center">Status</TableHead>
                    <TableHead className="text-center">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shipPendingPag.paginatedItems.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="text-center py-6 text-slate-400">
                        {pendingStatusFilter === 'PACKED'
                          ? 'Belum ada DO berstatus PACKED. Cek tab "Semua Pending" atau selesaikan Packing di Outbound.'
                          : 'Tidak ada order menunggu pengiriman'}
                      </TableCell>
                    </TableRow>
                  ) : (
                    shipPendingPag.paginatedItems.map((o) => {
                      const isDiffCustomer = Boolean(
                        lockedPendingCustomerKey &&
                          o.customer_name.trim().toLowerCase() !== lockedPendingCustomerKey
                      )
                      return (
                        <TableRow key={o.id} className={isDiffCustomer ? 'opacity-60' : ''}>
                          <TableCell className="text-center">
                            <input
                              type="checkbox"
                              disabled={o.status !== 'PACKED' || isDiffCustomer}
                              title={
                                o.status !== 'PACKED'
                                  ? 'Belum selesai Packing'
                                  : isDiffCustomer
                                    ? 'Tidak dapat digabung: Customer berbeda dengan DO yang sudah dipilih'
                                    : undefined
                              }
                              checked={selectedConsolidateIds.includes(o.id)}
                              onChange={() => togglePendingSelect(o)}
                              aria-label={`Pilih ${o.do_number} untuk gabung resi`}
                            />
                          </TableCell>
                          <TableCell className="font-mono text-xs font-bold text-blue-600">{o.do_number}</TableCell>
                          <TableCell className="text-xs font-semibold">{o.customer_name}</TableCell>
                          <TableCell className="text-xs">{o.destination}</TableCell>
                          <TableCell className="text-xs text-slate-500">
                            {format(new Date(o.order_date), 'dd/MM/yyyy HH:mm')}
                          </TableCell>
                          <TableCell className="text-center font-mono text-xs">
                            {o.allocations.reduce((a, x) => a + x.qty_allocated, 0)}
                          </TableCell>
                          <TableCell className="text-center">
                            {o.status === 'PACKED' ? (
                              <Badge variant="success">PACKED (SIAP KIRIM)</Badge>
                            ) : o.status === 'PICKING' ? (
                              <Badge variant="default">PICKING</Badge>
                            ) : (
                              <Badge variant="warning">ALLOCATED</Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              size="sm"
                              disabled={o.status !== 'PACKED'}
                              className="h-8 gap-1.5 text-xs"
                              onClick={() => handleOpenModal(o.id)}
                            >
                              <Send className="h-3.5 w-3.5" />
                              {o.status === 'PACKED' ? 'Proses Kirim' : 'Belum Packing'}
                            </Button>
                          </TableCell>
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </div>
            <TablePaginationFooter
              totalItems={shipPendingPag.totalItems}
              pageSize={shipPendingPag.pageSize}
              currentPage={shipPendingPag.currentPage}
              onPageChange={shipPendingPag.setCurrentPage}
              itemLabel="order"
            />
          </CardContent>
        </Card>
      )}

      {/* TABLE SHIPMENT HISTORY */}
      <Card className={view === 'history' ? 'no-print' : 'hidden'}>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base">Daftar Pengiriman / Resi Ekspedisi ({filteredShipments.length})</CardTitle>
          <PageSizeSelect id="ship-history-page-size" value={shipHistoryPag.pageSize} onChange={shipHistoryPag.setPageSize} />
        </CardHeader>
        <CardContent>
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nomor Pengiriman</TableHead>
                  <TableHead>Ref. No. DO</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Ekspedisi / Kurir</TableHead>
                  <TableHead>No. Resi (AWB)</TableHead>
                  <TableHead className="text-center">Koli & Berat</TableHead>
                  <TableHead>Waktu Berangkat</TableHead>
                  <TableHead className="text-center">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shipHistoryPag.paginatedItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-6 text-slate-400">
                      Belum ada catatan pengiriman
                    </TableCell>
                  </TableRow>
                ) : (
                  shipHistoryPag.paginatedItems.map((shp) => (
                    <TableRow key={shp.id}>
                      <TableCell className="font-bold text-slate-900 font-mono text-xs">
                        {shp.shipment_number}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-blue-600">
                        {getShipmentDoLabel(shp)}
                      </TableCell>
                      <TableCell className="text-xs font-semibold">
                        {shp.outbound.customer_name}
                      </TableCell>
                      <TableCell className="text-xs">
                        <span className="flex items-center gap-1">
                          <Truck className="h-3.5 w-3.5 text-slate-400" /> {shp.courier_name}
                        </span>
                      </TableCell>
                      <TableCell className="font-mono text-xs font-bold text-slate-800">
                        {shp.tracking_number}
                      </TableCell>
                      <TableCell className="text-center font-mono text-xs">
                        {shp.total_colli} Koli ({String(shp.total_weight_kg)} kg)
                      </TableCell>
                      <TableCell className="text-xs text-slate-500">
                        <div>{format(new Date(shp.shipped_at), 'dd/MM/yyyy HH:mm')}</div>
                        <div className="mt-1">
                          {shp.status === 'DELIVERED' ? (
                            <Badge variant="success" className="text-[10px]">
                              DELIVERED ({shp.received_by || 'POD'})
                            </Badge>
                          ) : shp.status === 'DELIVERED_WITH_ISSUE' ? (
                            <Badge variant="warning" className="text-[10px]">
                              DELIVERED (DISCREPANCY)
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px]">
                              SHIPPED
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right space-x-1 whitespace-nowrap">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setPrintShipment(null)
                            setPrintManifest(false)
                            setPrintColli(shp)
                            setTimeout(() => window.print(), 200)
                          }}
                          className="h-8 gap-1 text-xs"
                        >
                          <Printer className="h-3.5 w-3.5" /> Label Koli
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setPrintColli(null)
                            setPrintManifest(false)
                            handlePrint(shp)
                          }}
                          className="h-8 gap-1 text-xs"
                        >
                          <Printer className="h-3.5 w-3.5" /> Surat Jalan
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          <TablePaginationFooter
            totalItems={shipHistoryPag.totalItems}
            pageSize={shipHistoryPag.pageSize}
            currentPage={shipHistoryPag.currentPage}
            onPageChange={shipHistoryPag.setCurrentPage}
            itemLabel="pengiriman"
          />
        </CardContent>
      </Card>

      {/* MODAL PROSES PENGIRIMAN */}
      <Dialog open={openModal} onOpenChange={setOpenModal}>
        <DialogContent className="max-w-xl" onClose={() => setOpenModal(false)}>
          <form onSubmit={handleProcessShipment}>
            <DialogHeader>
              <DialogTitle>Proses Pengiriman & Potong Stok Fisik</DialogTitle>
            </DialogHeader>

            <div className="space-y-4 py-2">
              <div>
                <Label htmlFor="order_select">Pilih Order Siap Kirim (Prioritas: PACKED)</Label>
                <select
                  id="order_select"
                  className="w-full mt-1 border border-slate-300 rounded-md p-2 text-xs bg-white"
                  value={selectedOutboundId}
                  onChange={(e) => {
                    const nextId = Number(e.target.value)
                    setSelectedOutboundId(nextId)
                    setSelectedConsolidateIds([nextId])
                  }}
                >
                  {prioritizedOrders.map((o) => (
                    <option key={o.id} value={o.id} disabled={o.status !== 'PACKED'}>
                      [{o.status === 'PACKED' ? 'SIAP KIRIM' : `${o.status} - BELUM PACKING`}] {o.do_number} — {o.customer_name} ({o.destination})
                    </option>
                  ))}
                </select>
                {sameCustomerPackedOrders.length > 1 && (
                  <div className="mt-2 rounded-md border border-blue-200 bg-blue-50/70 p-2.5 text-xs space-y-1.5">
                    <div className="font-semibold text-blue-900">
                      Gabungkan DO Lain untuk {activeOrder?.customer_name} (1 Resi):
                    </div>
                    <div className="space-y-1 max-h-28 overflow-y-auto">
                      {sameCustomerPackedOrders.map((o) => {
                        const checked = selectedConsolidateIds.includes(o.id)
                        const qty = o.allocations.reduce((acc, a) => acc + a.qty_allocated, 0)
                        return (
                          <label key={o.id} className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={o.id === selectedOutboundId}
                              onChange={() =>
                                setSelectedConsolidateIds((prev) =>
                                  prev.includes(o.id) ? prev.filter((id) => id !== o.id) : [...prev, o.id]
                                )
                              }
                            />
                            <span className="font-mono font-semibold text-blue-700">{o.do_number}</span>
                            <span className="text-slate-600">({qty} Pcs)</span>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                )}
                {activeOrder && activeOrder.status !== 'PACKED' && (
                  <div className="mt-1.5 rounded border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] text-rose-800">
                    Diblokir: DO ini masih berstatus <strong>{activeOrder.status}</strong>. Selesaikan Packing di Outbound sebelum pengiriman.
                  </div>
                )}
              </div>

              {activeOrder && (() => {
                const selectedModalOrders =
                  selectedConsolidateIds.length > 0
                    ? prioritizedOrders.filter((o) => selectedConsolidateIds.includes(o.id))
                    : [activeOrder]
                const combinedQty = selectedModalOrders.reduce(
                  (sum, o) => sum + o.allocations.reduce((acc, a) => acc + a.qty_allocated, 0),
                  0
                )
                const combinedBatches = selectedModalOrders.reduce((sum, o) => sum + o.allocations.length, 0)
                return (
                  <div className="bg-slate-50 p-3 rounded-md border text-xs space-y-1">
                    <div>
                      <span className="text-slate-500">Penerima: </span>
                      <strong className="text-slate-800">{activeOrder.customer_name}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500">Alamat: </span>
                      <span>{activeOrder.destination}</span>
                    </div>
                    <div>
                      <span className="text-slate-500">Total Alokasi ({selectedModalOrders.length} DO): </span>
                      <strong className="font-mono text-emerald-700">{combinedQty} Pcs</strong>{' '}
                      (pada {combinedBatches} batch)
                    </div>
                  </div>
                )
              })()}

              <div>
                <Label htmlFor="courier">Nama Ekspedisi / Armada</Label>
                <select
                  id="courier"
                  className="w-full mt-1 border border-slate-300 rounded-md p-2 text-xs bg-white"
                  value={courierName}
                  onChange={(e) => setCourierName(e.target.value)}
                >
                  {courierOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <Label htmlFor="resi">Nomor Resi / AWB / No Kendaraan</Label>
                <Input
                  id="resi"
                  required
                  placeholder="e.g. AWB-9912081 atau B 9812 SXX"
                  value={trackingNumber}
                  onChange={(e) => setTrackingNumber(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="colli">Jumlah Koli (Colli/Karton)</Label>
                  <Input
                    id="colli"
                    type="number"
                    min={1}
                    required
                    value={totalColli}
                    onChange={(e) => setTotalColli(Number(e.target.value))}
                  />
                </div>
                <div>
                  <Label htmlFor="weight">Berat Total (kg)</Label>
                  <Input
                    id="weight"
                    type="number"
                    step="0.1"
                    min={0.1}
                    required
                    value={totalWeight}
                    onChange={(e) => setTotalWeight(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="dispatch_temp">Suhu Kirim CCP (Opsional)</Label>
                  <Input
                    id="dispatch_temp"
                    placeholder="e.g. 2.5°C - 6.0°C"
                    value={dispatchTemp}
                    onChange={(e) => setDispatchTemp(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="shipping_cost">Biaya Ongkir Rp (Opsional)</Label>
                  <Input
                    id="shipping_cost"
                    type="number"
                    min={0}
                    value={shippingCost}
                    onChange={(e) => setShippingCost(Number(e.target.value) || 0)}
                  />
                </div>
              </div>

              <div className="bg-rose-50 border border-rose-200 p-2.5 rounded-md text-xs text-rose-800">
                <strong>Catatan Atomik:</strong> Menekan tombol proses di bawah akan memotong stok fisik gudang secara permanen dan merilis status DO menjadi SHIPPED.
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpenModal(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={loading || !activeOrder || activeOrder.status !== 'PACKED'}>
                {loading ? 'Memproses Pengiriman...' : 'Konfirmasi Kirim & Potong Stok'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* PRINT LABEL COLLI (FLUID FILL MENGIKUTI UKURAN KERTAS THERMAL/LABEL — 1 HALAMAN) */}
      {printColli && (() => {
        const colliCount = Math.max(1, printColli.total_colli)
        const isCold =
          Boolean(printColli.dispatch_temp?.trim()) ||
          getShipmentOrders(printColli).some((o) => o.allocations.some((a) => isCCPItem(a.bin_code)))
        return (
          <div className="print-only bg-white text-black p-0 m-0 w-full">
            <style>{`@media print { @page { size: auto; margin: 2mm; } html, body { margin: 0 !important; padding: 0 !important; } }`}</style>
            {Array.from({ length: colliCount }, (_, idx) => (
              <div
                key={idx}
                className={`w-full box-border bg-white text-slate-900 border-2 border-slate-900 rounded-sm p-2.5 flex flex-col gap-1.5 break-inside-avoid ${
                  idx < colliCount - 1 ? 'break-after-page' : ''
                }`}
                style={
                  idx < colliCount - 1
                    ? { breakInside: 'avoid', pageBreakInside: 'avoid', breakAfter: 'page', pageBreakAfter: 'always' }
                    : { breakInside: 'avoid', pageBreakInside: 'avoid', breakAfter: 'auto', pageBreakAfter: 'auto' }
                }
              >
                <div className="flex items-start justify-between border-b-2 border-slate-900 pb-1.5 gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-extrabold tracking-tight uppercase leading-tight">
                      {warehouseConfig.company_name}
                    </div>
                    <div className="text-[9.5px] text-slate-600 leading-tight">Gudang Farmasi &amp; Alkes CDOB</div>
                  </div>
                  {isCold ? (
                    <span className="px-1.5 py-0.5 bg-sky-700 text-white text-[9.5px] font-bold rounded-sm tracking-wide shrink-0">
                      COLD CHAIN 2–8°C
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 bg-slate-200 text-slate-800 text-[9.5px] font-bold rounded-sm tracking-wide shrink-0">
                      REGULER
                    </span>
                  )}
                </div>

                <div className="border-b border-slate-300 pb-1.5 space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[9.5px] text-slate-500 uppercase font-semibold">No. Resi (AWB)</div>
                      <div className="text-sm font-mono font-extrabold tracking-wide leading-tight">
                        {printColli.tracking_number}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[9.5px] text-slate-500 uppercase font-semibold">Colli</div>
                      <div className="text-base font-mono font-black leading-none border-2 border-slate-900 px-1.5 py-0.5">
                        {idx + 1} / {printColli.total_colli}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-col items-center">
                    <Code128Barcode value={`${printColli.shipment_number}-C${idx + 1}`} height={28} className="max-w-full" />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10.5px] border-b border-slate-300 pb-1.5">
                  <div className="col-span-2 flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="text-[9.5px] text-slate-500">No. DO</div>
                      <div className="font-mono font-bold break-words leading-tight">
                        {getShipmentDoLabel(printColli)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[9.5px] text-slate-500">Berat Total</div>
                      <div className="font-mono font-bold whitespace-nowrap leading-tight">
                        {String(printColli.total_weight_kg)} Kg
                      </div>
                    </div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-[9.5px] text-slate-500">Ekspedisi / Kurir</div>
                    <div className="font-semibold leading-tight">{printColli.courier_name}</div>
                  </div>
                  {printColli.dispatch_temp && (
                    <div className="col-span-2">
                      <div className="text-[9.5px] text-slate-500">Suhu Kirim CCP</div>
                      <div className="font-mono font-semibold leading-tight">{printColli.dispatch_temp}</div>
                    </div>
                  )}
                </div>

                <div className="border-b border-slate-300 pb-1.5">
                  <div className="text-[9.5px] text-slate-500 uppercase font-semibold">
                    Penerima (Customer)
                  </div>
                  <div className="text-xs font-bold text-slate-900 leading-tight">
                    {printColli.outbound.customer_name}
                  </div>
                  <div className="text-[10.5px] text-slate-700 leading-tight">
                    {printColli.outbound.destination}
                  </div>
                </div>

                <div className="text-[9.5px] font-bold text-center bg-slate-100 border border-slate-300 rounded-sm py-1 px-1.5 leading-tight">
                  {isCold
                    ? 'JAGA SUHU 2–8°C • JANGAN TERKENA SINAR MATAHARI • JANGAN DIBANTING'
                    : 'SIMPAN DI TEMPAT SEJUK & KERING • JANGAN DIBANTING'}
                </div>
              </div>
            ))}
          </div>
        )
      })()}

      {/* DEDICATED A4 PRINT VIEW FOR DELIVERY NOTE (SURAT JALAN PENGIRIMAN — RINGKAS 1 HALAMAN PER DO & KOLI) */}
      {printShipment && (() => {
        const orders = getShipmentOrders(printShipment)
        const doSummaries = orders.map((o) => {
          const skuCount = new Set(o.allocations.map((a) => a.item.item_code)).size
          const totalQty = o.allocations.reduce((s, a) => s + a.qty_allocated, 0)
          const hasCCP = o.allocations.some((a) => isCCPItem(a.bin_code))
          return {
            do_number: o.do_number,
            skuCount,
            totalQty,
            hasCCP,
          }
        })
        const grandSku = doSummaries.reduce((s, d) => s + d.skuCount, 0)
        const grandQty = doSummaries.reduce((s, d) => s + d.totalQty, 0)
        const anyCCP = doSummaries.some((d) => d.hasCCP)
        return (
        <div className="print-only p-0 text-black bg-white w-full font-sans">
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
                SURAT JALAN PENGIRIMAN
              </div>
              <Code128Barcode value={printShipment.shipment_number} />
            </div>
          </div>

          {/* Meta Info */}
          <div className="grid grid-cols-2 gap-4 text-xs mb-3">
            <table className="w-full">
              <tbody>
                <tr>
                  <td className="font-semibold py-1 w-32">Kepada Faskes:</td>
                  <td className="font-bold text-sm">{printShipment.outbound.customer_name}</td>
                </tr>
                <tr>
                  <td className="font-semibold py-1 align-top">Alamat Tujuan:</td>
                  <td>{printShipment.outbound.destination}</td>
                </tr>
                <tr>
                  <td className="font-semibold py-1">Dokumen DO:</td>
                  <td className="font-bold">{doSummaries.length} Lembar DO Terlampir</td>
                </tr>
              </tbody>
            </table>
            <table className="w-full">
              <tbody>
                <tr>
                  <td className="font-semibold py-1 w-36">Tanggal Pengiriman:</td>
                  <td>{format(new Date(printShipment.shipped_at), 'dd MMMM yyyy HH:mm')}</td>
                </tr>
                <tr>
                  <td className="font-semibold py-1">Kurir / Ekspedisi:</td>
                  <td className="font-bold">{printShipment.courier_name}</td>
                </tr>
                <tr>
                  <td className="font-semibold py-1">No. Resi / AWB:</td>
                  <td className="font-mono font-bold text-sm">{printShipment.tracking_number}</td>
                </tr>
                <tr>
                  <td className="font-semibold py-1">Total Kemasan:</td>
                  <td className="font-bold">
                    {printShipment.total_colli} Koli / Berat: {String(printShipment.total_weight_kg)} kg
                    {printShipment.dispatch_temp ? ` · Suhu Kirim: ${printShipment.dispatch_temp}` : ''}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Tabel Ringkasan Dokumen DO Terlampir (1 Halaman Ringkas — Tanpa Ekspos Rincian Item ke Kurir) */}
          <div className="mb-3">
            <table className="w-full border-collapse border border-black text-xs">
              <thead>
                <tr className="bg-slate-100 uppercase">
                  <th className="border border-black px-2 py-1.5 text-center w-10">No</th>
                  <th className="border border-black px-2 py-1.5 text-left">Nomor DO Terlampir</th>
                  <th className="border border-black px-2 py-1.5 text-center w-24">Jml SKU</th>
                  <th className="border border-black px-2 py-1.5 text-right w-24">Total Qty</th>
                  <th className="border border-black px-2 py-1.5 text-left">Penanda Khusus / Penanganan</th>
                </tr>
              </thead>
              <tbody>
                {doSummaries.map((d, idx) => (
                  <tr key={d.do_number}>
                    <td className="border border-black px-2 py-1.5 text-center font-mono">{idx + 1}</td>
                    <td className="border border-black px-2 py-1.5 font-mono font-bold">{d.do_number}</td>
                    <td className="border border-black px-2 py-1.5 text-center font-mono">
                      {d.skuCount} SKU
                    </td>
                    <td className="border border-black px-2 py-1.5 text-right font-mono font-bold">
                      {d.totalQty.toLocaleString('id-ID')}
                    </td>
                    <td className="border border-black px-2 py-1.5">
                      {d.hasCCP ? (
                        <strong>* Ada Produk Cold Chain (2–8°C)</strong>
                      ) : (
                        <span>Suhu Ruang (&le; 25°C)</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-bold">
                  <td colSpan={2} className="border border-black px-2 py-1.5 text-right uppercase">
                    Total ({doSummaries.length} DO)
                  </td>
                  <td className="border border-black px-2 py-1.5 text-center font-mono">
                    {grandSku} SKU
                  </td>
                  <td className="border border-black px-2 py-1.5 text-right font-mono">
                    {grandQty.toLocaleString('id-ID')}
                  </td>
                  <td className="border border-black px-2 py-1.5 font-mono">
                    {printShipment.total_colli} Koli &bull; {String(printShipment.total_weight_kg)} kg
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Checklist Serah-Terima Koli & Signatures */}
          <div
            className="break-inside-avoid"
            style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
          >
            <div className="border border-black p-2.5 mb-3 text-[11px] bg-slate-50 space-y-1">
              <div className="font-bold">Checklist Serah-Terima Koli (Kurir &amp; Penerima):</div>
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                <span>[ &nbsp; ] Jumlah Koli sesuai ({printShipment.total_colli} Koli)</span>
                <span>[ &nbsp; ] Segel &amp; kardus utuh tidak rusak</span>
                <span>[ &nbsp; ] Amplop dokumen DO terlampir ({doSummaries.length} DO)</span>
                {anyCCP && <span>[ &nbsp; ] Ice pack / coolbox terpasang (Cold Chain 2–8°C)</span>}
              </div>
              <p className="text-[10px] text-slate-600 italic pt-0.5">
                Catatan: Rincian nama produk, nomor batch, dan tanggal kedaluwarsa terlampir lengkap pada masing-masing lembar DO di dalam amplop paket. Barang telah diperiksa dalam kondisi baik dan bersegel utuh saat diserahterimakan kepada pihak kurir/ekspedisi.
              </p>
            </div>

            {/* Signatures */}
            <div
              className="grid grid-cols-3 gap-6 text-center text-xs mt-2 pt-1 break-inside-avoid"
              style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
            >
              <div>
                <p className="font-semibold mb-[68px]">Pengirim (Gudang Farmasi),</p>
                <p className="border-t border-black pt-1 mx-4 font-bold">( ........................................ )</p>
              </div>
              <div>
                <p className="font-semibold mb-[68px]">Kurir Pengantar,</p>
                <p className="border-t border-black pt-1 mx-4 font-bold">( ........................................ )</p>
                <p className="text-[10px] text-slate-500">{printShipment.courier_name}</p>
              </div>
              <div>
                <p className="font-semibold mb-[68px]">Penerima (Faskes / Klinik),</p>
                <p className="border-t border-black pt-1 mx-4 font-bold">( ........................................ )</p>
                <p className="text-[10px] text-slate-500">Nama Terang, Cap &amp; Tanggal</p>
              </div>
            </div>
            <div className="mt-3 pt-1.5 border-t border-dashed border-black text-[9.5px] leading-tight flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
              <span className="font-bold uppercase tracking-wide">Distribusi Dokumen:</span>
              <span>
                <strong>Putih</strong> : Customer &nbsp;|&nbsp; <strong>Pink</strong> : Arsip Gudang &nbsp;|&nbsp; <strong>Kuning</strong> : Ekspedisi
              </span>
            </div>
          </div>
        </div>
        )
      })()}

      {/* PRINT MANIFEST SERAH TERIMA EKSPEDISI (A4) */}
      {printManifest && filteredShipments.length > 0 && (
        <div className="print-only p-0 text-black bg-white w-full font-sans">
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
              <div className="border-2 border-black px-3 py-1 font-bold text-xs uppercase tracking-wider mb-1">
                MANIFEST SERAH TERIMA EKSPEDISI
              </div>
              <div className="text-[10px]">
                Kurir: <strong>{historyCourierFilter === 'ALL' ? 'Semua Ekspedisi' : historyCourierFilter}</strong>
              </div>
              <div className="text-[10px]">Dicetak: {format(new Date(), 'dd/MM/yyyy HH:mm')}</div>
            </div>
          </div>

          <div className="flex justify-between text-xs mb-2 font-semibold">
            <span>Total Resi: {filteredShipments.length} Pengiriman</span>
            <span>
              Total Koli: {filteredShipments.reduce((s, x) => s + x.total_colli, 0)} Koli • Total Berat:{' '}
              {filteredShipments.reduce((s, x) => s + Number(x.total_weight_kg || 0), 0).toFixed(1)} Kg
            </span>
          </div>

          <table className="w-full border-collapse border border-black text-[11px] mb-4">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-black p-1.5 text-center w-8">No</th>
                <th className="border border-black p-1.5 text-left">No. Pengiriman</th>
                <th className="border border-black p-1.5 text-left">No. Resi (AWB)</th>
                <th className="border border-black p-1.5 text-left">Ref. No. DO</th>
                <th className="border border-black p-1.5 text-left">Customer</th>
                <th className="border border-black p-1.5 text-left">Ekspedisi</th>
                <th className="border border-black p-1.5 text-center">Koli / Kg</th>
                <th className="border border-black p-1.5 text-center">Suhu CCP</th>
                <th className="border border-black p-1.5 text-center w-12">Cek</th>
              </tr>
            </thead>
            <tbody>
              {filteredShipments.map((s, idx) => (
                <tr key={s.id}>
                  <td className="border border-black p-1.5 text-center">{idx + 1}</td>
                  <td className="border border-black p-1.5 font-mono font-bold">{s.shipment_number}</td>
                  <td className="border border-black p-1.5 font-mono">{s.tracking_number}</td>
                  <td className="border border-black p-1.5 font-mono">{getShipmentDoLabel(s)}</td>
                  <td className="border border-black p-1.5">{s.outbound.customer_name}</td>
                  <td className="border border-black p-1.5">{s.courier_name}</td>
                  <td className="border border-black p-1.5 text-center font-mono">
                    {s.total_colli} / {String(s.total_weight_kg)}
                  </td>
                  <td className="border border-black p-1.5 text-center font-mono">{s.dispatch_temp || '-'}</td>
                  <td className="border border-black p-1.5 text-center">[ ]</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="grid grid-cols-2 gap-8 text-center text-xs mt-4 pt-2 break-inside-avoid">
            <div>
              <p className="font-semibold mb-[80px]">Diserahkan Oleh (Logistik Gudang),</p>
              <p className="border-t border-black pt-1 mx-8 font-bold">( ........................................ )</p>
            </div>
            <div>
              <p className="font-semibold mb-[80px]">Diterima Oleh (Driver / Kurir Ekspedisi),</p>
              <p className="border-t border-black pt-1 mx-8 font-bold">( ........................................ )</p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
