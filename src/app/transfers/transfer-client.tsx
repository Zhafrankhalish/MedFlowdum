'use client'

import React, { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { createStockTransfer, approveStockTransfer, rejectStockTransfer } from '@/lib/actions'
import { addMonths, DEFAULT_WAREHOUSE_CONFIG, type WarehouseConfigDTO } from '@/lib/cdob-types'
import ViewTabs, { type ViewMode } from '@/components/view-tabs'
import Code128Barcode from '@/components/code128-barcode'
import SearchableSelect from '@/components/searchable-select'
import { exportSheetWithHeaders } from '@/lib/excel-export'
import { PageSizeSelect, TablePaginationFooter, usePagination } from '@/components/table-pagination'
import { Plus, Search, Printer, Download, ArrowRight, CheckCircle2, AlertCircle, Check, XCircle } from 'lucide-react'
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

interface InventoryBatchOption {
  id: number
  item_id: number
  location_id: number
  batch_number: string
  expired_date: Date
  qty_physical: number
  qty_available: number
  item: MasterItemSimple
  location: LocationSimple
}

interface TransferRecord {
  id: number
  transfer_number: string
  item_id: number
  batch_number: string
  expired_date: Date
  qty: number
  reason: string
  transferred_by: string
  status: string
  approved_by?: string | null
  approved_by_role?: string | null
  approved_at?: Date | null
  rejection_reason?: string | null
  createdAt: Date
  item: MasterItemSimple
  fromLocation: LocationSimple
  toLocation: LocationSimple
}

export default function TransferClient({
  initialTransfers,
  availableBatches,
  locations,
  warehouseConfig = DEFAULT_WAREHOUSE_CONFIG,
  currentUserName,
  currentUserRoleLabel,
  userRoleByName = {},
  canCreateTransfer = true,
  canApproveTransfer = false,
}: {
  initialTransfers: TransferRecord[]
  availableBatches: InventoryBatchOption[]
  locations: LocationSimple[]
  warehouseConfig?: WarehouseConfigDTO
  currentUserName?: string
  currentUserRoleLabel?: string
  userRoleByName?: Record<string, string>
  canCreateTransfer?: boolean
  canApproveTransfer?: boolean
}) {
  const router = useRouter()
  const [transfers, setTransfers] = useState<TransferRecord[]>(initialTransfers)
  useEffect(() => {
    setTransfers(initialTransfers)
  }, [initialTransfers])
  const [search, setSearch] = useState('')
  const [view, setView] = useState<ViewMode>('active')
  const nowDate = new Date()
  const defaultHistoryFrom = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-01`
  const defaultHistoryTo = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(
    nowDate.getDate()
  ).padStart(2, '0')}`
  const [historyFrom, setHistoryFrom] = useState(defaultHistoryFrom)
  const [historyTo, setHistoryTo] = useState(defaultHistoryTo)
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'ALL' | 'APPROVED' | 'REJECTED'>('ALL')
  const [historyReasonFilter, setHistoryReasonFilter] = useState('ALL')
  const [openModal, setOpenModal] = useState(false)
  const [printTransfer, setPrintTransfer] = useState<TransferRecord | null>(null)

  // Transfer Form State
  const [selectedBatchIndex, setSelectedBatchIndex] = useState<number>(0)
  const [toLocationId, setToLocationId] = useState<number>(locations[0]?.id || 1)
  const [qty, setQty] = useState<number>(10)
  const [reason, setReason] = useState('QC Release from Quarantine')
  const [transferredBy, setTransferredBy] = useState(currentUserName || 'Petugas Mutasi / Apoteker')

  const [loading, setLoading] = useState(false)
  const [actionLoadingId, setActionLoadingId] = useState<number | null>(null)
  const [rejectTarget, setRejectTarget] = useState<TransferRecord | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const pendingQtyByBatchKey = new Map<string, number>()
  for (const t of transfers) {
    if (t.status === 'PENDING_APPROVAL') {
      const k = `${t.item_id}:${t.fromLocation.id}:${t.batch_number}`
      pendingQtyByBatchKey.set(k, (pendingQtyByBatchKey.get(k) || 0) + t.qty)
    }
  }

  const getMaxRequestable = (b?: InventoryBatchOption) => {
    if (!b) return 0
    const pending = pendingQtyByBatchKey.get(`${b.item_id}:${b.location_id}:${b.batch_number}`) || 0
    return Math.max(0, b.qty_available - pending)
  }

  const activeBatch = availableBatches[selectedBatchIndex]
  const activePendingQty = activeBatch
    ? pendingQtyByBatchKey.get(`${activeBatch.item_id}:${activeBatch.location_id}:${activeBatch.batch_number}`) || 0
    : 0
  const maxRequestableQty = getMaxRequestable(activeBatch)

  const targetLoc = locations.find((l) => l.id === toLocationId)
  const todayStart = new Date()
  todayStart.setHours(0, 0, 0, 0)
  const minEdLimit = addMonths(todayStart, warehouseConfig.min_ed_months_receive)
  const activeBatchEd = activeBatch ? new Date(activeBatch.expired_date) : null
  if (activeBatchEd) activeBatchEd.setHours(0, 0, 0, 0)
  const isExpiredBatch = Boolean(activeBatchEd && activeBatchEd <= todayStart)
  const isShortEdBatch = Boolean(activeBatchEd && !isExpiredBatch && activeBatchEd < minEdLimit)
  const edGuardWarning =
    (isExpiredBatch || isShortEdBatch) && targetLoc?.is_salable
      ? isExpiredBatch
        ? `Batch sudah kadaluarsa — tidak boleh dimutasi ke rak Salable (${targetLoc.bin_code})!`
        : `ED < ${warehouseConfig.min_ed_months_receive} bulan — ${
            warehouseConfig.block_short_ed_receive
              ? `DIBLOKIR masuk rak Salable (${targetLoc.bin_code})!`
              : `Peringatan ED Pendek pada rak Salable (${targetLoc.bin_code}).`
          }`
      : null

  const handleOpenModal = () => {
    setErrorMsg(null)
    setSuccessMsg(null)
    if (availableBatches.length > 0) {
      setSelectedBatchIndex(0)
      const firstBatch = availableBatches[0]
      // Pick first destination location that is different from source
      const diffLoc = locations.find((l) => l.id !== firstBatch.location_id)
      if (diffLoc) setToLocationId(diffLoc.id)
      const reqCap = getMaxRequestable(firstBatch)
      setQty(reqCap > 0 ? Math.min(10, reqCap) : 1)
    }
    setOpenModal(true)
  }

  const handleBatchSelectChange = (idx: number) => {
    setSelectedBatchIndex(idx)
    const b = availableBatches[idx]
    if (b) {
      // Suggest reason based on source/dest
      if (b.location.zone_code === '27') {
        setReason('QC Release from Quarantine')
      } else if (new Date(b.expired_date) <= new Date()) {
        setReason('Expired Segregation')
      }
      const reqCap = getMaxRequestable(b)
      setQty(reqCap > 0 ? Math.min(qty || 1, reqCap) : 1)
    }
  }

  const handleExecuteTransfer = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeBatch) return
    setLoading(true)
    setErrorMsg(null)
    setSuccessMsg(null)

    if (activeBatch.location_id === toLocationId) {
      setErrorMsg('Lokasi asal dan lokasi tujuan tidak boleh sama!')
      setLoading(false)
      return
    }

    if (qty > maxRequestableQty) {
      setErrorMsg(
        `Jumlah melebihi sisa yang dapat diajukan (${maxRequestableQty} dari stok ${activeBatch.qty_available}, pending approval ${activePendingQty})!`
      )
      setLoading(false)
      return
    }

    const res = await createStockTransfer({
      item_id: activeBatch.item_id,
      batch_number: activeBatch.batch_number,
      expired_date: new Date(activeBatch.expired_date).toISOString().split('T')[0],
      from_location_id: activeBatch.location_id,
      to_location_id: toLocationId,
      qty,
      reason,
      transferred_by: transferredBy,
    })

    if (res.success && res.data) {
      setSuccessMsg(`Pengajuan mutasi ${res.data.transfer_number} berhasil dibuat & menunggu approval!`)
      setOpenModal(false)
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal memproses mutasi stok')
    }
    setLoading(false)
  }

  const handleApproveTransfer = async (t: TransferRecord) => {
    const prevSnapshot = transfers
    setActionLoadingId(t.id)
    setErrorMsg(null)
    setSuccessMsg(null)
    setTransfers((curr) =>
      curr.map((row) =>
        row.id === t.id
          ? {
              ...row,
              status: 'APPROVED',
              approved_by: currentUserName || row.approved_by,
              approved_by_role: currentUserRoleLabel || row.approved_by_role,
              approved_at: new Date(),
            }
          : row
      )
    )
    const res = await approveStockTransfer(t.id)
    if (res.success) {
      setSuccessMsg(`Mutasi ${t.transfer_number} disetujui & stok berhasil dipindahkan!`)
      router.refresh()
    } else {
      setTransfers(prevSnapshot)
      setErrorMsg(res.error || 'Gagal menyetujui mutasi')
    }
    setActionLoadingId(null)
  }

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!rejectTarget) return
    const target = rejectTarget
    const reasonText = rejectReason
    const prevSnapshot = transfers
    setActionLoadingId(target.id)
    setErrorMsg(null)
    setSuccessMsg(null)
    setTransfers((curr) =>
      curr.map((row) =>
        row.id === target.id
          ? {
              ...row,
              status: 'REJECTED',
              rejection_reason: reasonText,
              approved_by: currentUserName || row.approved_by,
              approved_at: new Date(),
            }
          : row
      )
    )
    const res = await rejectStockTransfer(target.id, reasonText)
    if (res.success) {
      setSuccessMsg(`Mutasi ${target.transfer_number} ditolak.`)
      setRejectTarget(null)
      setRejectReason('')
      router.refresh()
    } else {
      setTransfers(prevSnapshot)
      setErrorMsg(res.error || 'Gagal menolak mutasi')
    }
    setActionLoadingId(null)
  }

  const handlePrint = (t: TransferRecord) => {
    setPrintTransfer(t)
    setTimeout(() => {
      window.print()
    }, 200)
  }

  const historyReasons = Array.from(
    new Set(transfers.map((t) => t.reason.trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b))

  const activeCount = transfers.filter((t) => t.status === 'PENDING_APPROVAL').length
  const historyCount = transfers.filter((t) => {
    if (t.status === 'PENDING_APPROVAL') return false
    const trfDay = format(new Date(t.createdAt), 'yyyy-MM-dd')
    if (historyFrom && trfDay < historyFrom) return false
    if (historyTo && trfDay > historyTo) return false
    return true
  }).length

  const filteredTransfers = transfers.filter((t) => {
    if (view === 'active') {
      if (t.status !== 'PENDING_APPROVAL') return false
    } else {
      if (t.status === 'PENDING_APPROVAL') return false
      if (historyStatusFilter !== 'ALL' && t.status !== historyStatusFilter) return false
      if (historyReasonFilter !== 'ALL' && t.reason.trim() !== historyReasonFilter) return false
      const trfDay = format(new Date(t.createdAt), 'yyyy-MM-dd')
      if (historyFrom && trfDay < historyFrom) return false
      if (historyTo && trfDay > historyTo) return false
    }
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (
      t.transfer_number.toLowerCase().includes(q) ||
      t.item.item_name.toLowerCase().includes(q) ||
      t.batch_number.toLowerCase().includes(q) ||
      t.fromLocation.bin_code.toLowerCase().includes(q) ||
      t.toLocation.bin_code.toLowerCase().includes(q) ||
      t.reason.toLowerCase().includes(q)
    )
  })

  const trfPag = usePagination(filteredTransfers, 10)

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto print:p-0 print:space-y-0 print:max-w-none">
      <div className="no-print flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Mutasi Ruangan & Rak (Storage Relocation)
          </h1>
          <p className="text-sm text-slate-500">
            Pindahkan stok antar ruangan & rak: Rilis Karantina (27-A → 01-A/03-A), Pemisahan Kedaluwarsa (→ 25-A), atau Retur (→ 23-A).
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            onClick={() => {
              const rows = filteredTransfers.map((t) => ({
                No_Mutasi: t.transfer_number,
                Tanggal: format(new Date(t.createdAt), 'yyyy-MM-dd HH:mm'),
                Status: t.status,
                Kode_Item: t.item.item_code,
                Nama_Barang: t.item.item_name,
                No_Batch: t.batch_number,
                Expired_Date: format(new Date(t.expired_date), 'yyyy-MM-dd'),
                Dari_Rak: t.fromLocation.bin_code,
                Ke_Rak: t.toLocation.bin_code,
                Qty: t.qty,
                UOM: t.item.uom,
                Alasan: t.reason,
                Petugas: t.transferred_by,
              }))
              exportSheetWithHeaders(
                rows,
                ['No_Mutasi', 'Tanggal', 'Status', 'Kode_Item', 'Nama_Barang', 'No_Batch', 'Expired_Date', 'Dari_Rak', 'Ke_Rak', 'Qty', 'UOM', 'Alasan', 'Petugas'],
                'Mutasi_Stok',
                'mutasi_stok',
                view
              )
            }}
            className="flex items-center gap-2 text-xs whitespace-nowrap"
          >
            <Download className="h-4 w-4" /> Export Excel
          </Button>
          {canCreateTransfer && (
            <Button
              onClick={handleOpenModal}
              disabled={availableBatches.length === 0}
              className="flex items-center gap-2 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" /> Buat Mutasi Ruangan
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
            placeholder="Cari No. Transfer, Batch, Rak..."
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {view === 'history' && (
          <>
            <select
              aria-label="Filter Status History Mutasi"
              className="border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-10"
              value={historyStatusFilter}
              onChange={(e) =>
                setHistoryStatusFilter(e.target.value as 'ALL' | 'APPROVED' | 'REJECTED')
              }
            >
              <option value="ALL">Semua Status</option>
              <option value="APPROVED">Disetujui (APPROVED)</option>
              <option value="REJECTED">Ditolak (REJECTED)</option>
            </select>
            <select
              aria-label="Filter Alasan History Mutasi"
              className="border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-10"
              value={historyReasonFilter}
              onChange={(e) => setHistoryReasonFilter(e.target.value)}
            >
              <option value="ALL">Semua Alasan</option>
              {historyReasons.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-slate-500">Dari</span>
              <input
                type="date"
                aria-label="History Mutasi Dari Tanggal"
                value={historyFrom}
                onChange={(e) => setHistoryFrom(e.target.value)}
                className="h-10 rounded-md border border-slate-300 bg-white px-2 text-xs"
              />
              <span className="text-slate-500">s.d.</span>
              <input
                type="date"
                aria-label="History Mutasi Sampai Tanggal"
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
        activeLabel="Active (Menunggu Approval)"
        historyLabel="History (Disetujui / Ditolak)"
      />

      {/* TABLE DAFTAR MUTASI */}
      <Card className="no-print">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base">
            {view === 'active'
              ? `Pengajuan Mutasi Menunggu Approval (${filteredTransfers.length})`
              : `History Mutasi Antar Ruangan (${filteredTransfers.length})`}
          </CardTitle>
          <PageSizeSelect id="transfer-page-size" value={trfPag.pageSize} onChange={trfPag.setPageSize} />
        </CardHeader>
        <CardContent>
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nomor Mutasi</TableHead>
                  <TableHead>Nama Obat</TableHead>
                  <TableHead>No. Batch & ED</TableHead>
                  <TableHead className="text-center">Dari Rak</TableHead>
                  <TableHead className="text-center"></TableHead>
                  <TableHead className="text-center">Ke Rak</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead>Alasan Mutasi</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-center">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {trfPag.paginatedItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={10} className="text-center py-6 text-slate-400">
                      Belum ada mutasi stok tercatat
                    </TableCell>
                  </TableRow>
                ) : (
                  trfPag.paginatedItems.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell className="font-bold text-blue-600 font-mono text-xs">
                        {t.transfer_number}
                      </TableCell>
                      <TableCell className="text-xs font-semibold">{t.item.item_name}</TableCell>
                      <TableCell className="text-xs font-mono">
                        <div>{t.batch_number}</div>
                        <div className="text-[10px] text-slate-400">
                          ED: {format(new Date(t.expired_date), 'dd/MM/yyyy')}
                        </div>
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge variant="outline" className="font-mono">
                          {t.fromLocation.bin_code}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-center text-slate-400">
                        <ArrowRight className="h-3.5 w-3.5 mx-auto" />
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge
                          variant={t.toLocation.is_salable ? 'success' : 'danger'}
                          className="font-mono"
                        >
                          {t.toLocation.bin_code}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono font-bold text-xs">
                        {t.qty} {t.item.uom}
                      </TableCell>
                      <TableCell className="text-xs text-slate-600">
                        <div>{t.reason}</div>
                        {t.status === 'REJECTED' && t.rejection_reason && (
                          <div className="text-[11px] text-rose-600 mt-0.5">
                            Ditolak: {t.rejection_reason}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">
                        {t.status === 'PENDING_APPROVAL' ? (
                          <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">
                            Menunggu Approval
                          </Badge>
                        ) : t.status === 'REJECTED' ? (
                          <div>
                            <Badge variant="danger">Ditolak</Badge>
                            {t.approved_by && (
                              <div className="text-[10px] text-slate-500 mt-0.5">
                                {t.approved_by}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div>
                            <Badge variant="success">Disetujui</Badge>
                            {t.approved_by && (
                              <div className="text-[10px] text-slate-500 mt-0.5">
                                {t.approved_by}
                              </div>
                            )}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {t.status === 'PENDING_APPROVAL' && canApproveTransfer && (
                            <>
                              <Button
                                size="sm"
                                onClick={() => handleApproveTransfer(t)}
                                disabled={actionLoadingId === t.id}
                                className="h-8 gap-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                              >
                                <Check className="h-3.5 w-3.5" /> Setujui
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  setRejectTarget(t)
                                  setRejectReason('')
                                }}
                                disabled={actionLoadingId === t.id}
                                className="h-8 gap-1 text-rose-600 border-rose-200 hover:bg-rose-50"
                              >
                                <XCircle className="h-3.5 w-3.5" /> Tolak
                              </Button>
                            </>
                          )}
                          {t.status !== 'PENDING_APPROVAL' && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handlePrint(t)}
                              className="h-8 gap-1.5"
                            >
                              <Printer className="h-3.5 w-3.5" /> Cetak Slip
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          <TablePaginationFooter
            totalItems={trfPag.totalItems}
            pageSize={trfPag.pageSize}
            currentPage={trfPag.currentPage}
            onPageChange={trfPag.setCurrentPage}
            itemLabel="mutasi"
          />
        </CardContent>
      </Card>

      {/* MODAL BUAT MUTASI */}
      <Dialog open={openModal} onOpenChange={setOpenModal}>
        <DialogContent className="max-w-xl" onClose={() => setOpenModal(false)}>
          <form onSubmit={handleExecuteTransfer}>
            <DialogHeader>
              <DialogTitle>Buat Mutasi Barang Antar Ruangan / Rak</DialogTitle>
            </DialogHeader>

            <div className="space-y-4 py-2">
              <div>
                <Label htmlFor="source_batch">Pilih Batch &amp; Lokasi Asal (Stok Tersedia)</Label>
                <SearchableSelect
                  className="mt-1 py-2"
                  ariaLabel="Pilih Batch dan Lokasi Asal"
                  value={String(selectedBatchIndex)}
                  onChange={(val) => handleBatchSelectChange(Number(val))}
                  placeholder="Cari kode bin, nama item, atau batch..."
                  searchPlaceholder="Ketik rak/bin, nama barang, atau no. batch..."
                  options={availableBatches.map((b, idx) => ({
                    value: String(idx),
                    label: `[${b.location.bin_code}] ${b.item.item_name} | Batch: ${b.batch_number}`,
                    sublabel: `Tersedia: ${b.qty_available} ${b.item.uom} • ED: ${format(new Date(b.expired_date), 'dd/MM/yyyy')}`,
                    searchText: `${b.location.bin_code} ${b.item.item_code} ${b.item.item_name} ${b.batch_number}`,
                  }))}
                />
              </div>

              {activeBatch && (
                <div className="bg-slate-50 p-3 rounded-md border text-xs grid grid-cols-2 gap-2">
                  <div>
                    <span className="text-slate-500">Lokasi Asal: </span>
                    <strong className="font-mono text-slate-800">{activeBatch.location.bin_code}</strong> ({activeBatch.location.zone_name.split('/')[0]})
                  </div>
                  <div>
                    <span className="text-slate-500">Stok Tersedia: </span>
                    <strong className="text-emerald-700">{activeBatch.qty_available} {activeBatch.item.uom}</strong>
                    {activePendingQty > 0 && (
                      <span className="block text-[11px] text-amber-700">
                        Pending Approval: {activePendingQty} · Sisa Bisa Diajukan: {maxRequestableQty}
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-slate-500">Status Salable: </span>
                    {activeBatch.location.is_salable ? (
                      <Badge variant="success" className="text-[10px]">SALABLE</Badge>
                    ) : (
                      <Badge variant="danger" className="text-[10px]">NON-SALABLE</Badge>
                    )}
                  </div>
                  <div>
                    <span className="text-slate-500">Expired Date: </span>
                    <strong className="font-mono">{format(new Date(activeBatch.expired_date), 'dd/MM/yyyy')}</strong>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="dest_location">Lokasi Tujuan (Target Rak)</Label>
                  <SearchableSelect
                    className="mt-1 py-2"
                    ariaLabel="Pilih Lokasi Tujuan"
                    value={String(toLocationId || '')}
                    onChange={(val) => setToLocationId(Number(val))}
                    placeholder="Cari kode rak / zona tujuan..."
                    searchPlaceholder="Ketik kode rak (bin) atau nama zona..."
                    options={locations.map((loc) => ({
                      value: String(loc.id),
                      label: `${loc.bin_code} — ${loc.zone_name.split('/')[0]}`,
                      sublabel: loc.is_salable ? 'Salable (Siap Jual)' : 'Non-Salable / Karantina',
                      searchText: `${loc.bin_code} ${loc.zone_code} ${loc.zone_name}`,
                    }))}
                  />
                </div>
                <div>
                  <Label htmlFor="qty_transfer">Jumlah Mutasi</Label>
                  <Input
                    id="qty_transfer"
                    type="number"
                    min={1}
                    max={Math.max(1, maxRequestableQty)}
                    required
                    className="mt-1"
                    value={qty}
                    onChange={(e) => setQty(Number(e.target.value))}
                  />
                </div>
              </div>

              {edGuardWarning && (
                <div className="flex items-center gap-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{edGuardWarning}</span>
                </div>
              )}

              <div>
                <Label htmlFor="reason">Alasan Mutasi</Label>
                <select
                  id="reason"
                  className="w-full mt-1 border border-slate-300 rounded-md p-2 text-xs bg-white"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                >
                  <option value="QC Release from Quarantine">QC Release from Quarantine (Lolos Uji Karantina ke Ruang Penjualan)</option>
                  <option value="Damaged/Return Segregation">Damaged/Return Segregation (Pemisahan Barang Rusak / Retur ke Ruang 23)</option>
                  <option value="Expired Segregation">Expired Segregation (Pemisahan Barang Kedaluwarsa ke Ruang 25)</option>
                  <option value="Rack Re-slotting / Optimization">Rack Re-slotting / Penataan Ulang Rak Penyimpanan</option>
                  <option value="Cold Chain Repositioning">Cold Chain Repositioning (Penyesuaian Suhu Khusus)</option>
                </select>
              </div>

              <div>
                <Label htmlFor="transferred_by">Petugas / Apoteker Penanggung Jawab</Label>
                <Input
                  id="transferred_by"
                  required
                  value={transferredBy}
                  onChange={(e) => setTransferredBy(e.target.value)}
                />
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpenModal(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={loading || maxRequestableQty <= 0}>
                {loading ? 'Mengajukan Mutasi...' : 'Ajukan Mutasi (Menunggu Approval)'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* DEDICATED A4 PRINT VIEW FOR TRANSFER SLIP */}
      {printTransfer && (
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
              <div className="border-2 border-black px-3 py-1 font-bold text-xs uppercase tracking-wider mb-1">
                BUKTI MUTASI BARANG ANTAR RUANGAN / RAK
              </div>
              <div
                className={`border px-2.5 py-0.5 font-bold text-[10px] uppercase tracking-wider mb-1.5 ${
                  printTransfer.status === 'REJECTED'
                    ? 'border-red-700 text-red-700 bg-red-50'
                    : 'border-emerald-700 text-emerald-800 bg-emerald-50'
                }`}
              >
                STATUS: {printTransfer.status === 'REJECTED' ? 'DITOLAK' : 'DISETUJUI'}
              </div>
              <Code128Barcode value={printTransfer.transfer_number} />
            </div>
          </div>

          {/* Meta Info */}
          <div className="grid grid-cols-2 gap-4 text-xs mb-6">
            <table className="w-full">
              <tbody>
                <tr>
                  <td className="font-semibold py-1 w-36">Tanggal Mutasi:</td>
                  <td>{format(new Date(printTransfer.createdAt), 'dd MMMM yyyy HH:mm')}</td>
                </tr>
                <tr>
                  <td className="font-semibold py-1">Petugas Pemindah:</td>
                  <td className="font-bold">{printTransfer.transferred_by}</td>
                </tr>
                <tr>
                  <td className="font-semibold py-1">Alasan Pemindahan:</td>
                  <td className="font-medium underline">{printTransfer.reason}</td>
                </tr>
                <tr>
                  <td className="font-semibold py-1">Status Approval:</td>
                  <td className="font-bold">
                    {printTransfer.status === 'REJECTED' ? (
                      <span className="text-red-700">
                        DITOLAK{printTransfer.rejection_reason ? ` — ${printTransfer.rejection_reason}` : ''}
                      </span>
                    ) : (
                      <span>
                        DISETUJUI
                        {printTransfer.approved_at
                          ? ` (${format(new Date(printTransfer.approved_at), 'dd MMM yyyy HH:mm')})`
                          : ''}
                      </span>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
            <table className="w-full">
              <tbody>
                <tr>
                  <td className="font-semibold py-1 w-36">Lokasi Asal (Source):</td>
                  <td className="font-mono font-bold">
                    {printTransfer.fromLocation.bin_code} ({printTransfer.fromLocation.zone_name})
                  </td>
                </tr>
                <tr>
                  <td className="font-semibold py-1">Lokasi Tujuan (Dest):</td>
                  <td className="font-mono font-bold">
                    {printTransfer.toLocation.bin_code} ({printTransfer.toLocation.zone_name})
                  </td>
                </tr>
                <tr>
                  <td className="font-semibold py-1">Perubahan Status:</td>
                  <td>
                    {printTransfer.fromLocation.is_salable ? 'Salable' : 'Non-Salable'} ➔{' '}
                    {printTransfer.toLocation.is_salable ? 'Salable' : 'Non-Salable'}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Detail Barang Table */}
          <div className="mb-8">
            <table className="w-full border-collapse border border-black text-xs">
              <thead>
                <tr className="bg-slate-100">
                  <th className="border border-black p-2 text-center w-8">No</th>
                  <th className="border border-black p-2 text-left">Kode Item</th>
                  <th className="border border-black p-2 text-left">Nama Obat / Produk</th>
                  <th className="border border-black p-2 text-left">Nomor Batch</th>
                  <th className="border border-black p-2 text-center">Expired Date</th>
                  <th className="border border-black p-2 text-right">Jumlah Mutasi</th>
                  <th className="border border-black p-2 text-center">Satuan</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-black p-2 text-center">1</td>
                  <td className="border border-black p-2 font-mono font-bold">{printTransfer.item.item_code}</td>
                  <td className="border border-black p-2 font-medium">{printTransfer.item.item_name}</td>
                  <td className="border border-black p-2 font-mono font-bold">{printTransfer.batch_number}</td>
                  <td className="border border-black p-2 text-center font-mono">
                    {format(new Date(printTransfer.expired_date), 'dd/MM/yyyy')}
                  </td>
                  <td className="border border-black p-2 text-right font-bold font-mono">
                    {printTransfer.qty}
                  </td>
                  <td className="border border-black p-2 text-center">{printTransfer.item.uom}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Signatures */}
          <div
            className="grid grid-cols-2 gap-12 text-center text-xs mt-6 pt-2 break-inside-avoid"
            style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
          >
            <div>
              <p className="font-semibold mb-[90px]">Petugas,</p>
              <p className="border-t border-black pt-1 mx-12 font-bold">{printTransfer.transferred_by}</p>
              <p className="text-[10px] text-slate-500">
                {userRoleByName[printTransfer.transferred_by.trim().toLowerCase()] ||
                  currentUserRoleLabel ||
                  'Logistik & Mutasi'}
              </p>
            </div>
            <div>
              <p className="font-semibold mb-[90px]">
                {printTransfer.status === 'REJECTED' ? 'Ditolak Oleh,' : 'Disetujui Oleh,'}
              </p>
              <p className="border-t border-black pt-1 mx-12 font-bold">
                {printTransfer.approved_by || `( ${warehouseConfig.apj_name} )`}
              </p>
              <p className="text-[10px] text-slate-500">
                {printTransfer.approved_by
                  ? printTransfer.approved_by_role || 'Approver'
                  : `STRA: ${warehouseConfig.apj_stra}`}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* MODAL TOLAK MUTASI */}
      <Dialog open={Boolean(rejectTarget)} onOpenChange={(open) => !open && setRejectTarget(null)}>
        <DialogContent className="max-w-md" onClose={() => setRejectTarget(null)}>
          <DialogHeader>
            <DialogTitle>Tolak Pengajuan Mutasi</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleRejectSubmit} className="space-y-4 py-2">
            <div className="text-xs text-slate-600">
              Nomor Mutasi: <span className="font-mono font-bold text-slate-900">{rejectTarget?.transfer_number}</span>
            </div>
            <div>
              <Label htmlFor="reject_reason">Alasan Penolakan (Wajib)</Label>
              <Input
                id="reject_reason"
                required
                placeholder="Contoh: Rak tujuan sedang penuh / batch belum QC"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRejectTarget(null)}>
                Batal
              </Button>
              <Button type="submit" variant="destructive" disabled={actionLoadingId === rejectTarget?.id}>
                Tolak Mutasi
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
