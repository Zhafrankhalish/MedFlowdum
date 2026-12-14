'use client'

import React, { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Prisma } from '@prisma/client'
import * as XLSX from 'xlsx'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { autoFlagExpiredToZone25 } from '@/lib/actions'
import {
  BUILTIN_ROLE_DEFINITIONS,
  getUserRoleLabel,
  type RoleDefinitionDTO,
} from '@/lib/auth-types'
import { Download, Printer, Search, ShieldAlert, CheckCircle2, RefreshCw } from 'lucide-react'
import { PageSizeSelect, TablePaginationFooter, type PageSizeOption } from '@/components/table-pagination'
import SearchableSelect from '@/components/searchable-select'
import { exportSheetWithHeaders } from '@/lib/excel-export'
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
  min_stock: number
}

interface InventoryBatchReport {
  id: number
  item_id: number
  location_id: number
  batch_number: string
  expired_date: Date
  qty_physical: number
  qty_reserved: number
  qty_available: number
  item: MasterItemSimple
  location: LocationSimple
}

interface StockMovementReport {
  id: number
  item_id: number
  bin_code: string
  batch_number: string
  expired_date: Date
  movement_type: string
  reference_no: string
  qty_change: number
  balance_after: number
  item_balance_after: number
  actor_user_id?: number | null
  actor_username?: string | null
  actor_name?: string | null
  actor_role?: string | null
  createdAt: Date
  item: MasterItemSimple
}

function getMovementActionLabel(movementType: string): string {
  switch (movementType) {
    case 'INITIAL_IMPORT':
      return 'Import Saldo Awal'
    case 'INITIAL_STOCK':
      return 'Saldo Awal Sistem'
    case 'INBOUND':
      return 'Penerimaan Barang (GRN)'
    case 'TRANSFER_OUT':
      return 'Mutasi Keluar Rak'
    case 'TRANSFER_IN':
      return 'Mutasi Masuk Rak'
    case 'OUTBOUND_SHIPPED':
      return 'Pengeluaran & Pengiriman'
    case 'RETURN_IN':
    case 'RETURN_CLINIC':
      return 'Retur Masuk (Klinik)'
    case 'RETURN_OUT':
      return 'Retur Keluar (Vendor)'
    case 'DISCREPANCY_QUARANTINE':
      return 'Karantina Selisih Kirim (27-B)'
    case 'STOCK_ADJUSTMENT':
      return 'Penyesuaian Stok (Adjustment)'
    case 'STOCK_DISPOSAL':
      return 'Pemusnahan Stok (BA)'
    case 'BATCH_CORRECTION_OUT':
      return 'Koreksi Batch Keluar'
    case 'BATCH_CORRECTION_IN':
      return 'Koreksi Batch Masuk'
    case 'OPNAME_PLUS':
      return 'Opname Positif (+)'
    case 'OPNAME_MINUS':
      return 'Opname Negatif (-)'
    case 'RESERVE':
      return 'Reservasi Alokasi FEFO'
    case 'RESERVE_RELEASE':
      return 'Batal Reservasi DO'
    default:
      return movementType
  }
}

interface POReport {
  id: number
  po_number: string
  vendor_name: string
  order_date: Date
  expected_date?: Date | null
  status: string
  items: {
    id: number
    qty_ordered: number
    qty_received: number
    item: MasterItemSimple
  }[]
  goodsReceipts: { id: number; grn_number: string; received_date?: Date }[]
}

interface ShipmentReport {
  id: number
  shipment_number: string
  courier_name: string
  tracking_number: string
  total_colli: number
  total_weight_kg: Prisma.Decimal | number | string
  status?: string
  shipped_at: Date
  delivered_at?: Date | string | null
  received_by?: string | null
  outbound: {
    do_number: string
    customer_name: string
    destination: string
    allocations: { id: number; qty_allocated: number }[]
  }
  consolidatedOrders?: {
    id: number
    do_number: string
  }[]
}

function getReportDoNumbers(s: ShipmentReport): string[] {
  return s.consolidatedOrders && s.consolidatedOrders.length > 0
    ? s.consolidatedOrders.map((o) => o.do_number)
    : [s.outbound.do_number]
}

function getReportDoLabel(s: ShipmentReport): string {
  return getReportDoNumbers(s).join(', ')
}

interface RejectedRequestReport {
  id: string
  request_number: string
  request_date: Date
  requester_name: string
  do_number: string | null
  item_code: string
  item_name: string
  uom: string
  qty_requested: number
  qty_allocated: number
  qty_rejected: number
  rejection_category?: 'SHORTFALL' | 'REJECTED_ADMIN'
  rejection_reason?: string
}

interface DiscrepancyReportRow {
  id: number
  discrepancy_number: string
  created_at: string
  shipment_number: string
  do_number: string
  customer_name: string
  courier_name: string
  item_code: string
  item_name: string
  uom: string
  batch_number: string
  discrepancy_type: string
  qty_shipped: number
  qty_received: number
  qty_discrepancy: number
  status: string
  resolution_type: string | null
  linked_doc_number: string | null
  kg_approved_by: string | null
  apj_approved_by: string | null
  notes: string
}

export default function ReportsClient({
  batches,
  movements,
  pos,
  shipments,
  rejectedRequests = [],
  discrepancies = [],
  locations = [],
  masterItems = [],
  roles = BUILTIN_ROLE_DEFINITIONS,
  serverFrom = '',
  serverTo = '',
  initialTab = 'stock',
  initialMovItemId = 'ALL',
  initialMovSearch = '',
}: {
  batches: InventoryBatchReport[]
  movements: StockMovementReport[]
  pos: POReport[]
  shipments: ShipmentReport[]
  rejectedRequests?: RejectedRequestReport[]
  discrepancies?: DiscrepancyReportRow[]
  locations?: LocationSimple[]
  masterItems?: MasterItemSimple[]
  roles?: RoleDefinitionDTO[]
  serverFrom?: string
  serverTo?: string
  initialTab?: string
  initialMovItemId?: string
  initialMovSearch?: string
}) {
  const router = useRouter()
  const [isLoadingPeriod, startPeriodTransition] = useTransition()
  const [periodFrom, setPeriodFrom] = useState(serverFrom)
  const [periodTo, setPeriodTo] = useState(serverTo)
  const [activeTab, setActiveTab] = useState(initialTab)
  const [selectedReport, setSelectedReport] = useState(initialTab)

  React.useEffect(() => {
    setActiveTab(initialTab)
    setSelectedReport(initialTab)
  }, [initialTab])

  React.useEffect(() => {
    setPeriodFrom(serverFrom)
    setPeriodTo(serverTo)
  }, [serverFrom, serverTo])

  const REPORT_CATALOG: Record<string, { label: string; desc: string }> = {
    stock: {
      label: 'Stok per Ruangan & ED Alert',
      desc: 'Ringkasan saldo fisik, reservasi, tersedia, dan peringatan dini kedaluwarsa lintas rak.',
    },
    movements: {
      label: 'Kartu Stok (Audit Trail)',
      desc: 'Mutasi keluar-masuk barang kronologis dengan perhitungan saldo awal otomatis sebelum periode.',
    },
    inbound: {
      label: 'PO & Penerimaan (Inbound)',
      desc: 'Realisasi Purchase Order, ETA vendor, dan status penerimaan GRN.',
    },
    shipping: {
      label: 'Rekapitulasi Pengiriman',
      desc: 'Daftar pengiriman, nomor resi ekspedisi, berat/koli, biaya ongkir, dan status POD.',
    },
    'rejected-requests': {
      label: 'Permintaan Ditolak / Kurang',
      desc: 'Item permintaan customer yang tidak terpenuhi penuh saat proses alokasi DO.',
    },
    discrepancy: {
      label: 'Discrepancy Pengiriman',
      desc: 'Rekap selisih penerimaan klinik (Kurang, Lebih, Pecah/Rusak) beserta status Approval 2 Tingkat.',
    },
  }

  const navigateReport = (
    nextTab: string,
    fromVal: string,
    toVal: string,
    itemIdVal: string = movementItemFilter,
    qVal: string = movementSearch
  ) => {
    const qs = new URLSearchParams()
    qs.set('tab', nextTab)
    if (fromVal) qs.set('from', fromVal)
    if (toVal) qs.set('to', toVal)
    if (nextTab === 'movements') {
      if (itemIdVal && itemIdVal !== 'ALL') qs.set('itemId', itemIdVal)
      if (qVal.trim()) qs.set('q', qVal.trim())
    }
    startPeriodTransition(() => {
      router.push(`/reports?${qs.toString()}`)
    })
  }
  const [poSearch, setPoSearch] = useState('')
  const [poVendorFilter, setPoVendorFilter] = useState('ALL')
  const [poStatusFilter, setPoStatusFilter] = useState('ALL')
  const [shipSearch, setShipSearch] = useState('')
  const [shipStatusFilter, setShipStatusFilter] = useState('ALL')
  const [discSearch, setDiscSearch] = useState('')
  const [discTypeFilter, setDiscTypeFilter] = useState('ALL')
  const [discStatusFilter, setDiscStatusFilter] = useState('ALL')
  const [shipCourierFilter, setShipCourierFilter] = useState('ALL')
  const [rejSearch, setRejSearch] = useState('')
  const [rejCustomerFilter, setRejCustomerFilter] = useState('ALL')
  const [rejCategoryFilter, setRejCategoryFilter] = useState<'ALL' | 'SHORTFALL' | 'REJECTED_ADMIN'>('ALL')

  // Stock Filter states
  const [stockSearch, setStockSearch] = useState('')
  const [zoneFilter, setZoneFilter] = useState('ALL')
  const [binFilter, setBinFilter] = useState('ALL')
  const [salableFilter, setSalableFilter] = useState('ALL')

  // Movement Filter states
  const [movementSearch, setMovementSearch] = useState(initialMovSearch)
  const [movementItemFilter, setMovementItemFilter] = useState(initialMovItemId)
  React.useEffect(() => {
    setMovementItemFilter(initialMovItemId)
  }, [initialMovItemId])
  React.useEffect(() => {
    setMovementSearch(initialMovSearch)
  }, [initialMovSearch])
  React.useEffect(() => {
    if (activeTab !== 'movements') return
    const nextQ = movementSearch.trim()
    if (nextQ === initialMovSearch.trim()) return
    const t = setTimeout(() => {
      const qs = new URLSearchParams()
      qs.set('tab', 'movements')
      if (periodFrom) qs.set('from', periodFrom)
      if (periodTo) qs.set('to', periodTo)
      if (movementItemFilter && movementItemFilter !== 'ALL') qs.set('itemId', movementItemFilter)
      if (nextQ) qs.set('q', nextQ)
      startPeriodTransition(() => {
        router.replace(`/reports?${qs.toString()}`)
      })
    }, 350)
    return () => clearTimeout(t)
  }, [movementSearch, activeTab, periodFrom, periodTo, movementItemFilter, initialMovSearch, router])
  const [movementTypeFilter, setMovementTypeFilter] = useState('ALL')
  const [movementBinFilter, setMovementBinFilter] = useState('ALL')
  const [movementActorFilter, setMovementActorFilter] = useState('ALL')
  const [showReservationLogs, setShowReservationLogs] = useState(false)
  const [movementPageSize, setMovementPageSize] = useState<PageSizeOption>(10)
  const [movementPage, setMovementPage] = useState(1)
  const [stockPageSize, setStockPageSize] = useState<PageSizeOption>(10)
  const [stockPage, setStockPage] = useState(1)
  const [poPageSize, setPoPageSize] = useState<PageSizeOption>(10)
  const [poPage, setPoPage] = useState(1)
  const [shipPageSize, setShipPageSize] = useState<PageSizeOption>(10)
  const [shipPage, setShipPage] = useState(1)
  const [rejPageSize, setRejPageSize] = useState<PageSizeOption>(10)
  const [rejPage, setRejPage] = useState(1)

  // Auto-flag loading
  const [flagging, setFlagging] = useState(false)
  const [flagMessage, setFlagMessage] = useState<string | null>(null)

  const today = new Date()

  const getExpiryStatus = (expDate: Date) => {
    const d = new Date(expDate)
    const diffDays = Math.ceil((d.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))

    if (diffDays <= 0) {
      return { badge: <Badge variant="danger">EXPIRED</Badge>, label: 'EXPIRED', diffDays }
    } else if (diffDays <= 90) {
      return {
        badge: <Badge variant="destructive">&lt; 90 Hari (Kritis)</Badge>,
        label: 'CRITICAL',
        diffDays,
      }
    } else if (diffDays <= 180) {
      return {
        badge: <Badge variant="warning">90–180 Hari</Badge>,
        label: 'WARNING',
        diffDays,
      }
    } else {
      return {
        badge: <Badge variant="success">&gt; 180 Hari (Aman)</Badge>,
        label: 'SAFE',
        diffDays,
      }
    }
  }

  // Filter batches
  const filteredBatches = batches.filter((b) => {
    const matchesSearch =
      b.item.item_name.toLowerCase().includes(stockSearch.toLowerCase()) ||
      b.item.item_code.toLowerCase().includes(stockSearch.toLowerCase()) ||
      b.batch_number.toLowerCase().includes(stockSearch.toLowerCase()) ||
      b.location.bin_code.toLowerCase().includes(stockSearch.toLowerCase())

    const matchesZone = zoneFilter === 'ALL' || b.location.zone_code === zoneFilter
    const matchesBin = binFilter === 'ALL' || b.location.bin_code === binFilter
    const matchesSalable =
      salableFilter === 'ALL' ||
      (salableFilter === 'SALABLE' && b.location.is_salable) ||
      (salableFilter === 'NON_SALABLE' && !b.location.is_salable)

    return matchesSearch && matchesZone && matchesBin && matchesSalable
  })

  const isReservationType = (t: string) => t === 'RESERVE' || t === 'RESERVE_RELEASE'

  const zoneOptions = Array.from(
    new Map(locations.map((l) => [l.zone_code, l.zone_name])).entries()
  ).sort((a, b) => a[0].localeCompare(b[0]))

  const actorOptions = Array.from(
    movements
      .reduce(
        (acc, m) => {
          const username = m.actor_username || 'system'
          if (!acc.has(username)) {
            acc.set(username, {
              username,
              name: m.actor_name || username,
              role: m.actor_role || null,
            })
          }
          return acc
        },
        new Map<string, { username: string; name: string; role: string | null }>()
      )
      .values()
  ).sort((a, b) => a.name.localeCompare(b.name))

  // Filter movements
  const filteredMovements = movements.filter((m) => {
    const q = movementSearch.toLowerCase()
    const matchesSearch =
      m.item.item_name.toLowerCase().includes(q) ||
      m.item.item_code.toLowerCase().includes(q) ||
      m.batch_number.toLowerCase().includes(q) ||
      m.reference_no.toLowerCase().includes(q) ||
      m.bin_code.toLowerCase().includes(q) ||
      (m.actor_username || '').toLowerCase().includes(q) ||
      (m.actor_name || '').toLowerCase().includes(q) ||
      (m.actor_role || '').toLowerCase().includes(q)

    const matchesItem = movementItemFilter === 'ALL' || String(m.item_id) === movementItemFilter
    const matchesType = movementTypeFilter === 'ALL' || m.movement_type === movementTypeFilter
    const matchesBin = movementBinFilter === 'ALL' || m.bin_code === movementBinFilter
    const matchesActor =
      movementActorFilter === 'ALL' || (m.actor_username || 'system') === movementActorFilter
    const matchesReservation =
      showReservationLogs ||
      movementTypeFilter === 'RESERVE' ||
      movementTypeFilter === 'RESERVE_RELEASE' ||
      !isReservationType(m.movement_type)

    return (
      matchesSearch &&
      matchesItem &&
      matchesType &&
      matchesBin &&
      matchesActor &&
      matchesReservation
    )
  })

  const uniqueFilteredItemIds = Array.from(new Set(filteredMovements.map((m) => m.item_id)))
  const focusedItemId =
    movementItemFilter !== 'ALL'
      ? Number(movementItemFilter)
      : uniqueFilteredItemIds.length === 1
        ? uniqueFilteredItemIds[0]
        : null
  const focusedItemSummary = (() => {
    if (focusedItemId === null) return null
    const item =
      masterItems.find((i) => i.id === focusedItemId) ||
      filteredMovements.find((m) => m.item_id === focusedItemId)?.item
    if (!item) return null
    const itemMoves = movements.filter((m) => m.item_id === focusedItemId)
    const inboundQty = itemMoves
      .filter((m) => !isReservationType(m.movement_type) && m.movement_type !== 'TRANSFER_IN' && m.qty_change > 0)
      .reduce((s, m) => s + m.qty_change, 0)
    const outboundQty = itemMoves
      .filter((m) => !isReservationType(m.movement_type) && m.movement_type !== 'TRANSFER_OUT' && m.qty_change < 0)
      .reduce((s, m) => s + Math.abs(m.qty_change), 0)
    const itemBatches = batches.filter((b) => b.item_id === focusedItemId)
    const physStock = itemBatches.reduce((s, b) => s + b.qty_physical, 0)
    const reservedStock = itemBatches.reduce((s, b) => s + b.qty_reserved, 0)
    const availStock = itemBatches.reduce((s, b) => s + b.qty_available, 0)
    return { item, inboundQty, outboundQty, physStock, reservedStock, availStock }
  })()


  // Auto-flag handler
  const handleAutoFlagExpired = async () => {
    setFlagging(true)
    setFlagMessage(null)
    const res = await autoFlagExpiredToZone25()
    if (res.success) {
      setFlagMessage(
        res.count && res.count > 0
          ? `Sukses! Sebanyak ${res.count} batch kedaluwarsa otomatis dipindahkan ke Ruang Expired (25-A).`
          : 'Pemeriksaan selesai. Tidak ditemukan batch kedaluwarsa di dalam rak salable.'
      )
      setTimeout(() => window.location.reload(), 1500)
    } else {
      setFlagMessage(`Gagal: ${res.error}`)
    }
    setFlagging(false)
  }

  // Excel Exporters
  const exportStockExcel = () => {
    const rows = filteredBatches.map((b) => ({
      'Kode Bin': b.location.bin_code,
      Zona: b.location.zone_name,
      'Status Salable': b.location.is_salable ? 'SALABLE' : 'NON-SALABLE',
      'Kode Item': b.item.item_code,
      'Nama Item': b.item.item_name,
      'No Batch': b.batch_number,
      'Expired Date': format(new Date(b.expired_date), 'yyyy-MM-dd'),
      'Status ED': getExpiryStatus(b.expired_date).label,
      'Qty Fisik': b.qty_physical,
      'Qty Reservasi': b.qty_reserved,
      'Qty Tersedia': b.qty_available,
      Satuan: b.item.uom,
    }))
    const ws = XLSX.utils.json_to_sheet(rows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Stok_Ruangan')
    XLSX.writeFile(wb, `laporan_stok_ruangan_${format(new Date(), 'yyyyMMdd')}.xlsx`)
  }

  const exportMovementsExcel = () => {
    const rows = filteredMovements.map((m) => {
      const isRes = isReservationType(m.movement_type)
      return {
        Waktu: format(new Date(m.createdAt), 'yyyy-MM-dd HH:mm:ss'),
        'Username Akun': m.actor_username || 'system',
        'Nama Pelaku': m.actor_name || m.actor_username || 'Sistem',
        'Peran Pelaku': m.actor_role ? getUserRoleLabel(m.actor_role, roles) : 'Sistem',
        'Tipe Mutasi': m.movement_type,
        Aktivitas: getMovementActionLabel(m.movement_type),
        'Nomor Referensi': m.reference_no,
        'Kode Bin': m.bin_code,
        'Kode Item': m.item.item_code,
        'Nama Item': m.item.item_name,
        'No Batch': m.batch_number,
        'Perubahan Fisik': isRes ? 0 : m.qty_change,
        'Catatan Reservasi':
          m.movement_type === 'RESERVE'
            ? `Reservasi ${Math.abs(m.qty_change)}`
            : m.movement_type === 'RESERVE_RELEASE'
              ? `Batal Reservasi ${Math.abs(m.qty_change)}`
              : '-',
        'Saldo Batch/Rak': m.balance_after,
        'Saldo Total Item': m.item_balance_after,
      }
    })
    const ws = XLSX.utils.json_to_sheet(rows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Kartu_Stok')
    XLSX.writeFile(wb, `kartu_stok_audit_${format(new Date(), 'yyyyMMdd')}.xlsx`)
  }

  return (
    <div className="p-6 space-y-5 max-w-7xl mx-auto">
      <div className="no-print flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)]">
            Pusat Laporan &amp; Analitik
          </h1>
          <p className="text-sm text-[var(--color-muted)] mt-0.5">
            Pilih jenis laporan dan rentang periode pada form generator di bawah.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() => window.print()}
            className="flex items-center gap-2 text-xs"
          >
            <Printer className="h-4 w-4" /> Cetak Laporan
          </Button>
        </div>
      </div>

      {/* Unified Report Generator Form (Opsi 4 — Full-Width, Lazy Server Query per Tab) */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          navigateReport(selectedReport, periodFrom, periodTo)
        }}
        className="no-print rounded-[var(--radius-panel)] border border-[var(--color-rule)] bg-[var(--color-surface)] p-4 space-y-3 shadow-[var(--shadow-card)]"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          <div className="space-y-1 sm:col-span-2 lg:col-span-5">
            <label htmlFor="report_type_select" className="block text-xs font-medium text-[var(--color-muted)]">
              Jenis Laporan
            </label>
            <select
              id="report_type_select"
              value={selectedReport}
              onChange={(e) => {
                const next = e.target.value
                setSelectedReport(next)
                navigateReport(next, periodFrom, periodTo)
              }}
              className="w-full h-9 rounded-[var(--radius-ctrl)] border border-[var(--color-rule-strong)] bg-[var(--color-surface)] px-3 text-xs font-medium text-[var(--color-ink)]"
            >
              <optgroup label="Stok &amp; Inventori">
                <option value="stock">Stok per Ruangan &amp; ED Alert</option>
                <option value="movements">Kartu Stok (Audit Trail)</option>
              </optgroup>
              <optgroup label="Inbound &amp; Pengadaan">
                <option value="inbound">PO &amp; Penerimaan (Inbound)</option>
              </optgroup>
              <optgroup label="Outbound &amp; Distribusi">
                <option value="shipping">Rekapitulasi Pengiriman</option>
                <option value="rejected-requests">Permintaan Ditolak / Kurang</option>
                <option value="discrepancy">Discrepancy Pengiriman</option>
              </optgroup>
            </select>
          </div>

          <div className="space-y-1 lg:col-span-2">
            <label htmlFor="report_period_from" className="block text-xs font-medium text-[var(--color-muted)]">
              Periode Dari
            </label>
            <input
              id="report_period_from"
              type="date"
              value={periodFrom}
              onChange={(e) => setPeriodFrom(e.target.value)}
              className="w-full h-9 rounded-[var(--radius-ctrl)] border border-[var(--color-rule-strong)] bg-[var(--color-surface)] px-2.5 text-xs font-mono text-[var(--color-ink)]"
            />
          </div>

          <div className="space-y-1 lg:col-span-2">
            <label htmlFor="report_period_to" className="block text-xs font-medium text-[var(--color-muted)]">
              Periode Sampai
            </label>
            <input
              id="report_period_to"
              type="date"
              value={periodTo}
              onChange={(e) => setPeriodTo(e.target.value)}
              className="w-full h-9 rounded-[var(--radius-ctrl)] border border-[var(--color-rule-strong)] bg-[var(--color-surface)] px-2.5 text-xs font-mono text-[var(--color-ink)]"
            />
          </div>

          <div className="lg:col-span-3">
            <Button
              type="submit"
              disabled={isLoadingPeriod || !periodFrom || !periodTo}
              className="w-full h-9 text-xs"
            >
              {isLoadingPeriod ? 'Memuat Laporan...' : 'Tampilkan Laporan'}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--color-rule)] text-xs text-[var(--color-muted)]">
          <span>
            <strong className="text-[var(--color-ink)]">
              {REPORT_CATALOG[activeTab]?.label || 'Laporan'}
            </strong>{' '}
            — {REPORT_CATALOG[activeTab]?.desc || ''}
          </span>
          <span className="font-mono text-[11px]">
            Data Server: {serverFrom || '-'} s/d {serverTo || '-'}
          </span>
        </div>
      </form>

      {flagMessage && (
        <div className="no-print p-3 rounded-[var(--radius-ctrl)] border border-[var(--color-ok-border)] bg-[var(--color-ok-bg)] text-[var(--color-ok-ink)] text-sm flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> {flagMessage}
        </div>
      )}

      <Tabs value={activeTab} onValueChange={setActiveTab}>

        {/* TAB 1: STOCK BY ROOM & ED ALERT */}
        <TabsContent value="stock" className="space-y-4">
          <div className="no-print flex flex-wrap items-center justify-between gap-4 bg-slate-50 p-4 rounded-lg border">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative w-60">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  placeholder="Cari obat, batch, rak..."
                  className="pl-9 h-9 text-xs"
                  value={stockSearch}
                  onChange={(e) => {
                    setStockSearch(e.target.value)
                    setStockPage(1)
                  }}
                />
              </div>

              <select
                className="border border-slate-300 rounded-md p-1.5 text-xs bg-white h-9"
                value={zoneFilter}
                onChange={(e) => {
                  const nextZone = e.target.value
                  setZoneFilter(nextZone)
                  if (
                    nextZone !== 'ALL' &&
                    binFilter !== 'ALL' &&
                    !locations.some((l) => l.zone_code === nextZone && l.bin_code === binFilter)
                  ) {
                    setBinFilter('ALL')
                  }
                  setStockPage(1)
                }}
              >
                <option value="ALL">Semua Kategori Ruangan</option>
                {zoneOptions.map(([zCode, zName]) => (
                  <option key={zCode} value={zCode}>
                    {zCode} — {zName}
                  </option>
                ))}
              </select>

              <select
                className="border border-slate-300 rounded-md p-1.5 text-xs bg-white h-9"
                value={binFilter}
                onChange={(e) => {
                  setBinFilter(e.target.value)
                  setStockPage(1)
                }}
              >
                <option value="ALL">Semua Lokasi Rak (Bin)</option>
                {(zoneFilter === 'ALL'
                  ? locations
                  : locations.filter((loc) => loc.zone_code === zoneFilter)
                ).map((loc) => (
                  <option key={loc.id} value={loc.bin_code}>
                    {loc.bin_code} — {loc.zone_name.split('/')[0].trim()}
                  </option>
                ))}
              </select>

              <select
                className="border border-slate-300 rounded-md p-1.5 text-xs bg-white h-9"
                value={salableFilter}
                onChange={(e) => {
                  setSalableFilter(e.target.value)
                  setStockPage(1)
                }}
              >
                <option value="ALL">Semua Status</option>
                <option value="SALABLE">Hanya Salable (FEFO Eligible)</option>
                <option value="NON_SALABLE">Hanya Non-Salable (Blocked)</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleAutoFlagExpired}
                disabled={flagging}
                className="h-9 gap-1.5 text-xs text-rose-700 hover:bg-rose-50 border-rose-300"
              >
                {flagging ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5 text-rose-600" />
                )}
                Auto-Flag Expired ke Ruang 25
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={exportStockExcel}
                className="h-9 gap-1.5 text-xs"
              >
                <Download className="h-3.5 w-3.5" /> Export Excel
              </Button>
            </div>
          </div>

          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
              <CardTitle className="text-base">
                Laporan Stok per Ruangan, Rak & ED Alert ({filteredBatches.length} Baris)
              </CardTitle>
              <PageSizeSelect
                id="rep-stock-page-size"
                value={stockPageSize}
                onChange={(next) => {
                  setStockPageSize(next)
                  setStockPage(1)
                }}
              />
            </CardHeader>
            <CardContent>
              <div className="border rounded-lg overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Kode Rak (Bin)</TableHead>
                      <TableHead>Kategori Ruangan</TableHead>
                      <TableHead>Status Salable</TableHead>
                      <TableHead>Kode Item</TableHead>
                      <TableHead>Nama Obat / Produk</TableHead>
                      <TableHead>No. Batch</TableHead>
                      <TableHead className="text-center">Expired Date</TableHead>
                      <TableHead className="text-center">Status ED</TableHead>
                      <TableHead className="text-right">Fisik</TableHead>
                      <TableHead className="text-right">Direservasi</TableHead>
                      <TableHead className="text-right">Tersedia</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(() => {
                      const totalPages = Math.max(1, Math.ceil(filteredBatches.length / stockPageSize))
                      const safePage = Math.min(stockPage, totalPages)
                      const pageRows = filteredBatches.slice(
                        (safePage - 1) * stockPageSize,
                        safePage * stockPageSize
                      )
                      if (pageRows.length === 0) {
                        return (
                          <TableRow>
                            <TableCell colSpan={11} className="text-center py-6 text-slate-400">
                              Belum ada data stok
                            </TableCell>
                          </TableRow>
                        )
                      }
                      return pageRows.map((b) => {
                      const expInfo = getExpiryStatus(b.expired_date)
                      return (
                        <TableRow key={b.id}>
                          <TableCell className="font-bold font-mono text-slate-900">
                            {b.location.bin_code}
                          </TableCell>
                          <TableCell className="text-xs">{b.location.zone_name.split('/')[0]}</TableCell>
                          <TableCell>
                            {b.location.is_salable ? (
                              <Badge variant="success" className="text-[10px]">
                                SALABLE
                              </Badge>
                            ) : (
                              <Badge variant="danger" className="text-[10px]">
                                BLOCKED
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="font-mono text-xs">{b.item.item_code}</TableCell>
                          <TableCell className="text-xs font-semibold">{b.item.item_name}</TableCell>
                          <TableCell className="font-mono text-xs font-bold">{b.batch_number}</TableCell>
                          <TableCell className="text-center font-mono text-xs">
                            {format(new Date(b.expired_date), 'dd/MM/yyyy')}
                          </TableCell>
                          <TableCell className="text-center">{expInfo.badge}</TableCell>
                          <TableCell className="text-right font-mono font-medium text-xs">
                            {b.qty_physical}
                          </TableCell>
                          <TableCell className="text-right font-mono text-amber-700 text-xs">
                            {b.qty_reserved}
                          </TableCell>
                          <TableCell className="text-right font-mono font-bold text-xs text-emerald-700">
                            {b.qty_available} {b.item.uom}
                          </TableCell>
                        </TableRow>
                      )
                      })
                    })()}
                  </TableBody>
                </Table>
              </div>
              <TablePaginationFooter
                totalItems={filteredBatches.length}
                pageSize={stockPageSize}
                currentPage={stockPage}
                onPageChange={setStockPage}
                itemLabel="baris"
              />
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 2: KARTU STOK (AUDIT TRAIL) */}
        <TabsContent value="movements" className="space-y-4">
          <div className="no-print flex flex-col gap-2.5 bg-slate-50 p-3 rounded-lg border">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              <div className="relative w-full">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  placeholder="Cari referensi, obat, batch, akun..."
                  className="pl-8 h-9 text-xs bg-white w-full"
                  value={movementSearch}
                  onChange={(e) => {
                    setMovementSearch(e.target.value)
                    setMovementPage(1)
                  }}
                />
              </div>

              <SearchableSelect
                className="h-9"
                value={movementItemFilter}
                onChange={(val) => {
                  setMovementItemFilter(val)
                  setMovementPage(1)
                  navigateReport(activeTab, periodFrom, periodTo, val)
                }}
                placeholder="Semua Item / Obat"
                searchPlaceholder="Cari kode SKU atau nama obat..."
                options={[
                  { value: 'ALL', label: 'Semua Item / Obat' },
                  ...masterItems.map((it) => ({
                    value: String(it.id),
                    label: `${it.item_code} — ${it.item_name}`,
                    searchText: `${it.item_code} ${it.item_name}`,
                  })),
                ]}
              />

              <select
                className="border border-slate-300 rounded-md p-1.5 text-xs bg-white h-9 w-full truncate"
                value={movementTypeFilter}
                onChange={(e) => {
                  setMovementTypeFilter(e.target.value)
                  setMovementPage(1)
                }}
              >
                <option value="ALL">Semua Tipe Mutasi</option>
                <option value="INITIAL_IMPORT">INITIAL_IMPORT (Saldo Awal)</option>
                <option value="INITIAL_STOCK">INITIAL_STOCK (Saldo Awal Sistem)</option>
                <option value="INBOUND">INBOUND (Penerimaan GRN)</option>
                <option value="TRANSFER_OUT">TRANSFER_OUT (Keluar Rak)</option>
                <option value="TRANSFER_IN">TRANSFER_IN (Masuk Rak)</option>
                <option value="OUTBOUND_SHIPPED">OUTBOUND_SHIPPED (Pengiriman)</option>
                <option value="RETURN_IN">RETURN_IN (Retur Masuk dari Klinik)</option>
                <option value="RETURN_OUT">RETURN_OUT (Retur Keluar ke Vendor)</option>
                <option value="DISCREPANCY_QUARANTINE">DISCREPANCY_QUARANTINE (Karantina 27-B)</option>
                <option value="STOCK_ADJUSTMENT">STOCK_ADJUSTMENT (Penyesuaian)</option>
                <option value="OPNAME_PLUS">OPNAME_PLUS (Opname Positif +)</option>
                <option value="OPNAME_MINUS">OPNAME_MINUS (Opname Negatif -)</option>
                <option value="RESERVE">RESERVE (Alokasi FEFO - Non-Fisik)</option>
                <option value="RESERVE_RELEASE">RESERVE_RELEASE (Batal Reservasi DO)</option>
              </select>

              <select
                className="border border-slate-300 rounded-md p-1.5 text-xs bg-white h-9 w-full truncate"
                value={movementBinFilter}
                onChange={(e) => {
                  setMovementBinFilter(e.target.value)
                  setMovementPage(1)
                }}
              >
                <option value="ALL">Semua Lokasi Rak (Bin)</option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.bin_code}>
                    {loc.bin_code}
                  </option>
                ))}
              </select>

              <select
                className="border border-slate-300 rounded-md p-1.5 text-xs bg-white h-9 w-full truncate"
                value={movementActorFilter}
                onChange={(e) => {
                  setMovementActorFilter(e.target.value)
                  setMovementPage(1)
                }}
              >
                <option value="ALL">Semua Akun / Pelaku</option>
                {actorOptions.map((a) => (
                  <option key={a.username} value={a.username}>
                    {a.name} (@{a.username})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <div className="flex flex-wrap items-center gap-3 ml-auto">
                <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    className="rounded border-slate-300"
                    checked={showReservationLogs}
                    onChange={(e) => {
                      setShowReservationLogs(e.target.checked)
                      setMovementPage(1)
                    }}
                  />
                  <span>Tampilkan Log Reservasi (Non-Fisik)</span>
                </label>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={exportMovementsExcel}
                  className="h-10 gap-1.5 text-xs bg-white"
                >
                  <Download className="h-3.5 w-3.5" /> Export Kartu Stok Excel
                </Button>
              </div>
            </div>
          </div>

          {focusedItemSummary && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
                <div className="text-[11px] font-medium text-emerald-700">Masuk Gudang (+)</div>
                <div className="text-lg font-bold font-mono text-emerald-900">
                  +{focusedItemSummary.inboundQty.toLocaleString('id-ID')} {focusedItemSummary.item.uom}
                </div>
                <div className="text-[10px] text-emerald-700">Saldo Awal, GRN &amp; Retur Klinik</div>
              </div>
              <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3">
                <div className="text-[11px] font-medium text-rose-700">Keluar Gudang (-)</div>
                <div className="text-lg font-bold font-mono text-rose-900">
                  -{focusedItemSummary.outboundQty.toLocaleString('id-ID')} {focusedItemSummary.item.uom}
                </div>
                <div className="text-[10px] text-rose-700">Terkirim (Shipped) &amp; Retur Vendor</div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="text-[11px] font-medium text-slate-600">Saldo Fisik Saat Ini</div>
                <div className="text-lg font-bold font-mono text-slate-900">
                  {focusedItemSummary.physStock.toLocaleString('id-ID')} {focusedItemSummary.item.uom}
                </div>
                <div className="text-[10px] text-slate-500">
                  Selisih Masuk−Keluar = {(focusedItemSummary.inboundQty - focusedItemSummary.outboundQty).toLocaleString('id-ID')}
                </div>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                <div className="text-[11px] font-medium text-amber-800">Tersedia vs Reservasi</div>
                <div className="text-lg font-bold font-mono text-amber-950">
                  {focusedItemSummary.availStock.toLocaleString('id-ID')} / {focusedItemSummary.reservedStock.toLocaleString('id-ID')}
                </div>
                <div className="text-[10px] text-amber-800">
                  Tersedia {focusedItemSummary.availStock} · Reservasi DO {focusedItemSummary.reservedStock}
                </div>
              </div>
            </div>
          )}

          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-2">
              <div className="min-w-0 flex-1">
                <CardTitle className="text-base">
                  Kartu Stok / Audit Trail Mutasi Fisik ({filteredMovements.length} Transaksi)
                </CardTitle>
                <CardDescription>
                  Catatan kronologis perubahan stok farmasi. Saldo Batch/Rak menunjukkan sisa fisik di rak &amp; batch tersebut; Saldo Total Item menunjukkan total stok fisik item di seluruh gudang.
                </CardDescription>
              </div>
              <div className="shrink-0">
                <PageSizeSelect
                  id="movements-page-size"
                  value={movementPageSize}
                  onChange={(next) => {
                    setMovementPageSize(next)
                    setMovementPage(1)
                  }}
                />
              </div>
            </CardHeader>
            <CardContent>
              <div className="border rounded-lg overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Waktu Transaksi</TableHead>
                      <TableHead>Akun / Pelaku</TableHead>
                      <TableHead>Tipe &amp; Aktivitas</TableHead>
                      <TableHead>Nomor Referensi</TableHead>
                      <TableHead>Lokasi Rak</TableHead>
                      <TableHead>Nama Item</TableHead>
                      <TableHead>No. Batch</TableHead>
                      <TableHead className="text-right">Perubahan Fisik</TableHead>
                      <TableHead className="text-right">Saldo Batch/Rak</TableHead>
                      <TableHead className="text-right">Saldo Total Item</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(() => {
                      const totalPages = Math.max(1, Math.ceil(filteredMovements.length / movementPageSize))
                      const safePage = Math.min(movementPage, totalPages)
                      const paginatedMovements = filteredMovements.slice(
                        (safePage - 1) * movementPageSize,
                        safePage * movementPageSize
                      )
                      if (paginatedMovements.length === 0) {
                        return (
                          <TableRow>
                            <TableCell colSpan={10} className="text-center py-6 text-slate-400">
                              Belum ada transaksi mutasi stok pada filter ini
                            </TableCell>
                          </TableRow>
                        )
                      }
                      return paginatedMovements.map((m) => {
                      const isRes = isReservationType(m.movement_type)
                      return (
                      <TableRow key={m.id} className={isRes ? 'bg-amber-50/40' : undefined}>
                        <TableCell className="text-xs text-slate-500 whitespace-nowrap">
                          {format(new Date(m.createdAt), 'dd/MM/yyyy HH:mm:ss')}
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="font-semibold text-slate-900">
                            {m.actor_name || m.actor_username || 'Sistem'}
                          </div>
                          <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                            <span className="font-mono text-[10px] text-slate-500">
                              @{m.actor_username || 'system'}
                            </span>
                            <Badge variant="outline" className="text-[9px] px-1 py-0">
                              {m.actor_role ? getUserRoleLabel(m.actor_role, roles) : 'Sistem'}
                            </Badge>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {m.movement_type}
                          </Badge>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            {getMovementActionLabel(m.movement_type)}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs font-bold text-slate-900">
                          {m.reference_no}
                        </TableCell>
                        <TableCell className="font-mono font-bold text-xs">{m.bin_code}</TableCell>
                        <TableCell className="text-xs font-medium">{m.item.item_name}</TableCell>
                        <TableCell className="font-mono text-xs">{m.batch_number}</TableCell>
                        <TableCell
                          className={`text-right font-mono font-bold text-xs ${
                            isRes
                              ? 'text-amber-700'
                              : m.qty_change > 0
                                ? 'text-emerald-600'
                                : 'text-rose-600'
                          }`}
                        >
                          {isRes ? (
                            <span className="inline-flex items-center rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              {m.movement_type === 'RESERVE'
                                ? `Reservasi ${Math.abs(m.qty_change)}`
                                : `Batal Res. ${Math.abs(m.qty_change)}`}
                            </span>
                          ) : m.qty_change > 0 ? (
                            `+${m.qty_change}`
                          ) : (
                            m.qty_change
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs text-slate-600">
                          {m.balance_after}
                        </TableCell>
                        <TableCell className="text-right font-mono font-bold text-xs text-slate-900">
                          {m.item_balance_after}
                        </TableCell>
                      </TableRow>
                      )
                      })
                    })()}
                  </TableBody>
                </Table>
              </div>
              <TablePaginationFooter
                totalItems={filteredMovements.length}
                pageSize={movementPageSize}
                currentPage={movementPage}
                onPageChange={setMovementPage}
                itemLabel="transaksi"
              />
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 3: PO & INBOUND SUMMARY */}
        <TabsContent value="inbound" className="space-y-4">
          {(() => {
            const poVendors = Array.from(
              new Set(pos.map((p) => p.vendor_name.trim()).filter(Boolean))
            ).sort((a, b) => a.localeCompare(b))
            const poStatuses = Array.from(
              new Set(pos.map((p) => p.status.trim()).filter(Boolean))
            ).sort((a, b) => a.localeCompare(b))
            const filteredPOs = pos.filter((p) => {
              if (poVendorFilter !== 'ALL' && p.vendor_name.trim() !== poVendorFilter) {
                return false
              }
              if (poStatusFilter !== 'ALL' && p.status !== poStatusFilter) {
                return false
              }
              if (!poSearch.trim()) return true
              const q = poSearch.toLowerCase()
              return (
                p.po_number.toLowerCase().includes(q) ||
                p.vendor_name.toLowerCase().includes(q) ||
                p.goodsReceipts.some((g) => g.grn_number.toLowerCase().includes(q))
              )
            })
            const totalPoOrdered = filteredPOs.reduce(
              (sum, p) => sum + p.items.reduce((acc, i) => acc + i.qty_ordered, 0),
              0
            )
            const totalPoReceived = filteredPOs.reduce(
              (sum, p) => sum + p.items.reduce((acc, i) => acc + i.qty_received, 0),
              0
            )
            const avgPoPct =
              totalPoOrdered > 0 ? Math.round((totalPoReceived / totalPoOrdered) * 100) : 0

            const exportPoExcel = () => {
              const rows = filteredPOs.map((p) => {
                const totalOrdered = p.items.reduce((acc, i) => acc + i.qty_ordered, 0)
                const totalReceived = p.items.reduce((acc, i) => acc + i.qty_received, 0)
                const pct = totalOrdered > 0 ? Math.round((totalReceived / totalOrdered) * 100) : 0
                return {
                  'Nomor PO': p.po_number,
                  'Nama Vendor': p.vendor_name,
                  'Tanggal PO': format(new Date(p.order_date), 'dd/MM/yyyy'),
                  'Status PO': p.status,
                  'Total Dipesan': totalOrdered,
                  'Total Diterima': totalReceived,
                  'Pemenuhan (%)': pct,
                  'No. GRN Dibuat': p.goodsReceipts.map((g) => g.grn_number).join(', ') || '-',
                }
              })
              const ws = XLSX.utils.json_to_sheet(rows)
              const wb = XLSX.utils.book_new()
              XLSX.utils.book_append_sheet(wb, ws, 'Laporan_PO_Inbound')
              XLSX.writeFile(wb, `Laporan_PO_Inbound_${format(new Date(), 'yyyy-MM-dd')}.xlsx`)
            }

            return (
              <>
                <div className="no-print flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-3 rounded-lg border">
                  <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                    <div className="relative w-36">
                      <Search className="absolute left-2.5 top-3 h-4 w-4 text-slate-400" />
                      <Input
                        placeholder="Cari PO / Vendor..."
                        className="pl-8 bg-white h-10 text-xs"
                        value={poSearch}
                        onChange={(e) => {
                          setPoSearch(e.target.value)
                          setPoPage(1)
                        }}
                      />
                    </div>
                    <select
                      aria-label="Filter Vendor Laporan PO"
                      className="border border-slate-300 rounded-md px-2.5 py-2 text-xs bg-white h-10 max-w-[125px] truncate"
                      value={poVendorFilter}
                      onChange={(e) => {
                        setPoVendorFilter(e.target.value)
                        setPoPage(1)
                      }}
                    >
                      <option value="ALL">Semua Vendor</option>
                      {poVendors.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Filter Status Laporan PO"
                      className="border border-slate-300 rounded-md px-2.5 py-2 text-xs bg-white h-10 shrink-0"
                      value={poStatusFilter}
                      onChange={(e) => {
                        setPoStatusFilter(e.target.value)
                        setPoPage(1)
                      }}
                    >
                      <option value="ALL">Semua Status</option>
                      {poStatuses.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={exportPoExcel}
                    disabled={filteredPOs.length === 0}
                    className="gap-1.5 text-xs bg-white h-10 shrink-0 ml-auto"
                  >
                    <Download className="h-4 w-4" /> Export Excel (.xlsx)
                  </Button>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <Card>
                    <CardContent className="p-3">
                      <div className="text-slate-500">Total PO</div>
                      <div className="text-lg font-bold font-mono">{filteredPOs.length}</div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3">
                      <div className="text-slate-500">Total Qty Dipesan</div>
                      <div className="text-lg font-bold font-mono">{totalPoOrdered.toLocaleString('id-ID')}</div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3">
                      <div className="text-slate-500">Total Qty Diterima</div>
                      <div className="text-lg font-bold font-mono text-emerald-700">
                        {totalPoReceived.toLocaleString('id-ID')}
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3">
                      <div className="text-slate-500">Rata-rata Pemenuhan</div>
                      <div className={`text-lg font-bold font-mono ${avgPoPct === 100 ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {avgPoPct}%
                      </div>
                    </CardContent>
                  </Card>
                </div>

                <Card>
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
                    <CardTitle className="text-base">
                      Rekapitulasi Purchase Order & Pemenuhan GRN ({filteredPOs.length})
                    </CardTitle>
                    <PageSizeSelect
                      id="rep-po-page-size"
                      value={poPageSize}
                      onChange={(next) => {
                        setPoPageSize(next)
                        setPoPage(1)
                      }}
                    />
                  </CardHeader>
                  <CardContent>
                    <div className="border rounded-lg overflow-hidden">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Nomor PO</TableHead>
                            <TableHead>Nama Vendor</TableHead>
                            <TableHead>Tanggal PO</TableHead>
                            <TableHead>ETA / OTIF</TableHead>
                            <TableHead className="text-center">Status PO</TableHead>
                            <TableHead className="text-center">Total Dipesan</TableHead>
                            <TableHead className="text-center">Total Diterima</TableHead>
                            <TableHead className="text-center">Pemenuhan (%)</TableHead>
                            <TableHead>No. GRN Dibuat</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {filteredPOs.length === 0 ? (
                            <TableRow>
                              <TableCell colSpan={9} className="text-center py-6 text-slate-400">
                                Tidak ada Purchase Order pada periode ini
                              </TableCell>
                            </TableRow>
                          ) : (
                            (() => {
                              const totalPages = Math.max(1, Math.ceil(filteredPOs.length / poPageSize))
                              const safePage = Math.min(poPage, totalPages)
                              return filteredPOs.slice((safePage - 1) * poPageSize, safePage * poPageSize)
                            })().map((p) => {
                              const totalOrdered = p.items.reduce((acc, i) => acc + i.qty_ordered, 0)
                              const totalReceived = p.items.reduce((acc, i) => acc + i.qty_received, 0)
                              const pct = totalOrdered > 0 ? Math.round((totalReceived / totalOrdered) * 100) : 0

                              return (
                                <TableRow key={p.id}>
                                  <TableCell className="font-bold text-blue-600 font-mono text-xs">
                                    {p.po_number}
                                  </TableCell>
                                  <TableCell className="text-xs font-semibold">{p.vendor_name}</TableCell>
                                  <TableCell className="text-xs text-slate-500">
                                    {format(new Date(p.order_date), 'dd/MM/yyyy')}
                                  </TableCell>
                                  <TableCell className="text-xs">
                                    {p.expected_date ? (
                                      (() => {
                                        const eta = new Date(p.expected_date)
                                        const lastGrn = p.goodsReceipts[p.goodsReceipts.length - 1]
                                        const isDone = p.status === 'COMPLETED' || p.status === 'CLOSED'
                                        const isLate = lastGrn?.received_date
                                          ? new Date(lastGrn.received_date) > eta
                                          : !isDone && new Date() > eta
                                        return (
                                          <div>
                                            <div className="text-slate-600">{format(eta, 'dd/MM/yyyy')}</div>
                                            <div className={`text-[10px] font-semibold ${isLate ? 'text-rose-600' : 'text-emerald-700'}`}>
                                              {isLate ? 'Terlambat' : isDone ? 'On-Time' : 'On-Schedule'}
                                            </div>
                                          </div>
                                        )
                                      })()
                                    ) : (
                                      <span className="text-slate-400">-</span>
                                    )}
                                  </TableCell>
                                  <TableCell className="text-center">
                                    <Badge
                                      variant={
                                        p.status === 'COMPLETED'
                                          ? 'success'
                                          : p.status === 'PARTIAL'
                                          ? 'warning'
                                          : 'default'
                                      }
                                    >
                                      {p.status}
                                    </Badge>
                                  </TableCell>
                                  <TableCell className="text-center font-mono text-xs">{totalOrdered}</TableCell>
                                  <TableCell className="text-center font-mono text-xs font-bold text-emerald-600">
                                    {totalReceived}
                                  </TableCell>
                                  <TableCell className="text-center font-mono text-xs">
                                    <span className={pct === 100 ? 'text-emerald-700 font-bold' : 'text-amber-700'}>
                                      {pct}%
                                    </span>
                                  </TableCell>
                                  <TableCell className="text-xs font-mono">
                                    {p.goodsReceipts.map((g) => g.grn_number).join(', ') || '-'}
                                  </TableCell>
                                </TableRow>
                              )
                            })
                          )}
                        </TableBody>
                      </Table>
                    </div>
                    <TablePaginationFooter
                      totalItems={filteredPOs.length}
                      pageSize={poPageSize}
                      currentPage={poPage}
                      onPageChange={setPoPage}
                      itemLabel="PO"
                    />
                  </CardContent>
                </Card>
              </>
            )
          })()}
        </TabsContent>

        {/* TAB 4: EXPEDITION & SHIPPING RECAP */}
        <TabsContent value="shipping" className="space-y-4">
          {(() => {
            const shipCouriers = Array.from(
              new Set(shipments.map((s) => s.courier_name.trim()).filter(Boolean))
            ).sort((a, b) => a.localeCompare(b))
            const filteredShipments = shipments.filter((s) => {
              if (shipCourierFilter !== 'ALL' && s.courier_name.trim() !== shipCourierFilter) {
                return false
              }
              const shpStatus = s.status || 'SHIPPED'
              if (shipStatusFilter !== 'ALL' && shpStatus !== shipStatusFilter) {
                return false
              }
              if (!shipSearch.trim()) return true
              const q = shipSearch.toLowerCase()
              return (
                s.shipment_number.toLowerCase().includes(q) ||
                getReportDoLabel(s).toLowerCase().includes(q) ||
                s.outbound.customer_name.toLowerCase().includes(q) ||
                s.outbound.destination.toLowerCase().includes(q) ||
                s.courier_name.toLowerCase().includes(q) ||
                s.tracking_number.toLowerCase().includes(q) ||
                (s.received_by || '').toLowerCase().includes(q)
              )
            })
            const totalShipColli = filteredShipments.reduce((sum, s) => sum + s.total_colli, 0)
            const totalShipWeight = filteredShipments.reduce(
              (sum, s) => sum + Number(s.total_weight_kg || 0),
              0
            )
            const uniqueShipDOs = new Set(filteredShipments.flatMap((s) => getReportDoNumbers(s))).size

            const exportShippingExcel = () => {
              const rows = filteredShipments.map((s) => ({
                'Nomor Pengiriman': s.shipment_number,
                'No. DO': getReportDoLabel(s),
                Customer: s.outbound.customer_name,
                'Alamat Customer': s.outbound.destination,
                Ekspedisi: s.courier_name,
                'No. Resi (AWB)': s.tracking_number,
                'Total Koli': s.total_colli,
                'Berat (kg)': Number(s.total_weight_kg || 0),
                'Tanggal Kirim': format(new Date(s.shipped_at), 'dd/MM/yyyy HH:mm'),
                'Status Pengiriman': s.status || 'SHIPPED',
                'Penerima (POD)': s.received_by || '-',
                'Tanggal Terima': s.delivered_at ? format(new Date(s.delivered_at), 'dd/MM/yyyy HH:mm') : '-',
              }))
              const ws = XLSX.utils.json_to_sheet(rows)
              const wb = XLSX.utils.book_new()
              XLSX.utils.book_append_sheet(wb, ws, 'Rekap_Pengiriman')
              XLSX.writeFile(wb, `Laporan_Pengiriman_${format(new Date(), 'yyyy-MM-dd')}.xlsx`)
            }

            return (
              <>
                <div className="no-print flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-3 rounded-lg border">
                  <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                    <div className="relative w-56">
                      <Search className="absolute left-2.5 top-3 h-4 w-4 text-slate-400" />
                      <Input
                        placeholder="Cari No. Kirim, DO, Customer, Resi..."
                        className="pl-8 bg-white h-10 text-xs"
                        value={shipSearch}
                        onChange={(e) => {
                          setShipSearch(e.target.value)
                          setShipPage(1)
                        }}
                      />
                    </div>
                    <select
                      aria-label="Filter Ekspedisi Laporan Pengiriman"
                      className="border border-slate-300 rounded-md px-2.5 py-2 text-xs bg-white h-10 max-w-[165px] truncate"
                      value={shipCourierFilter}
                      onChange={(e) => {
                        setShipCourierFilter(e.target.value)
                        setShipPage(1)
                      }}
                    >
                      <option value="ALL">Semua Ekspedisi</option>
                      {shipCouriers.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Filter Status Laporan Pengiriman"
                      className="border border-slate-300 rounded-md px-2.5 py-2 text-xs bg-white h-10"
                      value={shipStatusFilter}
                      onChange={(e) => {
                        setShipStatusFilter(e.target.value)
                        setShipPage(1)
                      }}
                    >
                      <option value="ALL">Semua Status Pengiriman</option>
                      <option value="SHIPPED">SHIPPED (Dalam Perjalanan)</option>
                      <option value="DELIVERED">DELIVERED (Diterima)</option>
                      <option value="DELIVERED_WITH_ISSUE">DELIVERED (Discrepancy)</option>
                    </select>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={exportShippingExcel}
                    disabled={filteredShipments.length === 0}
                    className="gap-1.5 text-xs bg-white h-10 shrink-0 ml-auto"
                  >
                    <Download className="h-4 w-4" /> Export Excel (.xlsx)
                  </Button>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <Card>
                    <CardContent className="p-3">
                      <div className="text-slate-500">Total Pengiriman</div>
                      <div className="text-lg font-bold font-mono">{filteredShipments.length}</div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3">
                      <div className="text-slate-500">Total DO Terkirim</div>
                      <div className="text-lg font-bold font-mono text-blue-700">
                        {uniqueShipDOs.toLocaleString('id-ID')}
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3">
                      <div className="text-slate-500">Total Koli</div>
                      <div className="text-lg font-bold font-mono text-emerald-700">
                        {totalShipColli.toLocaleString('id-ID')}
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3">
                      <div className="text-slate-500">Total Berat (kg)</div>
                      <div className="text-lg font-bold font-mono">
                        {totalShipWeight.toLocaleString('id-ID', { maximumFractionDigits: 2 })}
                      </div>
                    </CardContent>
                  </Card>
                </div>

                <Card>
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
                    <CardTitle className="text-base">
                      Rekapitulasi Pengiriman & Ekspedisi Farmasi ({filteredShipments.length})
                    </CardTitle>
                    <PageSizeSelect
                      id="rep-ship-page-size"
                      value={shipPageSize}
                      onChange={(next) => {
                        setShipPageSize(next)
                        setShipPage(1)
                      }}
                    />
                  </CardHeader>
                  <CardContent>
                    <div className="border rounded-lg overflow-hidden">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Nomor Pengiriman</TableHead>
                            <TableHead>No. DO</TableHead>
                            <TableHead>Customer</TableHead>
                            <TableHead>Alamat Customer</TableHead>
                            <TableHead>Ekspedisi</TableHead>
                            <TableHead>No. Resi (AWB)</TableHead>
                            <TableHead className="text-center">Total Koli</TableHead>
                            <TableHead className="text-center">Berat (kg)</TableHead>
                            <TableHead>Tanggal Kirim</TableHead>
                            <TableHead>Status Pengiriman</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {filteredShipments.length === 0 ? (
                            <TableRow>
                              <TableCell colSpan={10} className="text-center py-6 text-slate-400">
                                Belum ada pengiriman pada periode ini
                              </TableCell>
                            </TableRow>
                          ) : (
                            (() => {
                              const totalPages = Math.max(1, Math.ceil(filteredShipments.length / shipPageSize))
                              const safePage = Math.min(shipPage, totalPages)
                              return filteredShipments.slice((safePage - 1) * shipPageSize, safePage * shipPageSize)
                            })().map((s) => {
                              const shpStatus = s.status || 'SHIPPED'
                              return (
                                <TableRow key={s.id}>
                                  <TableCell className="font-mono text-xs font-bold">{s.shipment_number}</TableCell>
                                  <TableCell className="font-mono text-xs text-blue-600">
                                    {getReportDoLabel(s)}
                                  </TableCell>
                                  <TableCell className="text-xs font-semibold">
                                    {s.outbound.customer_name}
                                  </TableCell>
                                  <TableCell className="text-xs">{s.outbound.destination}</TableCell>
                                  <TableCell className="text-xs">{s.courier_name}</TableCell>
                                  <TableCell className="font-mono text-xs font-bold text-slate-900">
                                    {s.tracking_number}
                                  </TableCell>
                                  <TableCell className="text-center font-mono text-xs font-bold">
                                    {s.total_colli}
                                  </TableCell>
                                  <TableCell className="text-center font-mono text-xs">
                                    {String(s.total_weight_kg)}
                                  </TableCell>
                                  <TableCell className="text-xs text-slate-500 whitespace-nowrap">
                                    {format(new Date(s.shipped_at), 'dd/MM/yyyy HH:mm')}
                                  </TableCell>
                                  <TableCell className="text-xs whitespace-nowrap">
                                    {shpStatus === 'DELIVERED' ? (
                                      <Badge variant="success" className="text-[10px]">
                                        DELIVERED
                                      </Badge>
                                    ) : shpStatus === 'DELIVERED_WITH_ISSUE' ? (
                                      <Badge variant="warning" className="text-[10px]">
                                        DELIVERED (DISCREPANCY)
                                      </Badge>
                                    ) : (
                                      <Badge variant="outline" className="text-[10px]">
                                        SHIPPED
                                      </Badge>
                                    )}
                                    {s.received_by && (
                                      <div className="text-[10px] text-[var(--color-muted)] mt-0.5">
                                        POD: {s.received_by}
                                      </div>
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
                      totalItems={filteredShipments.length}
                      pageSize={shipPageSize}
                      currentPage={shipPage}
                      onPageChange={setShipPage}
                      itemLabel="pengiriman"
                    />
                  </CardContent>
                </Card>
              </>
            )
          })()}
        </TabsContent>

        {/* TAB 5: REJECTED / UNFULFILLED ITEM REQUESTS */}
        <TabsContent value="rejected-requests" className="space-y-4">
          {(() => {
            const rejCustomers = Array.from(
              new Set(rejectedRequests.map((r) => r.requester_name.trim()).filter(Boolean))
            ).sort((a, b) => a.localeCompare(b))
            const filteredRej = rejectedRequests.filter((r) => {
              const cat = r.rejection_category || 'SHORTFALL'
              if (rejCategoryFilter !== 'ALL' && cat !== rejCategoryFilter) {
                return false
              }
              if (rejCustomerFilter !== 'ALL' && r.requester_name.trim() !== rejCustomerFilter) {
                return false
              }
              if (!rejSearch.trim()) return true
              const q = rejSearch.toLowerCase()
              return (
                r.request_number.toLowerCase().includes(q) ||
                (r.do_number || '').toLowerCase().includes(q) ||
                r.requester_name.toLowerCase().includes(q) ||
                r.item_code.toLowerCase().includes(q) ||
                r.item_name.toLowerCase().includes(q) ||
                (r.rejection_reason || '').toLowerCase().includes(q)
              )
            })
            const shortfallRows = filteredRej.filter((r) => (r.rejection_category || 'SHORTFALL') === 'SHORTFALL')
            const adminRejRows = filteredRej.filter((r) => r.rejection_category === 'REJECTED_ADMIN')
            const shortfallQty = shortfallRows.reduce((s, r) => s + r.qty_rejected, 0)
            const shortfallAlloc = shortfallRows.reduce((s, r) => s + r.qty_allocated, 0)
            const adminRejUniqueReqCount = new Set(adminRejRows.map((r) => r.request_number)).size
            const adminRejQty = adminRejRows.reduce((s, r) => s + r.qty_rejected, 0)

            const exportRejectedExcel = () => {
              const rows = filteredRej.map((r) => ({
                'No. Permintaan': r.request_number,
                'Tanggal': format(new Date(r.request_date), 'dd/MM/yyyy HH:mm'),
                'Customer': r.requester_name,
                'Kategori':
                  r.rejection_category === 'REJECTED_ADMIN'
                    ? 'Ditolak Admin / Izin'
                    : 'Kekurangan Stok (Shortfall)',
                'Alasan': r.rejection_reason || '-',
                'Ref. No. DO': r.do_number || '-',
                'Kode Item': r.item_code,
                'Nama Barang': r.item_name,
                'Qty Diminta': r.qty_requested,
                'Qty Dipenuhi': r.qty_allocated,
                'Qty Ditolak': r.qty_rejected,
                'UOM': r.uom,
              }))
              exportSheetWithHeaders(
                rows,
                [
                  'No. Permintaan',
                  'Tanggal',
                  'Customer',
                  'Kategori',
                  'Alasan',
                  'Ref. No. DO',
                  'Kode Item',
                  'Nama Barang',
                  'Qty Diminta',
                  'Qty Dipenuhi',
                  'Qty Ditolak',
                  'UOM',
                ],
                'Permintaan_Ditolak',
                'Laporan_Item_Ditolak'
              )
            }

            return (
              <>
                <div className="no-print flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-3 rounded-lg border">
                  <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                    <div className="relative w-48">
                      <Search className="absolute left-2.5 top-3 h-4 w-4 text-slate-400" />
                      <Input
                        placeholder="Cari No. Request, Item, Alasan..."
                        className="pl-8 bg-white h-10 text-xs"
                        value={rejSearch}
                        onChange={(e) => {
                          setRejSearch(e.target.value)
                          setRejPage(1)
                        }}
                      />
                    </div>
                    <select
                      aria-label="Filter Kategori Laporan Item Ditolak"
                      className="border border-slate-300 rounded-md px-2.5 py-2 text-xs bg-white h-10 max-w-[195px] truncate"
                      value={rejCategoryFilter}
                      onChange={(e) => {
                        setRejCategoryFilter(e.target.value as 'ALL' | 'SHORTFALL' | 'REJECTED_ADMIN')
                        setRejPage(1)
                      }}
                    >
                      <option value="ALL">Semua Kategori</option>
                      <option value="SHORTFALL">Kekurangan Stok (Shortfall)</option>
                      <option value="REJECTED_ADMIN">Ditolak Admin / Izin</option>
                    </select>
                    <select
                      aria-label="Filter Customer Laporan Item Ditolak"
                      className="border border-slate-300 rounded-md px-2.5 py-2 text-xs bg-white h-10 max-w-[155px] truncate"
                      value={rejCustomerFilter}
                      onChange={(e) => {
                        setRejCustomerFilter(e.target.value)
                        setRejPage(1)
                      }}
                    >
                      <option value="ALL">Semua Customer</option>
                      {rejCustomers.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={exportRejectedExcel}
                    disabled={filteredRej.length === 0}
                    className="gap-1.5 text-xs bg-white h-10 shrink-0 ml-auto"
                  >
                    <Download className="h-4 w-4" /> Export Excel (.xlsx)
                  </Button>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <Card>
                    <CardContent className="p-3">
                      <div className="text-slate-500">Kekurangan Stok (Shortfall)</div>
                      <div className="text-lg font-bold font-mono text-amber-700">
                        {shortfallQty.toLocaleString('id-ID')} unit
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {shortfallRows.length} baris · memengaruhi Fill Rate
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3">
                      <div className="text-slate-500">Dipenuhi (Pada Baris Shortfall)</div>
                      <div className="text-lg font-bold font-mono text-emerald-700">
                        {shortfallAlloc.toLocaleString('id-ID')} unit
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">Alokasi FEFO parsial</div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3">
                      <div className="text-slate-500">Ditolak Admin / Izin (REJECTED)</div>
                      <div className="text-lg font-bold font-mono text-rose-700">
                        {adminRejUniqueReqCount} Request
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {adminRejRows.length} baris ({adminRejQty.toLocaleString('id-ID')} unit) · non-stok
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="p-3">
                      <div className="text-slate-500">Total Baris Tercatat</div>
                      <div className="text-lg font-bold font-mono">{filteredRej.length}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">Gabungan Shortfall &amp; Ditolak</div>
                    </CardContent>
                  </Card>
                </div>

                <Card>
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
                    <CardTitle className="text-base">
                      Laporan Item Permintaan Tidak Terpenuhi / Ditolak ({filteredRej.length})
                    </CardTitle>
                    <PageSizeSelect
                      id="rep-rej-page-size"
                      value={rejPageSize}
                      onChange={(next) => {
                        setRejPageSize(next)
                        setRejPage(1)
                      }}
                    />
                  </CardHeader>
                  <CardContent>
                    <div className="border rounded-lg overflow-hidden">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>No. Permintaan</TableHead>
                            <TableHead>Tanggal</TableHead>
                            <TableHead>Customer</TableHead>
                            <TableHead>Kategori &amp; Alasan</TableHead>
                            <TableHead>Ref. DO</TableHead>
                            <TableHead>Kode Item</TableHead>
                            <TableHead>Nama Barang</TableHead>
                            <TableHead className="text-right">Diminta</TableHead>
                            <TableHead className="text-right">Dipenuhi</TableHead>
                            <TableHead className="text-right">Ditolak</TableHead>
                            <TableHead className="text-center">UOM</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {filteredRej.length === 0 ? (
                            <TableRow>
                              <TableCell colSpan={11} className="text-center py-6 text-slate-400">
                                Tidak ada item permintaan yang ditolak / kurang pada periode ini
                              </TableCell>
                            </TableRow>
                          ) : (
                            (() => {
                              const totalPages = Math.max(1, Math.ceil(filteredRej.length / rejPageSize))
                              const safePage = Math.min(rejPage, totalPages)
                              return filteredRej.slice((safePage - 1) * rejPageSize, safePage * rejPageSize)
                            })().map((r) => (
                              <TableRow key={r.id}>
                                <TableCell className="font-mono text-xs font-bold text-blue-700">
                                  {r.request_number}
                                </TableCell>
                                <TableCell className="text-xs text-slate-500">
                                  {format(new Date(r.request_date), 'dd/MM/yyyy HH:mm')}
                                </TableCell>
                                <TableCell className="text-xs font-medium">{r.requester_name}</TableCell>
                                <TableCell className="text-xs max-w-[200px]">
                                  {r.rejection_category === 'REJECTED_ADMIN' ? (
                                    <Badge variant="destructive" className="text-[10px] whitespace-nowrap">
                                      Ditolak Admin / Izin
                                    </Badge>
                                  ) : (
                                    <Badge variant="warning" className="text-[10px] whitespace-nowrap">
                                      Stok Kurang
                                    </Badge>
                                  )}
                                  {r.rejection_reason && (
                                    <div className="text-[11px] text-slate-500 mt-0.5 truncate" title={r.rejection_reason}>
                                      {r.rejection_reason}
                                    </div>
                                  )}
                                </TableCell>
                                <TableCell className="font-mono text-xs">{r.do_number || '-'}</TableCell>
                                <TableCell className="font-mono text-xs">{r.item_code}</TableCell>
                                <TableCell className="text-xs">{r.item_name}</TableCell>
                                <TableCell className="text-right font-mono text-xs">{r.qty_requested}</TableCell>
                                <TableCell className="text-right font-mono text-xs text-emerald-700">
                                  {r.qty_allocated}
                                </TableCell>
                                <TableCell className="text-right font-mono text-xs font-bold text-rose-700">
                                  {r.qty_rejected}
                                </TableCell>
                                <TableCell className="text-center text-xs">{r.uom}</TableCell>
                              </TableRow>
                            ))
                          )}
                        </TableBody>
                      </Table>
                    </div>
                    <TablePaginationFooter
                      totalItems={filteredRej.length}
                      pageSize={rejPageSize}
                      currentPage={rejPage}
                      onPageChange={setRejPage}
                      itemLabel="item"
                    />
                  </CardContent>
                </Card>
              </>
            )
          })()}
        </TabsContent>

        {/* TAB 6: DISCREPANCY PENGIRIMAN */}
        <TabsContent value="discrepancy" className="space-y-4">
          {(() => {
            const q = discSearch.trim().toLowerCase()
            const filteredDisc = discrepancies.filter((d) => {
              if (discTypeFilter !== 'ALL' && d.discrepancy_type !== discTypeFilter) return false
              if (discStatusFilter !== 'ALL' && d.status !== discStatusFilter) return false
              if (q) {
                const hay = `${d.discrepancy_number} ${d.shipment_number} ${d.do_number} ${d.customer_name} ${d.item_code} ${d.item_name} ${d.batch_number}`.toLowerCase()
                if (!hay.includes(q)) return false
              }
              return true
            })

            const totalShortageQty = filteredDisc
              .filter((d) => d.discrepancy_type === 'SHORTAGE')
              .reduce((s, d) => s + d.qty_discrepancy, 0)
            const totalOverageQty = filteredDisc
              .filter((d) => d.discrepancy_type === 'OVERAGE')
              .reduce((s, d) => s + d.qty_discrepancy, 0)
            const totalDamagedQty = filteredDisc
              .filter((d) => d.discrepancy_type === 'DAMAGED')
              .reduce((s, d) => s + d.qty_discrepancy, 0)

            const exportDiscrepancyExcel = () => {
              const rows = filteredDisc.map((d) => ({
                'No. Tiket': d.discrepancy_number,
                Tanggal: format(new Date(d.created_at), 'dd/MM/yyyy HH:mm'),
                'No. Shipment': d.shipment_number,
                'No. DO': d.do_number,
                Customer: d.customer_name,
                Ekspedisi: d.courier_name,
                'Kode Item': d.item_code,
                'Nama Item': d.item_name,
                Batch: d.batch_number,
                Jenis: d.discrepancy_type,
                'Qty Kirim': d.qty_shipped,
                'Qty Terima': d.qty_received,
                'Qty Selisih': d.qty_discrepancy,
                UOM: d.uom,
                'Status Approval': d.status,
                Resolusi: d.resolution_type || '-',
                'Dokumen Tindak Lanjut': d.linked_doc_number || '-',
                'Approve KG': d.kg_approved_by || '-',
                'Approve APJ': d.apj_approved_by || '-',
                Catatan: d.notes,
              }))
              const ws = XLSX.utils.json_to_sheet(rows)
              const wb = XLSX.utils.book_new()
              XLSX.utils.book_append_sheet(wb, ws, 'Discrepancy_Pengiriman')
              XLSX.writeFile(wb, `Laporan_Discrepancy_Pengiriman_${format(new Date(), 'yyyy-MM-dd')}.xlsx`)
            }

            return (
              <>
                <div className="no-print flex flex-wrap items-center justify-between gap-3 bg-[var(--color-paper-2)] p-4 rounded-[var(--radius-panel)] border border-[var(--color-rule)]">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="relative w-60">
                      <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-[var(--color-muted)]" />
                      <Input
                        placeholder="Cari tiket, shipment, customer, item..."
                        className="pl-9 h-9 text-xs"
                        value={discSearch}
                        onChange={(e) => setDiscSearch(e.target.value)}
                      />
                    </div>
                    <select
                      className="border border-[var(--color-rule-strong)] rounded-[var(--radius-ctrl)] p-1.5 text-xs bg-[var(--color-surface)] text-[var(--color-ink)] h-9"
                      value={discTypeFilter}
                      onChange={(e) => setDiscTypeFilter(e.target.value)}
                    >
                      <option value="ALL">Semua Jenis</option>
                      <option value="SHORTAGE">Kurang Kirim (SHORTAGE)</option>
                      <option value="OVERAGE">Lebih Kirim (OVERAGE)</option>
                      <option value="DAMAGED">Pecah / Rusak (DAMAGED)</option>
                    </select>
                    <select
                      className="border border-[var(--color-rule-strong)] rounded-[var(--radius-ctrl)] p-1.5 text-xs bg-[var(--color-surface)] text-[var(--color-ink)] h-9"
                      value={discStatusFilter}
                      onChange={(e) => setDiscStatusFilter(e.target.value)}
                    >
                      <option value="ALL">Semua Status Approval</option>
                      <option value="OPEN">OPEN (Menunggu KG)</option>
                      <option value="PENDING_APJ">PENDING_APJ (Menunggu APJ)</option>
                      <option value="RESOLVED">RESOLVED (Closed)</option>
                    </select>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={exportDiscrepancyExcel}
                    className="gap-1.5 h-9 text-xs"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Excel
                  </Button>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-xs font-medium text-[var(--color-muted)]">Total Kasus Discrepancy</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="text-2xl font-bold font-mono">{filteredDisc.length}</div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-xs font-medium text-[var(--color-muted)]">Total Qty Kurang (SHORTAGE)</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="text-2xl font-bold font-mono text-[var(--color-warn-ink)]">
                        {totalShortageQty.toLocaleString('id-ID')}
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-xs font-medium text-[var(--color-muted)]">Total Qty Lebih (OVERAGE)</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="text-2xl font-bold font-mono text-[var(--color-ink)]">
                        {totalOverageQty.toLocaleString('id-ID')}
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-xs font-medium text-[var(--color-muted)]">Total Qty Pecah / Rusak (DAMAGED)</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="text-2xl font-bold font-mono text-[var(--color-bad-ink)]">
                        {totalDamagedQty.toLocaleString('id-ID')}
                      </div>
                    </CardContent>
                  </Card>
                </div>

                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">
                      Rekapitulasi Discrepancy Pengiriman ({filteredDisc.length})
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="border border-[var(--color-rule)] rounded-[var(--radius-panel)] overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>No. Tiket &amp; Tanggal</TableHead>
                            <TableHead>Shipment / Customer</TableHead>
                            <TableHead>Item &amp; Batch</TableHead>
                            <TableHead>Jenis</TableHead>
                            <TableHead className="text-right">Qty Selisih</TableHead>
                            <TableHead>Approval 2 Tingkat</TableHead>
                            <TableHead>Dokumen Tindak Lanjut</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {filteredDisc.length === 0 ? (
                            <TableRow>
                              <TableCell colSpan={7} className="text-center py-8 text-xs text-[var(--color-muted)]">
                                Belum ada catatan discrepancy pengiriman pada periode ini.
                              </TableCell>
                            </TableRow>
                          ) : (
                            filteredDisc.map((d) => (
                              <TableRow key={d.id}>
                                <TableCell className="text-xs">
                                  <div className="font-mono font-semibold">{d.discrepancy_number}</div>
                                  <div className="font-mono text-[11px] text-[var(--color-muted)]">
                                    {format(new Date(d.created_at), 'dd/MM/yyyy HH:mm')}
                                  </div>
                                </TableCell>
                                <TableCell className="text-xs">
                                  <div className="font-mono">{d.shipment_number}</div>
                                  <div className="text-[11px] text-[var(--color-muted)]">{d.customer_name}</div>
                                </TableCell>
                                <TableCell className="text-xs">
                                  <div className="font-mono font-medium">{d.item_code}</div>
                                  <div className="text-[11px] text-[var(--color-muted)]">
                                    {d.item_name} · {d.batch_number}
                                  </div>
                                </TableCell>
                                <TableCell>
                                  <Badge
                                    variant={
                                      d.discrepancy_type === 'DAMAGED'
                                        ? 'destructive'
                                        : d.discrepancy_type === 'SHORTAGE'
                                        ? 'warning'
                                        : 'secondary'
                                    }
                                    className="text-[10px]"
                                  >
                                    {d.discrepancy_type}
                                  </Badge>
                                </TableCell>
                                <TableCell className="text-right font-mono text-xs font-semibold">
                                  {d.qty_discrepancy} {d.uom}
                                </TableCell>
                                <TableCell className="text-xs">
                                  <Badge
                                    variant={
                                      d.status === 'RESOLVED'
                                        ? 'success'
                                        : d.status === 'PENDING_APJ'
                                        ? 'destructive'
                                        : 'warning'
                                    }
                                    className="text-[10px]"
                                  >
                                    {d.status}
                                  </Badge>
                                  <div className="text-[10px] text-[var(--color-muted)] mt-0.5">
                                    KG: {d.kg_approved_by || '-'} · APJ: {d.apj_approved_by || '-'}
                                  </div>
                                </TableCell>
                                <TableCell className="font-mono text-xs">
                                  {d.linked_doc_number || '-'}
                                </TableCell>
                              </TableRow>
                            ))
                          )}
                        </TableBody>
                      </Table>
                    </div>
                  </CardContent>
                </Card>
              </>
            )
          })()}
        </TabsContent>
      </Tabs>
    </div>
  )
}
