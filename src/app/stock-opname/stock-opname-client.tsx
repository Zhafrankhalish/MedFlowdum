'use client'

import React, { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { format } from 'date-fns'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { PageSizeSelect, TablePaginationFooter, usePagination } from '@/components/table-pagination'
import {
  ClipboardCheck,
  Clock,
  CalendarClock,
  Plus,
  EyeOff,
  Eye,
  CheckCircle2,
  AlertTriangle,
  Settings,
  Save,
  Send,
  ShieldCheck,
  XCircle,
  Search,
  Printer,
  Download,
  RefreshCw,
} from 'lucide-react'
import { exportSheetWithHeaders } from '@/lib/excel-export'
import {
  createStockOpname,
  getStockOpnameDetail,
  saveOpnameCounts,
  postStockOpnameAdjustment,
  cancelStockOpname,
  updateOpnameScheduleConfig,
  type OpnameScheduleStatusDTO,
} from '@/lib/actions'
import {
  CYCLE_COUNT_SCHEDULE_OPTIONS,
  OPNAME_VARIANCE_REASONS,
  type CycleCountSchedule,
  type WarehouseConfigDTO,
} from '@/lib/cdob-types'

interface SessionSummary {
  id: number
  opname_number: string
  count_mode: 'PERIODIC' | 'CYCLE_COUNT'
  schedule_slot: '09:00' | '18:00' | null
  scheduled_date: string
  scope_type: 'ALL' | 'ZONE' | 'ITEMS'
  scope_zone_code: string | null
  is_blind_count: boolean
  status: 'COUNTING' | 'COUNTED' | 'POSTED' | 'CANCELLED'
  notes: string | null
  counted_by: string | null
  counted_at: string | null
  posted_by: string | null
  posted_at: string | null
  created_by: string
  createdAt: string
  total_lines: number
  distinct_items: number
  counted_lines: number
  variance_lines: number
}

interface OpnameLineDraft {
  id: number
  inventory_batch_id: number
  item_id: number
  item_code: string
  item_name: string
  uom: string
  bin_code: string
  batch_number: string
  expired_date: string
  qty_system: number
  qty_reserved: number
  qty_counted: string // '' when null
  variance_reason: string
  audit_notes: string
}

interface SessionDetailState {
  id: number
  opname_number: string
  count_mode: 'PERIODIC' | 'CYCLE_COUNT'
  schedule_slot: '09:00' | '18:00' | null
  scheduled_date: string
  scope_type: 'ALL' | 'ZONE' | 'ITEMS'
  scope_zone_code: string | null
  is_blind_count: boolean
  status: 'COUNTING' | 'COUNTED' | 'POSTED' | 'CANCELLED'
  notes: string | null
  counted_by: string | null
  counted_at: string | null
  posted_by: string | null
  posted_at: string | null
  created_by: string
  lines: OpnameLineDraft[]
}

function getStatusBadge(status: string) {
  switch (status) {
    case 'COUNTING':
      return <Badge variant="warning">Tahap 1: Hitung Fisik</Badge>
    case 'COUNTED':
      return <Badge className="bg-blue-100 text-blue-800 border-blue-200">Tahap 2: Siap Posting</Badge>
    case 'POSTED':
      return <Badge variant="success">Posted ke Kartu Stok</Badge>
    case 'CANCELLED':
      return <Badge variant="secondary">Dibatalkan</Badge>
    default:
      return <Badge variant="outline">{status}</Badge>
  }
}

function getSlotStatusBadge(status: OpnameScheduleStatusDTO['today_slots'][number]['status']) {
  switch (status) {
    case 'COMPLETED':
      return <Badge variant="success">Selesai (Posted)</Badge>
    case 'IN_PROGRESS':
      return <Badge variant="warning">Sedang Proses</Badge>
    case 'DUE_NOW':
      return <Badge className="bg-blue-600 text-white">Waktunya Hitung</Badge>
    case 'OVERDUE':
      return <Badge variant="danger">Terlewat</Badge>
    default:
      return <Badge variant="outline">Menunggu Jadwal</Badge>
  }
}

export default function StockOpnameClient({
  initialSessions,
  initialSchedule,
  warehouseConfig,
  items,
  zones,
  canOperate,
  canApprove,
  canEditConfig,
}: {
  initialSessions: SessionSummary[]
  initialSchedule: OpnameScheduleStatusDTO
  warehouseConfig: WarehouseConfigDTO
  items: { id: number; item_code: string; item_name: string; uom: string }[]
  zones: { zone_code: string; zone_name: string }[]
  canOperate: boolean
  canApprove: boolean
  canEditConfig: boolean
}) {
  const router = useRouter()
  const [sessions, setSessions] = useState<SessionSummary[]>(initialSessions)
  const [schedule, setSchedule] = useState<OpnameScheduleStatusDTO>(initialSchedule)
  const [filterTab, setFilterTab] = useState<string>('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [bannerMsg, setBannerMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  // Create session dialog
  const [createOpen, setCreateOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [newMode, setNewMode] = useState<'PERIODIC' | 'CYCLE_COUNT'>('PERIODIC')
  const [newSlot, setNewSlot] = useState<'09:00' | '18:00'>('09:00')
  const [newScope, setNewScope] = useState<'ALL' | 'ZONE' | 'ITEMS' | 'AUTO'>('ALL')
  const [newZone, setNewZone] = useState<string>(zones[0]?.zone_code || '')
  const [newSelectedItems, setNewSelectedItems] = useState<number[]>([])
  const [itemPickerSearch, setItemPickerSearch] = useState('')
  const [newBlind, setNewBlind] = useState<boolean>(initialSchedule.cycle_count_blind)
  const [newNotes, setNewNotes] = useState('')

  // Schedule settings dialog
  const [schedOpen, setSchedOpen] = useState(false)
  const [schedSaving, setSchedSaving] = useState(false)
  const [schedForm, setSchedForm] = useState({
    opname_interval_days: initialSchedule.opname_interval_days,
    cycle_count_enabled: initialSchedule.cycle_count_enabled,
    cycle_count_schedule: initialSchedule.cycle_count_schedule,
    cycle_count_blind: initialSchedule.cycle_count_blind,
  })

  // Active workspace detail
  const [activeDetail, setActiveDetail] = useState<SessionDetailState | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailSearch, setDetailSearch] = useState('')
  const [detailFilter, setDetailFilter] = useState<'ALL' | 'VARIANCE' | 'UNCOUNTED'>('ALL')
  const [savingDraft, setSavingDraft] = useState(false)
  const [posting, setPosting] = useState(false)
  const [bulkReason, setBulkReason] = useState('SALAH_INPUT')
  const [bulkAuditNote, setBulkAuditNote] = useState('')
  const [cancelOpen, setCancelOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState('')

  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => {
      if (filterTab === 'CYCLE_COUNT' && s.count_mode !== 'CYCLE_COUNT') return false
      if (filterTab === 'PERIODIC' && s.count_mode !== 'PERIODIC') return false
      if (['COUNTING', 'COUNTED', 'POSTED'].includes(filterTab) && s.status !== filterTab) return false
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase()
        const hay = `${s.opname_number} ${s.created_by} ${s.scope_zone_code || ''} ${s.notes || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [sessions, filterTab, searchQuery])

  const opnamePag = usePagination(filteredSessions, 10)

  const openSessionDetail = async (id: number) => {
    setDetailLoading(true)
    setBannerMsg(null)
    try {
      const detail = await getStockOpnameDetail(id)
      if (!detail) {
        setBannerMsg({ type: 'error', text: 'Sesi opname tidak ditemukan' })
        return
      }
      setActiveDetail({
        id: detail.id,
        opname_number: detail.opname_number,
        count_mode: detail.count_mode as 'PERIODIC' | 'CYCLE_COUNT',
        schedule_slot: detail.schedule_slot as '09:00' | '18:00' | null,
        scheduled_date: detail.scheduled_date.toISOString(),
        scope_type: detail.scope_type as 'ALL' | 'ZONE' | 'ITEMS',
        scope_zone_code: detail.scope_zone_code,
        is_blind_count: detail.is_blind_count,
        status: detail.status as 'COUNTING' | 'COUNTED' | 'POSTED' | 'CANCELLED',
        notes: detail.notes,
        counted_by: detail.counted_by,
        counted_at: detail.counted_at ? detail.counted_at.toISOString() : null,
        posted_by: detail.posted_by,
        posted_at: detail.posted_at ? detail.posted_at.toISOString() : null,
        created_by: detail.created_by,
        lines: detail.items.map((l) => ({
          id: l.id,
          inventory_batch_id: l.inventory_batch_id,
          item_id: l.item_id,
          item_code: l.item.item_code,
          item_name: l.item.item_name,
          uom: l.item.uom,
          bin_code: l.bin_code,
          batch_number: l.batch_number,
          expired_date: l.expired_date.toISOString(),
          qty_system: l.qty_system,
          qty_reserved: l.qty_reserved,
          qty_counted: l.qty_counted !== null ? String(l.qty_counted) : '',
          variance_reason: l.variance_reason || '',
          audit_notes: l.audit_notes || '',
        })),
      })
      setDetailSearch('')
      setDetailFilter('ALL')
    } finally {
      setDetailLoading(false)
    }
  }

  const handleQuickStartCycleCount = async (slot: '09:00' | '18:00') => {
    setBannerMsg(null)
    setCreating(true)
    const res = await createStockOpname({
      count_mode: 'CYCLE_COUNT',
      schedule_slot: slot,
      scope_type: 'AUTO',
      is_blind_count: schedule.cycle_count_blind,
    })
    setCreating(false)
    if (!res.success || !res.data) {
      setBannerMsg({ type: 'error', text: res.error || 'Gagal membuat sesi cycle count' })
      return
    }
    setBannerMsg({
      type: 'success',
      text: `Sesi Daily Cycle Count ${res.data.opname_number} (slot ${slot}) berhasil dibuat`,
    })
    router.refresh()
    await openSessionDetail(res.data.id)
  }

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault()
    setCreating(true)
    setBannerMsg(null)
    const res = await createStockOpname({
      count_mode: newMode,
      schedule_slot: newMode === 'CYCLE_COUNT' ? newSlot : null,
      scope_type: newScope,
      scope_zone_code: newScope === 'ZONE' ? newZone : null,
      item_ids: newScope === 'ITEMS' ? newSelectedItems : undefined,
      is_blind_count: newBlind,
      notes: newNotes,
    })
    setCreating(false)
    if (!res.success || !res.data) {
      setBannerMsg({ type: 'error', text: res.error || 'Gagal membuat sesi opname' })
      return
    }
    setCreateOpen(false)
    setBannerMsg({ type: 'success', text: `Sesi ${res.data.opname_number} berhasil dibuat (${res.data.items.length} batch)` })
    router.refresh()
    await openSessionDetail(res.data.id)
  }

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault()
    setSchedSaving(true)
    setBannerMsg(null)
    const res = await updateOpnameScheduleConfig({
      opname_interval_days: Number(schedForm.opname_interval_days),
      cycle_count_enabled: schedForm.cycle_count_enabled,
      cycle_count_schedule: schedForm.cycle_count_schedule as CycleCountSchedule,
      cycle_count_blind: schedForm.cycle_count_blind,
    })
    setSchedSaving(false)
    if (!res.success) {
      setBannerMsg({ type: 'error', text: res.error || 'Gagal menyimpan jadwal opname' })
      return
    }
    setSchedOpen(false)
    setBannerMsg({ type: 'success', text: 'Jadwal Stok Opname & Daily Cycle Count diperbarui' })
    setSchedule((prev) => ({
      ...prev,
      opname_interval_days: Number(schedForm.opname_interval_days),
      cycle_count_enabled: schedForm.cycle_count_enabled,
      cycle_count_schedule: schedForm.cycle_count_schedule as CycleCountSchedule,
      cycle_count_blind: schedForm.cycle_count_blind,
    }))
    router.refresh()
  }

  const updateLine = (lineId: number, patch: Partial<OpnameLineDraft>) => {
    setActiveDetail((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        lines: prev.lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l)),
      }
    })
  }

  const handleApplyBulkVarianceNotes = () => {
    if (!activeDetail) return
    setActiveDetail((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        lines: prev.lines.map((l) => {
          const counted = l.qty_counted === '' ? null : Number(l.qty_counted)
          const hasVar = counted !== null && !isNaN(counted) && counted - l.qty_system !== 0
          if (!hasVar) return l
          return {
            ...l,
            variance_reason: l.variance_reason || bulkReason,
            audit_notes: l.audit_notes || bulkAuditNote.trim() || 'Verifikasi fisik opname gudang',
          }
        }),
      }
    })
  }

  const handleSaveCounts = async (submitForApproval: boolean) => {
    if (!activeDetail) return
    setSavingDraft(true)
    setBannerMsg(null)
    const res = await saveOpnameCounts({
      opname_id: activeDetail.id,
      submit_for_approval: submitForApproval,
      notes: activeDetail.notes || '',
      lines: activeDetail.lines.map((l) => ({
        id: l.id,
        qty_counted: l.qty_counted.trim() === '' ? null : Number(l.qty_counted),
        variance_reason: l.variance_reason || null,
        audit_notes: l.audit_notes || null,
      })),
    })
    setSavingDraft(false)
    if (!res.success) {
      setBannerMsg({ type: 'error', text: res.error || 'Gagal menyimpan hitungan fisik' })
      return
    }
    setBannerMsg({
      type: 'success',
      text: submitForApproval
        ? `Tahap 1 selesai! ${activeDetail.opname_number} siap untuk Penyesuaian Stok (Tahap 2).`
        : `Draft hitungan ${activeDetail.opname_number} tersimpan (stok sistem belum berubah).`,
    })
    router.refresh()
    await openSessionDetail(activeDetail.id)
  }

  const handlePostAdjustment = async () => {
    if (!activeDetail) return
    setPosting(true)
    setBannerMsg(null)
    // Persist latest unsaved edits first before posting
    const saveRes = await saveOpnameCounts({
      opname_id: activeDetail.id,
      submit_for_approval: false,
      notes: activeDetail.notes || '',
      lines: activeDetail.lines.map((l) => ({
        id: l.id,
        qty_counted: l.qty_counted.trim() === '' ? null : Number(l.qty_counted),
        variance_reason: l.variance_reason || null,
        audit_notes: l.audit_notes || null,
      })),
    })
    if (!saveRes.success) {
      setPosting(false)
      setBannerMsg({ type: 'error', text: saveRes.error || 'Gagal menyimpan perubahan sebelum posting' })
      return
    }

    const res = await postStockOpnameAdjustment(activeDetail.id, activeDetail.notes || undefined)
    setPosting(false)
    if (!res.success) {
      setBannerMsg({ type: 'error', text: res.error || 'Gagal posting penyesuaian stok' })
      return
    }
    setBannerMsg({
      type: 'success',
      text: `Tahap 2 selesai! ${activeDetail.opname_number} berhasil diposting ke Stok Sistem & Kartu Stok (${res.adjustedLines ?? 0} batch disesuaikan).`,
    })
    router.refresh()
    await openSessionDetail(activeDetail.id)
  }

  const handleCancelSession = async () => {
    if (!activeDetail) return
    const res = await cancelStockOpname(activeDetail.id, cancelReason)
    if (!res.success) {
      setBannerMsg({ type: 'error', text: res.error || 'Gagal membatalkan sesi opname' })
      return
    }
    setCancelOpen(false)
    setCancelReason('')
    setBannerMsg({ type: 'success', text: `Sesi ${activeDetail.opname_number} dibatalkan.` })
    router.refresh()
    await openSessionDetail(activeDetail.id)
  }

  const isBlindCountingActive = Boolean(activeDetail?.is_blind_count && activeDetail.status === 'COUNTING')
  const isEditable = Boolean(
    activeDetail && (activeDetail.status === 'COUNTING' || activeDetail.status === 'COUNTED')
  )

  const filteredDetailLines = useMemo(() => {
    if (!activeDetail) return []
    return activeDetail.lines.filter((l) => {
      if (detailFilter === 'UNCOUNTED' && l.qty_counted !== '') return false
      if (detailFilter === 'VARIANCE') {
        const c = l.qty_counted === '' ? null : Number(l.qty_counted)
        if (c === null || c - l.qty_system === 0) return false
      }
      if (detailSearch.trim()) {
        const q = detailSearch.toLowerCase()
        const hay = `${l.item_code} ${l.item_name} ${l.bin_code} ${l.batch_number}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [activeDetail, detailFilter, detailSearch])

  const detailStats = useMemo(() => {
    if (!activeDetail) return { total: 0, distinctItems: 0, counted: 0, varianceCount: 0 }
    let counted = 0
    let varianceCount = 0
    const itemSet = new Set<number>()
    for (const l of activeDetail.lines) {
      itemSet.add(l.item_id)
      if (l.qty_counted !== '') {
        counted++
        const v = Number(l.qty_counted) - l.qty_system
        if (!isNaN(v) && v !== 0) varianceCount++
      }
    }
    return { total: activeDetail.lines.length, distinctItems: itemSet.size, counted, varianceCount }
  }, [activeDetail])

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between print:hidden">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <ClipboardCheck className="h-6 w-6 text-emerald-600" />
            Stok Opname 2 Tahap &amp; Daily Cycle Count
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Tahap 1: Hitung Fisik per Batch &amp; ED (Blind Count) · Tahap 2: Posting Penyesuaian ke Kartu Stok
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEditConfig && (
            <Button
              variant="outline"
              onClick={() => {
                setSchedForm({
                  opname_interval_days: schedule.opname_interval_days,
                  cycle_count_enabled: schedule.cycle_count_enabled,
                  cycle_count_schedule: schedule.cycle_count_schedule,
                  cycle_count_blind: schedule.cycle_count_blind,
                })
                setSchedOpen(true)
              }}
            >
              <Settings className="h-4 w-4 mr-1.5" />
              Atur Jadwal
            </Button>
          )}
          {canOperate && (
            <Button
              onClick={() => {
                setNewMode('PERIODIC')
                setNewScope('ALL')
                setNewBlind(schedule.cycle_count_blind)
                setNewNotes('')
                setCreateOpen(true)
              }}
            >
              <Plus className="h-4 w-4 mr-1.5" />
              Buat Sesi Opname
            </Button>
          )}
        </div>
      </div>

      {bannerMsg && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm flex items-center justify-between print:hidden ${
            bannerMsg.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <span className="flex items-center gap-2">
            {bannerMsg.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            )}
            {bannerMsg.text}
          </span>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            className="text-xs underline ml-4"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Schedule & Reminder Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 print:hidden">
        <Card className="border-slate-200">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2">
                <Clock className="h-4 w-4 text-blue-600" />
                Daily Cycle Count Hari Ini ({schedule.today_date})
              </CardTitle>
              <Badge variant={schedule.cycle_count_enabled ? 'default' : 'secondary'}>
                {schedule.cycle_count_enabled
                  ? CYCLE_COUNT_SCHEDULE_OPTIONS.find((o) => o.value === schedule.cycle_count_schedule)?.label
                  : 'Nonaktif'}
              </Badge>
            </div>
            <CardDescription>
              Mode default: {schedule.cycle_count_blind ? 'Blind Count Aktif' : 'Normal (Qty Sistem Tampil)'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {!schedule.cycle_count_enabled ? (
              <p className="text-sm text-slate-500">
                Daily Cycle Count sedang dinonaktifkan di pengaturan jadwal.
              </p>
            ) : (
              schedule.today_slots.map((slot) => (
                <div
                  key={slot.slot}
                  className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2.5"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm text-slate-900">Slot {slot.slot} WIB</span>
                      {getSlotStatusBadge(slot.status)}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {slot.opname_number
                        ? `Dokumen: ${slot.opname_number} (${slot.session_status})`
                        : slot.slot === '09:00'
                        ? 'Otomatis: 15 item keluar terbanyak kemarin.'
                        : 'Otomatis: 10 item slow-moving nilai stok total tertinggi.'}
                    </p>
                  </div>
                  <div>
                    {slot.opname_id ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openSessionDetail(slot.opname_id!)}
                      >
                        {slot.status === 'COMPLETED' ? 'Lihat' : 'Lanjutkan'}
                      </Button>
                    ) : (
                      canOperate && (
                        <Button
                          size="sm"
                          disabled={creating}
                          onClick={() => handleQuickStartCycleCount(slot.slot)}
                        >
                          <Plus className="h-3.5 w-3.5 mr-1" />
                          Mulai {slot.slot}
                        </Button>
                      )
                    )}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card
          className={
            schedule.is_periodic_overdue
              ? 'border-red-300 bg-red-50/30'
              : schedule.is_periodic_due_soon
              ? 'border-amber-300 bg-amber-50/30'
              : 'border-slate-200'
          }
        >
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-emerald-600" />
                Pengingat Stok Opname Berkala
              </CardTitle>
              <Badge
                variant={
                  schedule.is_periodic_overdue
                    ? 'danger'
                    : schedule.is_periodic_due_soon
                    ? 'warning'
                    : 'success'
                }
              >
                Setiap {schedule.opname_interval_days} Hari
              </Badge>
            </div>
            <CardDescription>
              {schedule.last_periodic_opname_at
                ? `Opname berkala terakhir: ${schedule.last_periodic_opname_number} (${format(
                    new Date(schedule.last_periodic_opname_at),
                    'dd MMM yyyy'
                  )})`
                : 'Belum ada riwayat Stok Opname Berkala yang di-posting.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="text-sm">
              {schedule.never_posted_periodic ? (
                <p className="text-amber-800 font-medium">
                  Disarankan segera melakukan Stok Opname Berkala pertama.
                </p>
              ) : schedule.is_periodic_overdue ? (
                <p className="text-red-700 font-semibold">
                  Terlambat {Math.abs(schedule.days_until_due ?? 0)} hari dari jadwal berkala!
                </p>
              ) : (
                <p className="text-slate-700">
                  Jatuh tempo berikutnya dalam{' '}
                  <span className="font-semibold">{schedule.days_until_due} hari</span>.
                </p>
              )}
              {schedule.active_periodic_opname_id && (
                <p className="text-xs text-blue-700 mt-1">
                  Sesi aktif berjalan: {schedule.active_periodic_opname_number}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {schedule.active_periodic_opname_id ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => openSessionDetail(schedule.active_periodic_opname_id!)}
                >
                  Buka Sesi Aktif
                </Button>
              ) : (
                canOperate && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setNewMode('PERIODIC')
                      setNewScope('ALL')
                      setNewBlind(schedule.cycle_count_blind)
                      setNewNotes('Stok Opname Berkala')
                      setCreateOpen(true)
                    }}
                  >
                    <Plus className="h-3.5 w-3.5 mr-1" />
                    Buat Opname Berkala
                  </Button>
                )
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Active Workspace View */}
      {activeDetail && (
        <Card className="border-emerald-200 shadow-sm">
          <CardHeader className="border-b border-slate-100 bg-slate-50/60">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="text-lg">{activeDetail.opname_number}</CardTitle>
                  {getStatusBadge(activeDetail.status)}
                  <Badge variant="outline">
                    {activeDetail.count_mode === 'CYCLE_COUNT'
                      ? `Daily Cycle Count (${activeDetail.schedule_slot || 'Harian'})`
                      : 'Stok Opname Berkala'}
                  </Badge>
                  {activeDetail.is_blind_count ? (
                    <Badge className="bg-slate-800 text-white flex items-center gap-1">
                      <EyeOff className="h-3 w-3" /> Blind Count
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="flex items-center gap-1">
                      <Eye className="h-3 w-3" /> Normal
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Dibuat oleh {activeDetail.created_by} · {detailStats.distinctItems} item ·{' '}
                  {detailStats.counted}/{detailStats.total} batch dihitung
                  {!isBlindCountingActive && ` · Selisih: ${detailStats.varianceCount} batch`}
                  {activeDetail.posted_by &&
                    ` · Diposting oleh ${activeDetail.posted_by} (${format(
                      new Date(activeDetail.posted_at!),
                      'dd/MM/yyyy HH:mm'
                    )})`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const rows = activeDetail.lines.map((l) => {
                      const countedVal = l.qty_counted === '' ? '' : Number(l.qty_counted)
                      const varianceVal =
                        isBlindCountingActive || countedVal === ''
                          ? ''
                          : Number(countedVal) - l.qty_system
                      return {
                        No_Sesi: activeDetail.opname_number,
                        Lokasi_Rak: l.bin_code,
                        Kode_Item: l.item_code,
                        Nama_Barang: l.item_name,
                        No_Batch: l.batch_number,
                        Expired_Date: format(new Date(l.expired_date), 'yyyy-MM-dd'),
                        Qty_Sistem: isBlindCountingActive ? '(Blind)' : l.qty_system,
                        Qty_Hitung: countedVal,
                        Selisih: varianceVal,
                        UOM: l.uom,
                        Alasan_Selisih: l.variance_reason || '',
                        Catatan_Audit: l.audit_notes || '',
                      }
                    })
                    exportSheetWithHeaders(
                      rows,
                      [
                        'No_Sesi',
                        'Lokasi_Rak',
                        'Kode_Item',
                        'Nama_Barang',
                        'No_Batch',
                        'Expired_Date',
                        'Qty_Sistem',
                        'Qty_Hitung',
                        'Selisih',
                        'UOM',
                        'Alasan_Selisih',
                        'Catatan_Audit',
                      ],
                      'Stok_Opname',
                      `opname_${activeDetail.opname_number.toLowerCase()}`
                    )
                  }}
                >
                  <Download className="h-3.5 w-3.5 mr-1" />
                  Export Excel
                </Button>
                <Button variant="outline" size="sm" onClick={() => window.print()}>
                  <Printer className="h-3.5 w-3.5 mr-1" />
                  Cetak Lembar Hitung
                </Button>
                {isEditable && canOperate && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={savingDraft || posting}
                      onClick={() => handleSaveCounts(false)}
                    >
                      <Save className="h-3.5 w-3.5 mr-1" />
                      {savingDraft ? 'Menyimpan...' : 'Simpan Draft'}
                    </Button>
                    {activeDetail.status === 'COUNTING' && (
                      <Button
                        size="sm"
                        className="bg-blue-600 hover:bg-blue-700 text-white"
                        disabled={savingDraft || posting}
                        onClick={() => handleSaveCounts(true)}
                      >
                        <Send className="h-3.5 w-3.5 mr-1" />
                        Selesai Hitung (Ajukan Tahap 2)
                      </Button>
                    )}
                  </>
                )}
                {isEditable && canApprove && (
                  <Button
                    size="sm"
                    className="bg-emerald-600 hover:bg-emerald-700 text-white"
                    disabled={savingDraft || posting}
                    onClick={handlePostAdjustment}
                  >
                    <ShieldCheck className="h-3.5 w-3.5 mr-1" />
                    {posting ? 'Memposting...' : 'Posting Penyesuaian ke Kartu Stok'}
                  </Button>
                )}
                {isEditable && canOperate && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-red-600 border-red-200 hover:bg-red-50"
                    onClick={() => setCancelOpen(true)}
                  >
                    <XCircle className="h-3.5 w-3.5 mr-1" />
                    Batalkan
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => setActiveDetail(null)}>
                  Tutup
                </Button>
              </div>
            </div>

            {isBlindCountingActive && (
              <div className="mt-3 rounded-md border border-slate-300 bg-slate-800 text-slate-100 px-3 py-2 text-xs flex items-center gap-2 print:hidden">
                <EyeOff className="h-4 w-4 text-amber-300 shrink-0" />
                <span>
                  <strong>Mode Blind Count Aktif (Tahap 1):</strong> Jumlah stok sistem dan selisih
                  disembunyikan selama proses hitung fisik. Klik{' '}
                  <strong>Selesai Hitung (Ajukan Tahap 2)</strong> untuk membuka rekonsiliasi selisih.
                </span>
              </div>
            )}
          </CardHeader>

          <CardContent className="pt-4 space-y-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between print:hidden">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-64">
                  <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                  <Input
                    placeholder="Cari kode, nama obat, rak, batch..."
                    value={detailSearch}
                    onChange={(e) => setDetailSearch(e.target.value)}
                    className="pl-8 h-8 text-xs"
                  />
                </div>
                <select
                  className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs"
                  value={detailFilter}
                  onChange={(e) => setDetailFilter(e.target.value as 'ALL' | 'VARIANCE' | 'UNCOUNTED')}
                >
                  <option value="ALL">Semua Batch ({activeDetail.lines.length})</option>
                  <option value="UNCOUNTED">Belum Dihitung</option>
                  {!isBlindCountingActive && <option value="VARIANCE">Hanya yang Berselisih</option>}
                </select>
              </div>

              {isEditable && !isBlindCountingActive && (
                <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5">
                  <span className="text-[11px] font-medium text-slate-600">Isi cepat selisih:</span>
                  <select
                    className="h-7 rounded border border-slate-300 bg-white px-2 text-[11px]"
                    value={bulkReason}
                    onChange={(e) => setBulkReason(e.target.value)}
                  >
                    {OPNAME_VARIANCE_REASONS.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                  <Input
                    placeholder="Catatan audit default..."
                    value={bulkAuditNote}
                    onChange={(e) => setBulkAuditNote(e.target.value)}
                    className="h-7 w-44 text-[11px]"
                  />
                  <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]" onClick={handleApplyBulkVarianceNotes}>
                    Terapkan ke Selisih
                  </Button>
                </div>
              )}
            </div>

            <div className="rounded-md border border-slate-200 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[100px]">Bin / Rak</TableHead>
                    <TableHead>Item Obat / Alkes</TableHead>
                    <TableHead>Batch &amp; ED</TableHead>
                    {!isBlindCountingActive && <TableHead className="text-right">Stok Sistem</TableHead>}
                    <TableHead className="w-[120px]">Qty Fisik</TableHead>
                    {!isBlindCountingActive && <TableHead className="text-right">Selisih</TableHead>}
                    <TableHead className="w-[210px]">Penyebab Selisih (Wajib jika beda)</TableHead>
                    <TableHead className="w-[220px]">Catatan Audit</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredDetailLines.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={isBlindCountingActive ? 6 : 8} className="text-center text-sm text-slate-500 py-8">
                        Tidak ada baris batch yang sesuai filter.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredDetailLines.map((line) => {
                      const countedNum = line.qty_counted.trim() === '' ? null : Number(line.qty_counted)
                      const variance = countedNum !== null && !isNaN(countedNum) ? countedNum - line.qty_system : null
                      const hasVariance = variance !== null && variance !== 0
                      return (
                        <TableRow key={line.id} className={hasVariance && !isBlindCountingActive ? 'bg-amber-50/40' : ''}>
                          <TableCell className="font-mono text-xs font-medium">{line.bin_code}</TableCell>
                          <TableCell>
                            <div className="font-medium text-xs text-slate-900">{line.item_name}</div>
                            <div className="text-[11px] text-slate-500">
                              {line.item_code} · {line.uom}
                              {line.qty_reserved > 0 ? ` · Reserved DO: ${line.qty_reserved}` : ''}
                            </div>
                          </TableCell>
                          <TableCell className="text-xs">
                            <div className="font-mono">{line.batch_number}</div>
                            <div className="text-[11px] text-slate-500">
                              ED: {format(new Date(line.expired_date), 'dd/MM/yyyy')}
                            </div>
                          </TableCell>
                          {!isBlindCountingActive && (
                            <TableCell className="text-right font-mono text-xs font-semibold">
                              {line.qty_system}
                            </TableCell>
                          )}
                          <TableCell>
                            <Input
                              type="number"
                              min={0}
                              step={1}
                              disabled={!isEditable || !canOperate}
                              placeholder="Hitung..."
                              value={line.qty_counted}
                              onChange={(e) => updateLine(line.id, { qty_counted: e.target.value })}
                              className="h-8 text-xs font-mono"
                            />
                          </TableCell>
                          {!isBlindCountingActive && (
                            <TableCell className="text-right font-mono text-xs">
                              {variance === null ? (
                                <span className="text-slate-400">-</span>
                              ) : variance === 0 ? (
                                <Badge variant="success" className="text-[10px]">0</Badge>
                              ) : variance > 0 ? (
                                <Badge className="bg-blue-100 text-blue-800 text-[10px]">+{variance}</Badge>
                              ) : (
                                <Badge variant="danger" className="text-[10px]">{variance}</Badge>
                              )}
                            </TableCell>
                          )}
                          <TableCell>
                            <select
                              disabled={!isEditable || !canOperate}
                              className={`h-8 w-full rounded-md border px-2 text-xs bg-white ${
                                hasVariance && !isBlindCountingActive && !line.variance_reason
                                  ? 'border-red-400 bg-red-50/40'
                                  : 'border-slate-300'
                              }`}
                              value={line.variance_reason}
                              onChange={(e) => updateLine(line.id, { variance_reason: e.target.value })}
                            >
                              <option value="">-- Pilih Penyebab --</option>
                              {OPNAME_VARIANCE_REASONS.map((r) => (
                                <option key={r.value} value={r.value}>
                                  {r.label}
                                </option>
                              ))}
                            </select>
                          </TableCell>
                          <TableCell>
                            <Input
                              disabled={!isEditable || !canOperate}
                              placeholder={hasVariance ? 'Wajib isi catatan...' : 'Catatan opsional'}
                              value={line.audit_notes}
                              onChange={(e) => updateLine(line.id, { audit_notes: e.target.value })}
                              className={`h-8 text-xs ${
                                hasVariance && !isBlindCountingActive && !line.audit_notes.trim()
                                  ? 'border-red-400 bg-red-50/40'
                                  : ''
                              }`}
                            />
                          </TableCell>
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Sessions History Table */}
      <Card className="print:hidden">
        <CardHeader className="pb-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="text-base">Riwayat Sesi Stok Opname &amp; Cycle Count</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                placeholder="Cari nomor sesi / catatan..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="h-8 w-56 text-xs"
              />
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                onClick={() => router.refresh()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
              <PageSizeSelect id="opname-page-size" value={opnamePag.pageSize} onChange={opnamePag.setPageSize} />
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 pt-2">
            {[
              { key: 'ALL', label: 'Semua' },
              { key: 'CYCLE_COUNT', label: 'Daily Cycle Count' },
              { key: 'PERIODIC', label: 'Opname Berkala' },
              { key: 'COUNTING', label: 'Tahap 1 (Counting)' },
              { key: 'COUNTED', label: 'Tahap 2 (Siap Posting)' },
              { key: 'POSTED', label: 'Posted' },
            ].map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setFilterTab(t.key)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  filterTab === t.key
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border border-slate-200 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>No. Sesi</TableHead>
                  <TableHead>Jenis &amp; Jadwal</TableHead>
                  <TableHead>Cakupan</TableHead>
                  <TableHead>Mode</TableHead>
                  <TableHead>Progres Batch</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Pelaksana</TableHead>
                  <TableHead className="text-center">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {opnamePag.paginatedItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center text-sm text-slate-500 py-8">
                      Belum ada sesi stok opname atau cycle count.
                    </TableCell>
                  </TableRow>
                ) : (
                  opnamePag.paginatedItems.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="font-mono text-xs font-semibold">
                        {s.opname_number}
                        <div className="text-[11px] font-normal text-slate-500">
                          {format(new Date(s.createdAt), 'dd/MM/yyyy HH:mm')}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">
                        {s.count_mode === 'CYCLE_COUNT' ? (
                          <span className="font-medium text-blue-700">
                            Daily Cycle Count {s.schedule_slot ? `(${s.schedule_slot})` : ''}
                          </span>
                        ) : (
                          <span className="font-medium text-emerald-700">Opname Berkala</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">
                        {s.scope_type === 'ALL'
                          ? 'Semua Batch Aktif'
                          : s.scope_type === 'ZONE'
                          ? `Zona ${s.scope_zone_code}`
                          : 'Item Terpilih'}
                      </TableCell>
                      <TableCell className="text-xs">
                        {s.is_blind_count ? (
                          <Badge variant="outline" className="text-[10px]">Blind Count</Badge>
                        ) : (
                          <Badge variant="secondary" className="text-[10px]">Normal</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">
                        <div>{s.distinct_items} item · {s.counted_lines}/{s.total_lines} batch</div>
                        {!(s.is_blind_count && s.status === 'COUNTING') && s.variance_lines > 0 && (
                          <span className="text-amber-700 font-medium">
                            ({s.variance_lines} selisih)
                          </span>
                        )}
                      </TableCell>
                      <TableCell>{getStatusBadge(s.status)}</TableCell>
                      <TableCell className="text-xs text-slate-600">
                        <div>Buat: {s.created_by}</div>
                        {s.posted_by && <div className="text-[11px] text-emerald-700">Post: {s.posted_by}</div>}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={detailLoading}
                          onClick={() => openSessionDetail(s.id)}
                        >
                          {s.status === 'POSTED' || s.status === 'CANCELLED' ? 'Detail' : 'Buka / Hitung'}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          <TablePaginationFooter
            totalItems={opnamePag.totalItems}
            pageSize={opnamePag.pageSize}
            currentPage={opnamePag.currentPage}
            onPageChange={opnamePag.setCurrentPage}
            itemLabel="sesi"
          />
        </CardContent>
      </Card>

      {/* Create Session Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Buat Sesi Stok Opname / Cycle Count</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateSession} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Jenis Sesi</Label>
                <select
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                  value={newMode}
                  onChange={(e) => {
                    const m = e.target.value as 'PERIODIC' | 'CYCLE_COUNT'
                    setNewMode(m)
                    if (m === 'CYCLE_COUNT') setNewScope('AUTO')
                    else if (newScope === 'AUTO') setNewScope('ALL')
                  }}
                >
                  <option value="PERIODIC">Stok Opname Berkala</option>
                  <option value="CYCLE_COUNT">Daily Cycle Count</option>
                </select>
              </div>
              {newMode === 'CYCLE_COUNT' && (
                <div>
                  <Label>Slot Waktu Harian</Label>
                  <select
                    className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                    value={newSlot}
                    onChange={(e) => setNewSlot(e.target.value as '09:00' | '18:00')}
                  >
                    <option value="09:00">09:00 WIB (Pagi)</option>
                    <option value="18:00">18:00 WIB (Sore)</option>
                  </select>
                </div>
              )}
            </div>

            <div>
              <Label>Cakupan Batch</Label>
              <select
                className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                value={newScope}
                onChange={(e) => setNewScope(e.target.value as 'ALL' | 'ZONE' | 'ITEMS' | 'AUTO')}
              >
                {newMode === 'CYCLE_COUNT' && (
                  <option value="AUTO">
                    {newSlot === '09:00'
                      ? 'Otomatis Pagi (15 item keluar terbanyak kemarin)'
                      : 'Otomatis Sore (10 item slow-moving nilai tertinggi)'}
                  </option>
                )}
                <option value="ALL">Semua Batch Stok Aktif (Qty &gt; 0)</option>
                <option value="ZONE">Per Zona Gudang</option>
                <option value="ITEMS">Item Terpilih</option>
              </select>
            </div>

            {newScope === 'ZONE' && (
              <div>
                <Label>Pilih Zona</Label>
                <select
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                  value={newZone}
                  onChange={(e) => setNewZone(e.target.value)}
                >
                  {zones.map((z) => (
                    <option key={z.zone_code} value={z.zone_code}>
                      {z.zone_code} — {z.zone_name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {newScope === 'ITEMS' && (
              <div className="space-y-2">
                <Label>Pilih Item ({newSelectedItems.length} dipilih)</Label>
                <Input
                  placeholder="Filter nama / kode item..."
                  value={itemPickerSearch}
                  onChange={(e) => setItemPickerSearch(e.target.value)}
                  className="h-8 text-xs"
                />
                <div className="max-h-40 overflow-y-auto rounded-md border border-slate-200 p-2 space-y-1">
                  {items
                    .filter((it) => {
                      if (!itemPickerSearch.trim()) return true
                      const q = itemPickerSearch.toLowerCase()
                      return `${it.item_code} ${it.item_name}`.toLowerCase().includes(q)
                    })
                    .map((it) => {
                      const checked = newSelectedItems.includes(it.id)
                      return (
                        <label key={it.id} className="flex items-center gap-2 text-xs py-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setNewSelectedItems((prev) =>
                                checked ? prev.filter((id) => id !== it.id) : [...prev, it.id]
                              )
                            }
                          />
                          <span className="font-mono text-slate-500">{it.item_code}</span>
                          <span className="text-slate-800">{it.item_name}</span>
                        </label>
                      )
                    })}
                </div>
              </div>
            )}

            <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={newBlind}
                onChange={(e) => setNewBlind(e.target.checked)}
                className="mt-0.5"
              />
              <div className="text-xs">
                <div className="font-semibold text-slate-800">Aktifkan Blind Count</div>
                <div className="text-slate-500">
                  Sembunyikan jumlah stok sistem selama Tahap 1 Hitung Fisik agar petugas menghitung objektif.
                </div>
              </div>
            </label>

            <div>
              <Label>Catatan Sesi</Label>
              <Input
                placeholder="Misal: Cycle count rak fast moving..."
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                className="mt-1"
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? 'Membuat...' : 'Buat Sesi & Mulai Hitung'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Schedule Settings Dialog */}
      <Dialog open={schedOpen} onOpenChange={setSchedOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Atur Jadwal Stok Opname &amp; Daily Cycle Count</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveSchedule} className="space-y-4">
            <div>
              <Label htmlFor="opname_interval_days">Interval Stok Opname Berkala (Hari)</Label>
              <Input
                id="opname_interval_days"
                type="number"
                min={1}
                max={365}
                value={schedForm.opname_interval_days}
                onChange={(e) =>
                  setSchedForm((p) => ({ ...p, opname_interval_days: Number(e.target.value) || 14 }))
                }
                className="mt-1"
              />
              <p className="text-[11px] text-slate-500 mt-1">Default: setiap 14 hari.</p>
            </div>

            <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={schedForm.cycle_count_enabled}
                onChange={(e) =>
                  setSchedForm((p) => ({ ...p, cycle_count_enabled: e.target.checked }))
                }
              />
              <div className="text-xs">
                <div className="font-semibold text-slate-800">Aktifkan Daily Cycle Count</div>
                <div className="text-slate-500">Pengingat hitung harian di Dashboard &amp; halaman Opname.</div>
              </div>
            </label>

            {schedForm.cycle_count_enabled && (
              <div>
                <Label>Frekuensi &amp; Jam Cycle Count Harian</Label>
                <select
                  className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                  value={schedForm.cycle_count_schedule}
                  onChange={(e) =>
                    setSchedForm((p) => ({
                      ...p,
                      cycle_count_schedule: e.target.value as CycleCountSchedule,
                    }))
                  }
                >
                  {CYCLE_COUNT_SCHEDULE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={schedForm.cycle_count_blind}
                onChange={(e) =>
                  setSchedForm((p) => ({ ...p, cycle_count_blind: e.target.checked }))
                }
              />
              <div className="text-xs">
                <div className="font-semibold text-slate-800">Default Blind Count</div>
                <div className="text-slate-500">Otomatis aktifkan Blind Count saat membuat Cycle Count / Opname.</div>
              </div>
            </label>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSchedOpen(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={schedSaving}>
                {schedSaving ? 'Menyimpan...' : 'Simpan Jadwal'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Cancel Session Dialog */}
      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Batalkan Sesi {activeDetail?.opname_number}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-xs text-slate-600">
              Pembatalan sesi tidak mengubah stok sistem. Masukkan alasan pembatalan untuk Audit Trail:
            </p>
            <Input
              placeholder="Alasan pembatalan..."
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelOpen(false)}>
              Tutup
            </Button>
            <Button variant="destructive" onClick={handleCancelSession}>
              Batalkan Sesi
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
