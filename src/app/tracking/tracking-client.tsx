'use client'

import React, { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { format } from 'date-fns'
import {
  MapPin,
  CheckCircle2,
  AlertTriangle,
  Truck,
  ShieldCheck,
  Search,
  ClipboardCheck,
  XCircle,
  ExternalLink,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  confirmShipmentDelivered,
  approveDiscrepancyStage1,
  approveDiscrepancyStage2APJ,
  type PodDiscrepancyInput,
} from '@/lib/actions'

export interface TrackingLineDTO {
  allocation_id: number
  outbound_id: number
  do_number: string
  item_id: number
  item_code: string
  item_name: string
  uom: string
  batch_number: string
  expired_date: string
  qty_allocated: number
}

export interface TrackingShipmentDTO {
  id: number
  shipment_number: string
  do_numbers: string[]
  customer_name: string
  destination: string
  courier_name: string
  tracking_number: string
  total_colli: number
  total_weight_kg: number
  status: string
  dispatch_temp: string | null
  arrival_temp: string | null
  shipped_at: string
  delivered_at: string | null
  received_by: string | null
  delivery_notes: string | null
  lines: TrackingLineDTO[]
  discrepancies: {
    id: number
    discrepancy_number: string
    discrepancy_type: string
    qty_discrepancy: number
    status: string
  }[]
}

export interface TrackingDiscrepancyDTO {
  id: number
  discrepancy_number: string
  shipment_id: number
  shipment_number: string
  do_number: string
  customer_name: string
  courier_name: string
  tracking_number: string
  item_code: string
  item_name: string
  uom: string
  batch_number: string
  expired_date: string
  discrepancy_type: 'SHORTAGE' | 'OVERAGE' | 'DAMAGED'
  qty_shipped: number
  qty_received: number
  qty_discrepancy: number
  notes: string
  status: 'OPEN' | 'PENDING_APJ' | 'RESOLVED'
  resolution_type: string | null
  create_replacement: boolean
  resolution_notes: string | null
  linked_doc_type: string | null
  linked_doc_number: string | null
  reported_by: string
  kg_approved_by: string | null
  kg_approved_at: string | null
  apj_approved_by: string | null
  apj_approved_at: string | null
  createdAt: string
}

type ActiveTab = 'SHIPPED' | 'DELIVERED' | 'DISCREPANCY'
type LineCondition = 'OK' | 'SHORTAGE' | 'OVERAGE' | 'DAMAGED'

interface PodLineState {
  condition: LineCondition
  qty_discrepancy: string
  notes: string
}

const DISCREPANCY_TYPE_META: Record<
  'SHORTAGE' | 'OVERAGE' | 'DAMAGED',
  { label: string; variant: 'warning' | 'secondary' | 'destructive' }
> = {
  SHORTAGE: { label: 'Kurang Kirim', variant: 'warning' },
  OVERAGE: { label: 'Lebih Kirim', variant: 'secondary' },
  DAMAGED: { label: 'Pecah / Rusak', variant: 'destructive' },
}

const RESOLUTION_OPTIONS: Record<
  'SHORTAGE' | 'OVERAGE' | 'DAMAGED',
  { value: string; label: string; desc: string }[]
> = {
  SHORTAGE: [
    {
      value: 'RETURN_CLINIC_23A',
      label: 'Masuk Retur Customer (Bin 23-A)',
      desc: 'Otomatis buat Return Order (RET-CLN) & tambah saldo Bin 23-A (barang kembali/ketinggalan di gudang).',
    },
    {
      value: 'CLAIM_AND_RESEND_REQ',
      label: 'Klaim Ekspedisi + Kirim Pengganti (REQ)',
      desc: 'Otomatis buat Permintaan Barang pengganti (REQ, URGENT) untuk kirim ulang ke customer.',
    },
  ],
  OVERAGE: [
    {
      value: 'OVERAGE_CREATE_REQ',
      label: 'Buat Permintaan Tambahan (REQ)',
      desc: 'Customer setuju menerima kelebihan barang; sistem buat ItemRequest (REQ) tambahan.',
    },
    {
      value: 'OVERAGE_RETURNED',
      label: 'Dikembalikan Fisik ke Gudang (Tutup Kasus)',
      desc: 'Barang ekstra sudah kembali ke gudang; tutup tiket tanpa potong stok tambahan.',
    },
  ],
  DAMAGED: [
    {
      value: 'QUARANTINE_27B',
      label: 'Terima Fisik ke Karantina Pengiriman (Bin 27-B)',
      desc: 'Fisik barang rusak sudah tiba kembali di gudang → masuk Bin 27-B (DISCREPANCY_QUARANTINE) siap BA/Pemusnahan.',
    },
    {
      value: 'DISPOSED_AT_OUTLET',
      label: 'Musnah di Outlet (Tanpa Kembali ke Gudang)',
      desc: 'Fisik dimusnahkan di lokasi outlet; saldo stok gudang tidak diubah.',
    },
  ],
}

function getResolutionLabel(code: string | null) {
  if (!code) return '-'
  for (const list of Object.values(RESOLUTION_OPTIONS)) {
    const found = list.find((o) => o.value === code)
    if (found) return found.label
  }
  return code
}

export default function TrackingClient({
  shipments,
  discrepancies,
  canInputPod,
  canApproveStage1,
  canApproveStage2,
}: {
  shipments: TrackingShipmentDTO[]
  discrepancies: TrackingDiscrepancyDTO[]
  canInputPod: boolean
  canApproveStage1: boolean
  canApproveStage2: boolean
  userRole: string
}) {
  const router = useRouter()
  const [activeTab, setActiveTab] = useState<ActiveTab>('SHIPPED')
  const [search, setSearch] = useState('')
  const [discStatusFilter, setDiscStatusFilter] = useState<'ALL' | 'OPEN' | 'PENDING_APJ' | 'RESOLVED'>('ALL')
  const [discTypeFilter, setDiscTypeFilter] = useState<'ALL' | 'SHORTAGE' | 'OVERAGE' | 'DAMAGED'>('ALL')

  // Toast / feedback
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  // Modal 1: POD + Per-Item Discrepancy Check
  const [podTarget, setPodTarget] = useState<TrackingShipmentDTO | null>(null)
  const [podReceiver, setPodReceiver] = useState('')
  const [podDeliveredAt, setPodDeliveredAt] = useState('')
  const [podArrivalTemp, setPodArrivalTemp] = useState('')
  const [podNotes, setPodNotes] = useState('')
  const [podLineStates, setPodLineStates] = useState<Record<number, PodLineState>>({})
  const [podSaving, setPodSaving] = useState(false)
  const [podError, setPodError] = useState<string | null>(null)

  // Modal 2: Stage 1 (Kepala Gudang)
  const [stage1Target, setStage1Target] = useState<TrackingDiscrepancyDTO | null>(null)
  const [stage1Res, setStage1Res] = useState('')
  const [stage1Replacement, setStage1Replacement] = useState(false)
  const [stage1Notes, setStage1Notes] = useState('')
  const [stage1Saving, setStage1Saving] = useState(false)
  const [stage1Error, setStage1Error] = useState<string | null>(null)

  // Modal 3: Stage 2 (APJ Final)
  const [stage2Target, setStage2Target] = useState<TrackingDiscrepancyDTO | null>(null)
  const [stage2Notes, setStage2Notes] = useState('')
  const [stage2Saving, setStage2Saving] = useState(false)
  const [stage2Error, setStage2Error] = useState<string | null>(null)

  const shippedList = useMemo(
    () => shipments.filter((s) => s.status === 'SHIPPED'),
    [shipments]
  )
  const deliveredList = useMemo(
    () => shipments.filter((s) => s.status === 'DELIVERED' || s.status === 'DELIVERED_WITH_ISSUE'),
    [shipments]
  )
  const openDiscCount = useMemo(
    () => discrepancies.filter((d) => d.status === 'OPEN').length,
    [discrepancies]
  )
  const pendingApjCount = useMemo(
    () => discrepancies.filter((d) => d.status === 'PENDING_APJ').length,
    [discrepancies]
  )

  const q = search.trim().toLowerCase()

  const filteredShipped = useMemo(() => {
    if (!q) return shippedList
    return shippedList.filter((s) =>
      `${s.shipment_number} ${s.do_numbers.join(' ')} ${s.customer_name} ${s.courier_name} ${s.tracking_number}`
        .toLowerCase()
        .includes(q)
    )
  }, [shippedList, q])

  const filteredDelivered = useMemo(() => {
    if (!q) return deliveredList
    return deliveredList.filter((s) =>
      `${s.shipment_number} ${s.do_numbers.join(' ')} ${s.customer_name} ${s.received_by || ''} ${s.tracking_number}`
        .toLowerCase()
        .includes(q)
    )
  }, [deliveredList, q])

  const filteredDiscrepancies = useMemo(() => {
    return discrepancies.filter((d) => {
      if (discStatusFilter !== 'ALL' && d.status !== discStatusFilter) return false
      if (discTypeFilter !== 'ALL' && d.discrepancy_type !== discTypeFilter) return false
      if (q) {
        const hay = `${d.discrepancy_number} ${d.shipment_number} ${d.do_number} ${d.customer_name} ${d.item_code} ${d.item_name} ${d.batch_number}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [discrepancies, discStatusFilter, discTypeFilter, q])

  const openPodModal = (shp: TrackingShipmentDTO) => {
    setPodTarget(shp)
    setPodReceiver('')
    setPodDeliveredAt(format(new Date(), "yyyy-MM-dd'T'HH:mm"))
    setPodArrivalTemp('')
    setPodNotes('')
    setPodError(null)
    const init: Record<number, PodLineState> = {}
    for (const line of shp.lines) {
      init[line.allocation_id] = { condition: 'OK', qty_discrepancy: '', notes: '' }
    }
    setPodLineStates(init)
  }

  const podDiscrepancyCount = useMemo(() => {
    if (!podTarget) return 0
    return podTarget.lines.filter((l) => (podLineStates[l.allocation_id]?.condition || 'OK') !== 'OK').length
  }, [podTarget, podLineStates])

  const handleSubmitPod = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!podTarget) return
    setPodError(null)

    const discPayload: PodDiscrepancyInput[] = []
    for (const line of podTarget.lines) {
      const st = podLineStates[line.allocation_id]
      if (!st || st.condition === 'OK') continue
      const qtyDiff = Number(st.qty_discrepancy)
      if (!Number.isInteger(qtyDiff) || qtyDiff <= 0) {
        setPodError(`Qty selisih untuk ${line.item_code} (${line.batch_number}) harus angka bulat > 0`)
        return
      }
      if ((st.condition === 'SHORTAGE' || st.condition === 'DAMAGED') && qtyDiff > line.qty_allocated) {
        setPodError(`Qty selisih ${line.item_code} (${qtyDiff}) melebihi qty dikirim (${line.qty_allocated})`)
        return
      }
      if (!st.notes.trim()) {
        setPodError(`Catatan selisih wajib diisi untuk ${line.item_code} (${line.batch_number})`)
        return
      }
      const qtyReceived =
        st.condition === 'OVERAGE'
          ? line.qty_allocated + qtyDiff
          : Math.max(0, line.qty_allocated - qtyDiff)
      discPayload.push({
        outbound_id: line.outbound_id,
        item_id: line.item_id,
        batch_number: line.batch_number,
        expired_date: line.expired_date,
        discrepancy_type: st.condition,
        qty_shipped: line.qty_allocated,
        qty_received: qtyReceived,
        qty_discrepancy: qtyDiff,
        notes: st.notes.trim(),
      })
    }

    setPodSaving(true)
    const res = await confirmShipmentDelivered(podTarget.id, {
      received_by: podReceiver,
      delivered_at: podDeliveredAt ? new Date(podDeliveredAt).toISOString() : undefined,
      arrival_temp: podArrivalTemp || undefined,
      delivery_notes: podNotes || undefined,
      discrepancies: discPayload,
    })
    setPodSaving(false)

    if (!res.success) {
      setPodError(res.error || 'Gagal menyimpan POD')
      return
    }

    setPodTarget(null)
    setBanner({
      type: 'ok',
      text:
        discPayload.length > 0
          ? `POD ${podTarget.shipment_number} tersimpan dengan ${discPayload.length} tiket Discrepancy (OPEN — menunggu Approval 2 Tingkat).`
          : `POD ${podTarget.shipment_number} berhasil dikonfirmasi DELIVERED.`,
    })
    if (discPayload.length > 0) setActiveTab('DISCREPANCY')
    router.refresh()
  }

  const openStage1Modal = (d: TrackingDiscrepancyDTO) => {
    setStage1Target(d)
    const opts = RESOLUTION_OPTIONS[d.discrepancy_type] || []
    setStage1Res(d.resolution_type || opts[0]?.value || '')
    setStage1Replacement(d.create_replacement)
    setStage1Notes('')
    setStage1Error(null)
  }

  const handleSubmitStage1 = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!stage1Target) return
    setStage1Saving(true)
    setStage1Error(null)
    const res = await approveDiscrepancyStage1(stage1Target.id, {
      resolution_type: stage1Res,
      resolution_notes: stage1Notes,
      create_replacement: stage1Target.discrepancy_type === 'DAMAGED' ? stage1Replacement : false,
    })
    setStage1Saving(false)
    if (!res.success) {
      setStage1Error(res.error || 'Gagal menyimpan approval Tahap 1')
      return
    }
    setStage1Target(null)
    setBanner({
      type: 'ok',
      text: `Tiket ${stage1Target.discrepancy_number} disetujui Kepala Gudang (Tahap 1) → menunggu Approval Final APJ.`,
    })
    router.refresh()
  }

  const openStage2Modal = (d: TrackingDiscrepancyDTO) => {
    setStage2Target(d)
    setStage2Notes('')
    setStage2Error(null)
  }

  const handleSubmitStage2 = async (decision: 'APPROVE' | 'REJECT') => {
    if (!stage2Target) return
    setStage2Saving(true)
    setStage2Error(null)
    const res = await approveDiscrepancyStage2APJ(stage2Target.id, {
      decision,
      apj_notes: stage2Notes,
    })
    setStage2Saving(false)
    if (!res.success) {
      setStage2Error(res.error || 'Gagal memproses verifikasi APJ')
      return
    }
    setStage2Target(null)
    setBanner({
      type: 'ok',
      text:
        decision === 'APPROVE'
          ? `Tiket ${stage2Target.discrepancy_number} disetujui final oleh APJ & tindak lanjut otomatis tereksekusi.`
          : `Tiket ${stage2Target.discrepancy_number} dikembalikan ke OPEN untuk revisi Kepala Gudang.`,
    })
    router.refresh()
  }

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)] flex items-center gap-2">
            <MapPin className="h-6 w-6 text-[var(--color-coral)]" />
            Tracking Pengiriman &amp; POD
          </h1>
          <p className="text-sm text-[var(--color-muted)] mt-0.5">
            Pantau status SHIPPED → DELIVERED, konfirmasi terima (POD), dan Approval 2 Tingkat Discrepancy (Kepala Gudang → APJ).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/shipment">
            <Button variant="outline" size="sm" className="gap-1.5">
              <Truck className="h-3.5 w-3.5" />
              Ke Menu Pengiriman
            </Button>
          </Link>
          <Link href="/reports?tab=discrepancy">
            <Button variant="outline" size="sm" className="gap-1.5">
              <ExternalLink className="h-3.5 w-3.5" />
              Laporan Discrepancy
            </Button>
          </Link>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-[var(--radius-ctrl)] border px-4 py-2.5 text-xs flex items-center justify-between gap-2 ${
            banner.type === 'ok'
              ? 'border-[var(--color-ok-border)] bg-[var(--color-ok-bg)] text-[var(--color-ok-ink)]'
              : 'border-[var(--color-bad-border)] bg-[var(--color-bad-bg)] text-[var(--color-bad-ink)]'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs underline opacity-80 hover:opacity-100"
          >
            Tutup
          </button>
        </div>
      )}

      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-[var(--color-muted)]">Dalam Perjalanan (SHIPPED)</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono">{shippedList.length}</div>
            <p className="text-xs text-[var(--color-muted)] mt-0.5">Menunggu konfirmasi POD</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-[var(--color-muted)]">Sudah Diterima (DELIVERED)</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono text-[var(--color-ok-ink)]">{deliveredList.length}</div>
            <p className="text-xs text-[var(--color-muted)] mt-0.5">Riwayat 90 hari terakhir</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-[var(--color-muted)]">Discrepancy OPEN (Tahap 1 KG)</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono text-[var(--color-warn-ink)]">{openDiscCount}</div>
            <p className="text-xs text-[var(--color-muted)] mt-0.5">Menunggu investigasi Kepala Gudang</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-[var(--color-muted)]">Menunggu Approval APJ (Tahap 2)</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold font-mono text-[var(--color-bad-ink)]">{pendingApjCount}</div>
            <p className="text-xs text-[var(--color-muted)] mt-0.5">Siap verifikasi final APJ</p>
          </CardContent>
        </Card>
      </div>

      {/* Tabs + Search */}
      <Card>
        <CardHeader className="pb-3 space-y-3 border-b border-[var(--color-rule)]">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setActiveTab('SHIPPED')}
                className={`rounded-[var(--radius-ctrl)] px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTab === 'SHIPPED'
                    ? 'bg-[var(--color-accent)] text-[var(--color-accent-ink)]'
                    : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:bg-[var(--color-surface-hover)]'
                }`}
              >
                1. Dalam Perjalanan ({shippedList.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('DELIVERED')}
                className={`rounded-[var(--radius-ctrl)] px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTab === 'DELIVERED'
                    ? 'bg-[var(--color-accent)] text-[var(--color-accent-ink)]'
                    : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:bg-[var(--color-surface-hover)]'
                }`}
              >
                2. Sudah Diterima ({deliveredList.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('DISCREPANCY')}
                className={`rounded-[var(--radius-ctrl)] px-3 py-1.5 text-xs font-medium transition-colors flex items-center gap-1.5 ${
                  activeTab === 'DISCREPANCY'
                    ? 'bg-[var(--color-accent)] text-[var(--color-accent-ink)]'
                    : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:bg-[var(--color-surface-hover)]'
                }`}
              >
                <span>3. Discrepancy &amp; Approval 2 Tingkat</span>
                <span className="font-mono text-[11px] opacity-85">({discrepancies.length})</span>
              </button>
            </div>

            <div className="relative w-full md:w-72">
              <Search className="h-3.5 w-3.5 text-[var(--color-muted)] absolute left-3 top-2.5" />
              <Input
                placeholder="Cari no. shipment, DO, resi, customer..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>

          {activeTab === 'DISCREPANCY' && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-xs text-[var(--color-muted)]">Status:</span>
              {(['ALL', 'OPEN', 'PENDING_APJ', 'RESOLVED'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setDiscStatusFilter(st)}
                  className={`rounded-[var(--radius-ctrl)] px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    discStatusFilter === st
                      ? 'bg-[var(--color-coral-soft)] text-[var(--color-coral-soft-ink)] border border-[var(--color-coral)]'
                      : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:bg-[var(--color-surface-hover)]'
                  }`}
                >
                  {st === 'ALL'
                    ? 'Semua Status'
                    : st === 'OPEN'
                    ? 'OPEN (Tahap 1 KG)'
                    : st === 'PENDING_APJ'
                    ? 'PENDING APJ (Tahap 2)'
                    : 'RESOLVED'}
                </button>
              ))}
              <span className="text-[var(--color-rule-strong)] mx-1">|</span>
              <span className="text-xs text-[var(--color-muted)]">Jenis:</span>
              {(['ALL', 'SHORTAGE', 'OVERAGE', 'DAMAGED'] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setDiscTypeFilter(tp)}
                  className={`rounded-[var(--radius-ctrl)] px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    discTypeFilter === tp
                      ? 'bg-[var(--color-coral-soft)] text-[var(--color-coral-soft-ink)] border border-[var(--color-coral)]'
                      : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:bg-[var(--color-surface-hover)]'
                  }`}
                >
                  {tp === 'ALL' ? 'Semua' : DISCREPANCY_TYPE_META[tp].label}
                </button>
              ))}
            </div>
          )}
        </CardHeader>

        <CardContent className="p-0">
          {/* TAB 1: SHIPPED */}
          {activeTab === 'SHIPPED' && (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>No. Shipment &amp; DO</TableHead>
                    <TableHead>Customer / Tujuan</TableHead>
                    <TableHead>Ekspedisi &amp; Resi</TableHead>
                    <TableHead>Tgl Kirim &amp; Koli</TableHead>
                    <TableHead className="text-right">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredShipped.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center py-10 text-sm text-[var(--color-muted)]">
                        Tidak ada pengiriman yang sedang dalam perjalanan.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredShipped.map((shp) => (
                      <TableRow key={shp.id}>
                        <TableCell>
                          <div className="font-mono font-semibold text-xs">{shp.shipment_number}</div>
                          <div className="font-mono text-[11px] text-[var(--color-muted)]">
                            {shp.do_numbers.join(', ')}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="font-medium text-xs">{shp.customer_name}</div>
                          <div className="text-[11px] text-[var(--color-muted)]">
                            {shp.lines.length} baris batch dikirim
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="text-xs font-medium">{shp.courier_name}</div>
                          <div className="font-mono text-[11px] text-[var(--color-muted)]">{shp.tracking_number}</div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="font-mono">{format(new Date(shp.shipped_at), 'dd MMM yyyy HH:mm')}</div>
                          <div className="text-[11px] text-[var(--color-muted)]">
                            {shp.total_colli} Koli · {shp.total_weight_kg} kg
                            {shp.dispatch_temp ? ` · Suhu: ${shp.dispatch_temp}` : ''}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          {canInputPod ? (
                            <Button size="sm" onClick={() => openPodModal(shp)} className="gap-1.5">
                              <ClipboardCheck className="h-3.5 w-3.5" />
                              Konfirmasi Terima (POD)
                            </Button>
                          ) : (
                            <Badge variant="outline">SHIPPED</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          )}

          {/* TAB 2: DELIVERED */}
          {activeTab === 'DELIVERED' && (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>No. Shipment &amp; DO</TableHead>
                    <TableHead>Customer / Tujuan</TableHead>
                    <TableHead>Penerima &amp; Tgl Terima (POD)</TableHead>
                    <TableHead>Status &amp; Discrepancy</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredDelivered.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className="text-center py-10 text-sm text-[var(--color-muted)]">
                        Belum ada pengiriman berstatus diterima dalam 90 hari terakhir.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredDelivered.map((shp) => (
                      <TableRow key={shp.id}>
                        <TableCell>
                          <div className="font-mono font-semibold text-xs">{shp.shipment_number}</div>
                          <div className="font-mono text-[11px] text-[var(--color-muted)]">
                            {shp.do_numbers.join(', ')}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="font-medium text-xs">{shp.customer_name}</div>
                          <div className="text-[11px] text-[var(--color-muted)]">
                            {shp.courier_name} · {shp.tracking_number}
                          </div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="font-medium">{shp.received_by || '-'}</div>
                          <div className="font-mono text-[11px] text-[var(--color-muted)]">
                            {shp.delivered_at ? format(new Date(shp.delivered_at), 'dd MMM yyyy HH:mm') : '-'}
                            {shp.arrival_temp ? ` · Suhu tiba: ${shp.arrival_temp}` : ''}
                          </div>
                          {shp.delivery_notes && (
                            <div className="text-[11px] text-[var(--color-muted)] mt-0.5">{shp.delivery_notes}</div>
                          )}
                        </TableCell>
                        <TableCell>
                          {shp.status === 'DELIVERED_WITH_ISSUE' ? (
                            <div className="space-y-1">
                              <Badge variant="warning" className="text-[11px]">
                                DELIVERED · {shp.discrepancies.length} Discrepancy
                              </Badge>
                              <div className="flex flex-wrap gap-1">
                                {shp.discrepancies.map((d) => (
                                  <button
                                    key={d.id}
                                    type="button"
                                    onClick={() => {
                                      setSearch(d.discrepancy_number)
                                      setActiveTab('DISCREPANCY')
                                    }}
                                    className="font-mono text-[10px] text-[var(--color-coral)] hover:underline"
                                  >
                                    {d.discrepancy_number} ({d.status})
                                  </button>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <Badge variant="success" className="text-[11px]">
                              DELIVERED (Sesuai)
                            </Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          )}

          {/* TAB 3: DISCREPANCY & 2-TIER APPROVAL */}
          {activeTab === 'DISCREPANCY' && (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tiket &amp; Shipment</TableHead>
                    <TableHead>Item &amp; Batch</TableHead>
                    <TableHead>Jenis &amp; Qty Selisih</TableHead>
                    <TableHead>Alur Approval 2 Tingkat</TableHead>
                    <TableHead>Resolusi &amp; Dokumen</TableHead>
                    <TableHead className="text-right">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredDiscrepancies.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center py-10 text-sm text-[var(--color-muted)]">
                        Tidak ada tiket discrepancy pada filter ini.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredDiscrepancies.map((d) => {
                      const typeMeta = DISCREPANCY_TYPE_META[d.discrepancy_type]
                      return (
                        <TableRow key={d.id}>
                          <TableCell>
                            <div className="font-mono font-semibold text-xs">{d.discrepancy_number}</div>
                            <div className="font-mono text-[11px] text-[var(--color-muted)]">{d.shipment_number}</div>
                            <div className="text-[11px] text-[var(--color-muted)] truncate max-w-[160px]">
                              {d.customer_name}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="font-mono font-medium text-xs">{d.item_code}</div>
                            <div className="text-xs truncate max-w-[180px]">{d.item_name}</div>
                            <div className="font-mono text-[11px] text-[var(--color-muted)]">
                              {d.batch_number} · ED {format(new Date(d.expired_date), 'dd/MM/yy')}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant={typeMeta.variant} className="text-[11px]">
                              {typeMeta.label}
                            </Badge>
                            <div className="font-mono text-xs font-semibold mt-1">
                              Selisih: {d.qty_discrepancy} {d.uom}
                            </div>
                            <div className="font-mono text-[11px] text-[var(--color-muted)]">
                              Kirim {d.qty_shipped} · Terima {d.qty_received}
                            </div>
                            <div className="text-[11px] text-[var(--color-muted)] mt-0.5 max-w-[180px]">
                              &ldquo;{d.notes}&rdquo;
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="space-y-1 text-[11px]">
                              <div>
                                {d.status === 'OPEN' ? (
                                  <Badge variant="warning">OPEN · Menunggu KG</Badge>
                                ) : d.status === 'PENDING_APJ' ? (
                                  <Badge variant="destructive">PENDING APJ · Tahap 2</Badge>
                                ) : (
                                  <Badge variant="success">RESOLVED (Closed)</Badge>
                                )}
                              </div>
                              <div className="text-[var(--color-muted)]">
                                1. KG:{' '}
                                <span className="text-[var(--color-ink)] font-medium">
                                  {d.kg_approved_by || 'Belum'}
                                </span>
                              </div>
                              <div className="text-[var(--color-muted)]">
                                2. APJ:{' '}
                                <span className="text-[var(--color-ink)] font-medium">
                                  {d.apj_approved_by || 'Belum'}
                                </span>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="text-xs">
                            <div className="font-medium">{getResolutionLabel(d.resolution_type)}</div>
                            {d.linked_doc_number && (
                              <div className="font-mono text-[11px] text-[var(--color-ok-ink)] mt-0.5">
                                Dok: {d.linked_doc_number}
                              </div>
                            )}
                            {d.resolution_notes && (
                              <div className="text-[11px] text-[var(--color-muted)] mt-0.5 max-w-[200px]">
                                {d.resolution_notes}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            {d.status === 'OPEN' && canApproveStage1 && (
                              <Button size="sm" onClick={() => openStage1Modal(d)}>
                                Review KG (Tahap 1)
                              </Button>
                            )}
                            {d.status === 'OPEN' && !canApproveStage1 && (
                              <span className="text-[11px] text-[var(--color-muted)]">Menunggu Kepala Gudang</span>
                            )}
                            {d.status === 'PENDING_APJ' && canApproveStage2 && (
                              <Button size="sm" onClick={() => openStage2Modal(d)} className="gap-1">
                                <ShieldCheck className="h-3.5 w-3.5" />
                                Verifikasi APJ (Tahap 2)
                              </Button>
                            )}
                            {d.status === 'PENDING_APJ' && !canApproveStage2 && (
                              <span className="text-[11px] text-[var(--color-muted)]">Menunggu APJ</span>
                            )}
                            {d.status === 'RESOLVED' && (
                              <span className="inline-flex items-center gap-1 text-xs text-[var(--color-ok-ink)] font-medium">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Selesai
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* MODAL 1: KONFIRMASI TERIMA (POD) RINGAN TANPA FOTO */}
      <Dialog open={Boolean(podTarget)} onOpenChange={(v) => !v && setPodTarget(null)}>
        <DialogContent className="max-w-3xl" onClose={() => setPodTarget(null)}>
          <DialogHeader>
            <DialogTitle>Konfirmasi Terima (POD) — {podTarget?.shipment_number}</DialogTitle>
            <DialogDescription>
              Customer: <strong>{podTarget?.customer_name}</strong> · Resi:{' '}
              <span className="font-mono">{podTarget?.tracking_number}</span>
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitPod} className="space-y-4">
            {podError && (
              <div className="rounded-[var(--radius-ctrl)] border border-[var(--color-bad-border)] bg-[var(--color-bad-bg)] px-3 py-2 text-xs text-[var(--color-bad-ink)]">
                {podError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <Label htmlFor="pod_receiver" className="text-xs">
                  Nama Penerima (Outlet/Klinik) *
                </Label>
                <Input
                  id="pod_receiver"
                  required
                  placeholder="Contoh: Apt. Rina / Admin Klinik"
                  value={podReceiver}
                  onChange={(e) => setPodReceiver(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pod_delivered_at" className="text-xs">
                  Tanggal &amp; Jam Terima
                </Label>
                <Input
                  id="pod_delivered_at"
                  type="datetime-local"
                  value={podDeliveredAt}
                  onChange={(e) => setPodDeliveredAt(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pod_temp" className="text-xs">
                  Suhu Tiba (Opsional)
                </Label>
                <Input
                  id="pod_temp"
                  placeholder="Contoh: 22°C / 4°C CCP"
                  value={podArrivalTemp}
                  onChange={(e) => setPodArrivalTemp(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="pod_notes" className="text-xs">
                Catatan Umum POD (Opsional)
              </Label>
              <Input
                id="pod_notes"
                placeholder="Catatan tambahan penerimaan barang..."
                value={podNotes}
                onChange={(e) => setPodNotes(e.target.value)}
              />
            </div>

            {/* Per-item inspection checklist */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold">Pengecekan Item Diterima (Cek Discrepancy)</Label>
                <span className="text-[11px] text-[var(--color-muted)]">
                  Biarkan &ldquo;Sesuai&rdquo; jika tidak ada selisih/kerusakan
                </span>
              </div>
              <div className="border border-[var(--color-rule)] rounded-[var(--radius-ctrl)] overflow-x-auto max-h-64 overflow-y-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs">Item / Batch</TableHead>
                      <TableHead className="text-xs text-right">Qty Kirim</TableHead>
                      <TableHead className="text-xs">Kondisi</TableHead>
                      <TableHead className="text-xs w-24">Qty Selisih</TableHead>
                      <TableHead className="text-xs">Catatan Selisih</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {podTarget?.lines.map((line) => {
                      const st = podLineStates[line.allocation_id] || {
                        condition: 'OK' as LineCondition,
                        qty_discrepancy: '',
                        notes: '',
                      }
                      const hasIssue = st.condition !== 'OK'
                      return (
                        <TableRow key={line.allocation_id}>
                          <TableCell className="text-xs py-2">
                            <div className="font-mono font-semibold">{line.item_code}</div>
                            <div className="truncate max-w-[150px] text-[var(--color-muted)]">{line.item_name}</div>
                            <div className="font-mono text-[10px] text-[var(--color-muted)]">{line.batch_number}</div>
                          </TableCell>
                          <TableCell className="text-xs py-2 text-right font-mono font-semibold whitespace-nowrap">
                            {line.qty_allocated} {line.uom}
                          </TableCell>
                          <TableCell className="text-xs py-2">
                            <select
                              value={st.condition}
                              onChange={(e) =>
                                setPodLineStates((prev) => ({
                                  ...prev,
                                  [line.allocation_id]: {
                                    ...st,
                                    condition: e.target.value as LineCondition,
                                  },
                                }))
                              }
                              className="h-8 rounded-[var(--radius-ctrl)] border border-[var(--color-rule-strong)] bg-[var(--color-surface)] px-2 text-xs text-[var(--color-ink)]"
                            >
                              <option value="OK">Sesuai</option>
                              <option value="SHORTAGE">Kurang Kirim</option>
                              <option value="OVERAGE">Lebih Kirim</option>
                              <option value="DAMAGED">Pecah / Rusak</option>
                            </select>
                          </TableCell>
                          <TableCell className="text-xs py-2">
                            {hasIssue ? (
                              <Input
                                type="number"
                                min={1}
                                max={st.condition === 'OVERAGE' ? undefined : line.qty_allocated}
                                placeholder="Qty"
                                value={st.qty_discrepancy}
                                onChange={(e) =>
                                  setPodLineStates((prev) => ({
                                    ...prev,
                                    [line.allocation_id]: { ...st, qty_discrepancy: e.target.value },
                                  }))
                                }
                                className="h-8 text-xs font-mono"
                              />
                            ) : (
                              <span className="text-[var(--color-muted)]">-</span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs py-2">
                            {hasIssue ? (
                              <Input
                                placeholder="Wajib isi kronologi singkat..."
                                value={st.notes}
                                onChange={(e) =>
                                  setPodLineStates((prev) => ({
                                    ...prev,
                                    [line.allocation_id]: { ...st, notes: e.target.value },
                                  }))
                                }
                                className="h-8 text-xs"
                              />
                            ) : (
                              <span className="text-[var(--color-muted)]">-</span>
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>

            {podDiscrepancyCount > 0 && (
              <div className="rounded-[var(--radius-ctrl)] border border-[var(--color-warn-border)] bg-[var(--color-warn-bg)] px-3 py-2 text-xs text-[var(--color-warn-ink)] flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  Terdapat <strong>{podDiscrepancyCount} item discrepancy</strong>. Sistem akan membuat tiket berstatus{' '}
                  <strong>OPEN</strong> tanpa mengubah stok gudang sampai Approval 2 Tingkat (Kepala Gudang → APJ) selesai.
                </span>
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPodTarget(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={podSaving}>
                {podSaving
                  ? 'Menyimpan...'
                  : podDiscrepancyCount > 0
                  ? `Simpan POD & Buat ${podDiscrepancyCount} Tiket Discrepancy`
                  : 'Simpan POD (DELIVERED)'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL 2: APPROVAL TAHAP 1 — KEPALA GUDANG */}
      <Dialog open={Boolean(stage1Target)} onOpenChange={(v) => !v && setStage1Target(null)}>
        <DialogContent className="max-w-lg" onClose={() => setStage1Target(null)}>
          <DialogHeader>
            <DialogTitle>Approval Tahap 1 (Kepala Gudang) — {stage1Target?.discrepancy_number}</DialogTitle>
            <DialogDescription>
              Pilih tindak lanjut hasil investigasi fisik. Stok / dokumen baru akan dieksekusi setelah Approval Final APJ.
            </DialogDescription>
          </DialogHeader>

          {stage1Target && (
            <form onSubmit={handleSubmitStage1} className="space-y-4">
              {stage1Error && (
                <div className="rounded-[var(--radius-ctrl)] border border-[var(--color-bad-border)] bg-[var(--color-bad-bg)] px-3 py-2 text-xs text-[var(--color-bad-ink)]">
                  {stage1Error}
                </div>
              )}

              <div className="rounded-[var(--radius-ctrl)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] p-3 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold">{stage1Target.item_code} · {stage1Target.batch_number}</span>
                  <Badge variant={DISCREPANCY_TYPE_META[stage1Target.discrepancy_type].variant}>
                    {DISCREPANCY_TYPE_META[stage1Target.discrepancy_type].label} ({stage1Target.qty_discrepancy} {stage1Target.uom})
                  </Badge>
                </div>
                <div>{stage1Target.item_name}</div>
                <div className="text-[var(--color-muted)]">
                  Customer: {stage1Target.customer_name} · Laporan POD: &ldquo;{stage1Target.notes}&rdquo;
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-xs font-semibold">Pilih Jenis Resolusi *</Label>
                <div className="space-y-2">
                  {(RESOLUTION_OPTIONS[stage1Target.discrepancy_type] || []).map((opt) => (
                    <label
                      key={opt.value}
                      className={`block cursor-pointer rounded-[var(--radius-ctrl)] border p-3 text-xs transition-colors ${
                        stage1Res === opt.value
                          ? 'border-[var(--color-coral)] bg-[var(--color-coral-soft)]'
                          : 'border-[var(--color-rule)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)]'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-semibold">
                        <input
                          type="radio"
                          name="stage1_resolution"
                          value={opt.value}
                          checked={stage1Res === opt.value}
                          onChange={() => setStage1Res(opt.value)}
                        />
                        <span>{opt.label}</span>
                      </div>
                      <div className="text-[11px] text-[var(--color-muted)] mt-1 pl-5">{opt.desc}</div>
                    </label>
                  ))}
                </div>
              </div>

              {stage1Target.discrepancy_type === 'DAMAGED' && (
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={stage1Replacement}
                    onChange={(e) => setStage1Replacement(e.target.checked)}
                  />
                  <span>Sekaligus buat Permintaan Pengganti (REQ, URGENT) ke customer setelah disetujui APJ</span>
                </label>
              )}

              <div className="space-y-1">
                <Label htmlFor="stage1_notes" className="text-xs">
                  Catatan Investigasi Kepala Gudang *
                </Label>
                <Input
                  id="stage1_notes"
                  required
                  placeholder="Contoh: Fisik 2 box pecah sudah diterima kembali dari kurir, siap masuk Bin 27-B"
                  value={stage1Notes}
                  onChange={(e) => setStage1Notes(e.target.value)}
                />
              </div>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setStage1Target(null)}>
                  Batal
                </Button>
                <Button type="submit" disabled={stage1Saving}>
                  {stage1Saving ? 'Menyimpan...' : 'Approve Tahap 1 → Kirim ke APJ'}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* MODAL 3: APPROVAL TAHAP 2 (FINAL) — APJ */}
      <Dialog open={Boolean(stage2Target)} onOpenChange={(v) => !v && setStage2Target(null)}>
        <DialogContent className="max-w-lg" onClose={() => setStage2Target(null)}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[var(--color-coral)]" />
              Approval Final (APJ) — {stage2Target?.discrepancy_number}
            </DialogTitle>
            <DialogDescription>
              Persetujuan APJ akan mengeksekusi penyesuaian stok / retur / permintaan pengganti secara atomik dan menutup kasus.
            </DialogDescription>
          </DialogHeader>

          {stage2Target && (
            <div className="space-y-4">
              {stage2Error && (
                <div className="rounded-[var(--radius-ctrl)] border border-[var(--color-bad-border)] bg-[var(--color-bad-bg)] px-3 py-2 text-xs text-[var(--color-bad-ink)]">
                  {stage2Error}
                </div>
              )}

              <div className="rounded-[var(--radius-ctrl)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] p-3 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-semibold">
                    {stage2Target.item_code} · {stage2Target.batch_number}
                  </span>
                  <Badge variant={DISCREPANCY_TYPE_META[stage2Target.discrepancy_type].variant}>
                    {DISCREPANCY_TYPE_META[stage2Target.discrepancy_type].label} ({stage2Target.qty_discrepancy} {stage2Target.uom})
                  </Badge>
                </div>
                <div>{stage2Target.item_name} — {stage2Target.customer_name}</div>
                <div className="pt-1.5 border-t border-[var(--color-rule)]">
                  <div className="font-semibold text-[var(--color-ink)]">
                    Usulan Kepala Gudang ({stage2Target.kg_approved_by}):
                  </div>
                  <div className="text-[var(--color-coral)] font-medium mt-0.5">
                    {getResolutionLabel(stage2Target.resolution_type)}
                    {stage2Target.create_replacement ? ' + Buat REQ Pengganti' : ''}
                  </div>
                  <div className="text-[var(--color-muted)] mt-0.5">{stage2Target.resolution_notes}</div>
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor="stage2_notes" className="text-xs">
                  Catatan APJ (Wajib diisi jika menolak / minta revisi)
                </Label>
                <Input
                  id="stage2_notes"
                  placeholder="Catatan verifikasi APJ atau alasan revisi..."
                  value={stage2Notes}
                  onChange={(e) => setStage2Notes(e.target.value)}
                />
              </div>

              <DialogFooter className="flex items-center justify-between gap-2 sm:justify-between">
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={stage2Saving}
                  onClick={() => handleSubmitStage2('REJECT')}
                  className="gap-1.5"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Kembalikan ke OPEN
                </Button>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setStage2Target(null)}>
                    Batal
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={stage2Saving}
                    onClick={() => handleSubmitStage2('APPROVE')}
                    className="gap-1.5"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {stage2Saving ? 'Mengeksekusi...' : 'Approve Final (APJ) & Tutup'}
                  </Button>
                </div>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
