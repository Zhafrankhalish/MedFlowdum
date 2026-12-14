'use client'

import React, { useState } from 'react'
import { useRouter } from 'next/navigation'
import { format } from 'date-fns'
import { exportSheetWithHeaders } from '@/lib/excel-export'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { createStockTransfer, adjustNonSalableStock } from '@/lib/actions'
import { evaluateBatchExpiry, type BatchExpiryStatus } from '@/lib/cdob-types'
import { PageSizeSelect, TablePaginationFooter, usePagination } from '@/components/table-pagination'
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  AlertCircle,
  Download,
  Search,
  ShieldAlert,
} from 'lucide-react'

interface ExpiryBatchRow {
  id: number
  item_id: number
  location_id: number
  batch_number: string
  expired_date: string
  qty_physical: number
  qty_reserved: number
  qty_available: number
  item: {
    id: number
    item_code: string
    item_name: string
    uom: string
    return_window_days: number
  }
  location: {
    id: number
    bin_code: string
    zone_code: string
    zone_name: string
    is_salable: boolean
    is_dedicated_outbound?: boolean
  }
}

interface LocationOption {
  id: number
  bin_code: string
  zone_code: string
  zone_name: string
  is_salable: boolean
  is_dedicated_outbound?: boolean
}

export default function ExpiryClient({
  initialBatches,
  locations,
  minOutboundMonths,
  defaultReturnWindowDays,
  canApprove = true,
}: {
  initialBatches: ExpiryBatchRow[]
  locations: LocationOption[]
  minOutboundMonths: number
  defaultReturnWindowDays: number
  canApprove?: boolean
}) {
  const router = useRouter()
  const batches = initialBatches
  const nonSalableLocations = locations.filter((l) => !l.is_salable && !l.is_dedicated_outbound)

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'ALL' | BatchExpiryStatus | 'AT_RISK'>('ALL')
  const [edFrom, setEdFrom] = useState('')
  const [edTo, setEdTo] = useState('')
  const [locationFilter, setLocationFilter] = useState('ALL')

  // Quick transfer modal state
  const [transferTarget, setTransferTarget] = useState<ExpiryBatchRow | null>(null)
  const [toLocationId, setToLocationId] = useState<number>(nonSalableLocations[0]?.id || 0)
  const [transferQty, setTransferQty] = useState<number>(0)
  const [transferReason, setTransferReason] = useState('')
  const [transferredBy, setTransferredBy] = useState('Staff Gudang / QC')
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)
  const [disposeTarget, setDisposeTarget] = useState<ExpiryBatchRow | null>(null)
  const [adjustType, setAdjustType] = useState<'SUBTRACT' | 'ADD' | 'DISPOSAL'>('SUBTRACT')
  const [adjustQty, setAdjustQty] = useState<number>(1)
  const [disposeReason, setDisposeReason] = useState('')
  const [disposeSaving, setDisposeSaving] = useState(false)

  const enriched = batches.map((b) => {
    const winDays =
      b.item.return_window_days > 0 ? b.item.return_window_days : defaultReturnWindowDays
    const evalInfo = evaluateBatchExpiry(b.expired_date, minOutboundMonths, winDays)
    return { ...b, evalInfo }
  })

  const expiredCount = enriched.filter((b) => b.evalInfo.status === 'EXPIRED').length
  const belowOutboundCount = enriched.filter((b) => b.evalInfo.status === 'BELOW_OUTBOUND_ED').length
  const nearReturnCount = enriched.filter((b) => b.evalInfo.status === 'NEAR_RETURN_DEADLINE').length

  const filtered = enriched.filter((b) => {
    const edIso = b.expired_date.slice(0, 10)
    if (edFrom && edIso < edFrom) return false
    if (edTo && edIso > edTo) return false
    if (locationFilter !== 'ALL' && b.location.bin_code !== locationFilter) return false
    if (statusFilter === 'AT_RISK' && b.evalInfo.status === 'SAFE') return false
    if (statusFilter !== 'ALL' && statusFilter !== 'AT_RISK' && b.evalInfo.status !== statusFilter) {
      return false
    }
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      b.item.item_code.toLowerCase().includes(q) ||
      b.item.item_name.toLowerCase().includes(q) ||
      b.batch_number.toLowerCase().includes(q) ||
      b.location.bin_code.toLowerCase().includes(q)
    )
  })

  const expPag = usePagination(filtered, 10)

  const openTransferModal = (b: ExpiryBatchRow & { evalInfo: ReturnType<typeof evaluateBatchExpiry> }) => {
    setErrorMsg(null)
    const suggestedLoc =
      b.evalInfo.status === 'EXPIRED'
        ? nonSalableLocations.find((l) => l.zone_code === '25') || nonSalableLocations[0]
        : b.evalInfo.status === 'NEAR_RETURN_DEADLINE'
        ? nonSalableLocations.find((l) => l.zone_code === '23') || nonSalableLocations[0]
        : nonSalableLocations.find((l) => l.zone_code === '27') || nonSalableLocations[0]
    setTransferTarget(b)
    setToLocationId(suggestedLoc?.id || 0)
    setTransferQty(b.qty_available)
    setTransferReason(
      b.evalInfo.status === 'EXPIRED'
        ? 'Pemindahan barang kadaluarsa (ED lewat)'
        : b.evalInfo.status === 'BELOW_OUTBOUND_ED'
        ? `ED di bawah batas minimal jual (${minOutboundMonths} bulan)`
        : 'Mendekati batas retur vendor — karantina/retur'
    )
  }

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!transferTarget || !toLocationId) return
    setLoading(true)
    setErrorMsg(null)
    setSuccessMsg(null)

    const res = await createStockTransfer({
      item_id: transferTarget.item_id,
      batch_number: transferTarget.batch_number,
      expired_date: transferTarget.expired_date.slice(0, 10),
      from_location_id: transferTarget.location_id,
      to_location_id: toLocationId,
      qty: transferQty,
      reason: transferReason,
      transferred_by: transferredBy,
    })

    if (res.success && res.data) {
      setSuccessMsg(
        `Mutasi ${res.data.transfer_number} berhasil! ${transferQty} ${transferTarget.item.uom} batch ${transferTarget.batch_number} dipindahkan.`
      )
      setTransferTarget(null)
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal memindahkan batch')
    }
    setLoading(false)
  }

  const handleExportExcel = () => {
    const rows = filtered.map((b) => ({
      Kode_Item: b.item.item_code,
      Nama_Item: b.item.item_name,
      Batch: b.batch_number,
      Lokasi: b.location.bin_code,
      Zona: b.location.zone_name,
      Salable: b.location.is_salable ? 'SALABLE' : 'NON-SALABLE',
      Qty_Fisik: b.qty_physical,
      Qty_Tersedia: b.qty_available,
      Satuan: b.item.uom,
      Expired_Date: b.expired_date.slice(0, 10),
      Sisa_Hari_ED: b.evalInfo.daysToED,
      Batas_Retur: b.evalInfo.returnDeadline.toISOString().slice(0, 10),
      Status_ED: b.evalInfo.status,
    }))
    exportSheetWithHeaders(
      rows,
      [
        'Kode_Item',
        'Nama_Item',
        'Batch',
        'Lokasi',
        'Zona',
        'Salable',
        'Qty_Fisik',
        'Qty_Tersedia',
        'Satuan',
        'Expired_Date',
        'Sisa_Hari_ED',
        'Batas_Retur',
        'Status_ED',
      ],
      'Stok_Kadaluarsa',
      'stok_kadaluarsa'
    )
  }

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Adjustment Stock &amp; Monitor ED
          </h1>
          <p className="text-sm text-slate-500">
            Penyesuaian (Adjustment +/-) &amp; pemusnahan stok pada zona non-salable (Zona 27 Karantina, Zona 25 Expired, Zona 23 Retur), serta pemantauan Expired Date ({minOutboundMonths} bulan batas jual) dan batas retur vendor.
          </p>
        </div>
        <Button variant="outline" onClick={handleExportExcel} className="gap-2 text-xs">
          <Download className="h-4 w-4" /> Export Excel
        </Button>
      </div>

      {successMsg && (
        <div className="p-3 bg-emerald-50 text-emerald-800 rounded-md border border-emerald-200 text-sm flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" /> {successMsg}
        </div>
      )}

      {errorMsg && (
        <div className="p-3 bg-rose-50 text-rose-800 rounded-md border border-rose-200 text-sm flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-rose-600" /> {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="border-rose-200 bg-rose-50/50">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-medium text-rose-700">Sudah Kadaluarsa</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-rose-700">{expiredCount}</div>
            <p className="text-[11px] text-rose-600">Segera pindahkan ke zona 25 (Expired)</p>
          </CardContent>
        </Card>
        <Card className="border-amber-200 bg-amber-50/50">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-medium text-amber-800">
              Di Bawah Batas ED Jual (&le;{minOutboundMonths} bln)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-amber-700">{belowOutboundCount}</div>
            <p className="text-[11px] text-amber-700">Tertahan ED Guard FEFO</p>
          </CardContent>
        </Card>
        <Card className="border-orange-200 bg-orange-50/40">
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-medium text-orange-800">Mendekati Batas Retur</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-orange-700">{nearReturnCount}</div>
            <p className="text-[11px] text-orange-700">Batas retur vendor &le; 30 hari</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-medium text-slate-600">Total Batch Dipantau</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-slate-900">{enriched.length}</div>
            <p className="text-[11px] text-slate-500">Semua batch dengan qty fisik &gt; 0</p>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-72">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Cari item, batch, lokasi..."
            className="pl-9 h-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          className="border border-slate-300 rounded-md px-3 py-1.5 text-xs bg-white h-9"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
        >
          <option value="ALL">Semua Status ED</option>
          <option value="AT_RISK">Perlu Tindakan (Expired / ED Jual / Retur)</option>
          <option value="EXPIRED">Sudah Kadaluarsa</option>
          <option value="BELOW_OUTBOUND_ED">Di Bawah Batas ED Jual</option>
          <option value="NEAR_RETURN_DEADLINE">Mendekati Batas Retur</option>
          <option value="SAFE">Aman (&gt; Batas ED)</option>
        </select>
        <select
          className="border border-slate-300 rounded-md px-3 py-1.5 text-xs bg-white h-9"
          value={locationFilter}
          onChange={(e) => setLocationFilter(e.target.value)}
        >
          <option value="ALL">Semua Lokasi</option>
          {locations.map((l) => (
            <option key={l.id} value={l.bin_code}>
              {l.bin_code} — {l.zone_name.split('/')[0]}
            </option>
          ))}
        </select>
        <div className="flex items-center gap-1.5 text-xs text-slate-600">
          <span>ED:</span>
          <Input
            type="date"
            className="h-9 text-xs w-36"
            value={edFrom}
            onChange={(e) => setEdFrom(e.target.value)}
          />
          <span>s.d.</span>
          <Input
            type="date"
            className="h-9 text-xs w-36"
            value={edTo}
            onChange={(e) => setEdTo(e.target.value)}
          />
        </div>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base">Daftar Batch & Expired Date ({filtered.length})</CardTitle>
          <PageSizeSelect id="expiry-page-size" value={expPag.pageSize} onChange={expPag.setPageSize} />
        </CardHeader>
        <CardContent>
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead>Batch</TableHead>
                  <TableHead>Lokasi</TableHead>
                  <TableHead className="text-right">Qty (Tersedia/Fisik)</TableHead>
                  <TableHead>Expired Date</TableHead>
                  <TableHead>Batas Retur</TableHead>
                  <TableHead>Status ED</TableHead>
                  <TableHead className="text-center">Aksi Cepat</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {expPag.paginatedItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-8 text-slate-400">
                      Tidak ada stok batch yang sesuai filter.
                    </TableCell>
                  </TableRow>
                ) : (
                  expPag.paginatedItems.map((b) => (
                    <TableRow key={b.id}>
                      <TableCell>
                        <div className="font-mono text-xs font-bold text-slate-900">
                          {b.item.item_code}
                        </div>
                        <div className="text-xs text-slate-700">{b.item.item_name}</div>
                      </TableCell>
                      <TableCell className="font-mono text-xs font-semibold">
                        {b.batch_number}
                      </TableCell>
                      <TableCell>
                        <div className="font-mono text-xs font-bold">{b.location.bin_code}</div>
                        <Badge
                          variant={b.location.is_salable ? 'success' : 'danger'}
                          className="text-[10px]"
                        >
                          {b.location.is_salable ? 'SALABLE' : 'BLOCKED'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs">
                        <span className="font-bold">{b.qty_available.toLocaleString('id-ID')}</span>
                        <span className="text-slate-400">
                          /{b.qty_physical.toLocaleString('id-ID')} {b.item.uom}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs font-mono">
                        <div>{format(new Date(b.expired_date), 'dd/MM/yyyy')}</div>
                        <div
                          className={`text-[11px] ${
                            b.evalInfo.daysToED <= 0
                              ? 'text-rose-600 font-semibold'
                              : b.evalInfo.daysToED <= 90
                              ? 'text-amber-700'
                              : 'text-slate-400'
                          }`}
                        >
                          {b.evalInfo.daysToED <= 0
                            ? `Lewat ${Math.abs(b.evalInfo.daysToED)} hari`
                            : `${b.evalInfo.daysToED} hari lagi`}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs font-mono">
                        <div>{format(b.evalInfo.returnDeadline, 'dd/MM/yyyy')}</div>
                        <div className="text-[11px] text-slate-400">
                          {b.evalInfo.daysToReturnDeadline <= 0
                            ? `Lewat ${Math.abs(b.evalInfo.daysToReturnDeadline)} hari`
                            : `${b.evalInfo.daysToReturnDeadline} hari lagi`}
                        </div>
                      </TableCell>
                      <TableCell>
                        {b.evalInfo.status === 'EXPIRED' ? (
                          <Badge variant="danger" className="text-[10px] gap-1">
                            <ShieldAlert className="h-3 w-3" /> EXPIRED
                          </Badge>
                        ) : b.evalInfo.status === 'BELOW_OUTBOUND_ED' ? (
                          <Badge variant="warning" className="text-[10px] gap-1">
                            <AlertTriangle className="h-3 w-3" /> ED DEKAT (&le;{minOutboundMonths} BLN)
                          </Badge>
                        ) : b.evalInfo.status === 'NEAR_RETURN_DEADLINE' ? (
                          <Badge variant="warning" className="text-[10px]">
                            DEKAT BATAS RETUR
                          </Badge>
                        ) : (
                          <Badge variant="success" className="text-[10px]">
                            AMAN
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        {b.location.is_salable && b.qty_available > 0 && nonSalableLocations.length > 0 ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => openTransferModal(b)}
                            className="h-8 gap-1 text-xs border-rose-200 text-rose-700 hover:bg-rose-50"
                          >
                            <ArrowRightLeft className="h-3.5 w-3.5" /> Pindahkan
                          </Button>
                        ) : !b.location.is_salable && !b.location.is_dedicated_outbound && canApprove ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setDisposeTarget(b)
                              setAdjustType(b.location.zone_code === '25' ? 'DISPOSAL' : 'SUBTRACT')
                              setAdjustQty(Math.max(1, b.qty_available))
                              setDisposeReason('')
                            }}
                            className="h-8 gap-1 text-xs border-indigo-300 text-indigo-700 hover:bg-indigo-50"
                          >
                            Adjustment
                          </Button>
                        ) : b.location.is_dedicated_outbound ? (
                          <span className="text-[11px] text-indigo-600 font-medium">Zona Khusus (RAB)</span>
                        ) : (
                          <span className="text-[11px] text-slate-400">Non-salable</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          <TablePaginationFooter
            totalItems={expPag.totalItems}
            pageSize={expPag.pageSize}
            currentPage={expPag.currentPage}
            onPageChange={expPag.setCurrentPage}
            itemLabel="batch"
          />
        </CardContent>
      </Card>

      <Dialog open={!!transferTarget} onOpenChange={(o) => !o && setTransferTarget(null)}>
        <DialogContent onClose={() => setTransferTarget(null)}>
          {transferTarget && (
            <form onSubmit={handleConfirmTransfer}>
              <DialogHeader>
                <DialogTitle>
                  Pindahkan Batch {transferTarget.batch_number} ke Zona Non-Salable
                </DialogTitle>
              </DialogHeader>
              <div className="space-y-4 py-3">
                <div className="p-3 bg-slate-50 border rounded-md text-xs space-y-1">
                  <div className="font-semibold text-slate-900">
                    {transferTarget.item.item_code} — {transferTarget.item.item_name}
                  </div>
                  <div className="text-slate-600">
                    Dari: <span className="font-mono font-bold">{transferTarget.location.bin_code}</span> | ED:{' '}
                    <span className="font-mono">
                      {format(new Date(transferTarget.expired_date), 'dd/MM/yyyy')}
                    </span>{' '}
                    | Tersedia: <span className="font-mono font-bold">{transferTarget.qty_available}</span>
                  </div>
                </div>

                <div>
                  <Label htmlFor="to_location">Lokasi Tujuan (Non-Salable / Retur / Expired / Karantina)</Label>
                  <select
                    id="to_location"
                    className="w-full mt-1 border border-slate-300 rounded-md p-2 text-sm bg-white"
                    value={toLocationId}
                    onChange={(e) => setToLocationId(Number(e.target.value))}
                  >
                    {nonSalableLocations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.bin_code} — {l.zone_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="transfer_qty">Jumlah Dipindahkan</Label>
                    <Input
                      id="transfer_qty"
                      type="number"
                      min={1}
                      max={transferTarget.qty_available}
                      required
                      value={transferQty}
                      onChange={(e) => setTransferQty(Number(e.target.value))}
                    />
                  </div>
                  <div>
                    <Label htmlFor="transferred_by">Petugas</Label>
                    <Input
                      id="transferred_by"
                      required
                      value={transferredBy}
                      onChange={(e) => setTransferredBy(e.target.value)}
                    />
                  </div>
                </div>

                <div>
                  <Label htmlFor="transfer_reason">Alasan Mutasi</Label>
                  <Input
                    id="transfer_reason"
                    required
                    value={transferReason}
                    onChange={(e) => setTransferReason(e.target.value)}
                  />
                </div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setTransferTarget(null)}>
                  Batal
                </Button>
                <Button type="submit" disabled={loading}>
                  {loading ? 'Memindahkan...' : 'Konfirmasi Pindahkan'}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* MODAL ADJUSTMENT STOCK & PEMUSNAHAN (ZONA 27 KARANTINA / ZONA 25 EXPIRED / ZONA 23 RETUR) */}
      <Dialog open={!!disposeTarget} onOpenChange={(open) => !open && setDisposeTarget(null)}>
        <DialogContent className="max-w-md" onClose={() => setDisposeTarget(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              if (!disposeTarget || !disposeReason.trim() || adjustQty <= 0) return
              setDisposeSaving(true)
              setErrorMsg(null)
              const res = await adjustNonSalableStock({
                inventory_batch_id: disposeTarget.id,
                adjustment_type: adjustType,
                qty: adjustQty,
                reason: disposeReason.trim(),
              })
              setDisposeSaving(false)
              if (res.success) {
                setDisposeTarget(null)
                window.location.reload()
              } else {
                setErrorMsg(('error' in res && res.error) || 'Gagal memproses adjustment stok')
              }
            }}
            className="space-y-4"
          >
            <DialogHeader>
              <DialogTitle>Adjustment Stock — Zona {disposeTarget?.location.zone_code}</DialogTitle>
            </DialogHeader>
            {disposeTarget && (
              <div className="space-y-3">
                <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs space-y-1 text-slate-800">
                  <div className="font-semibold">{disposeTarget.item.item_name}</div>
                  <div className="font-mono">
                    Batch: <strong>{disposeTarget.batch_number}</strong> • Lokasi:{' '}
                    <strong>{disposeTarget.location.bin_code}</strong> ({disposeTarget.location.zone_name.split('/')[0].trim()}) • Tersedia:{' '}
                    <strong>
                      {disposeTarget.qty_available} {disposeTarget.item.uom}
                    </strong>
                  </div>
                </div>

                <div>
                  <Label htmlFor="adjust_type_select">Tipe Adjustment</Label>
                  <select
                    id="adjust_type_select"
                    className="w-full mt-1 border border-slate-300 rounded-md p-2 text-xs bg-white h-9"
                    value={adjustType}
                    onChange={(e) => setAdjustType(e.target.value as 'SUBTRACT' | 'ADD' | 'DISPOSAL')}
                  >
                    <option value="SUBTRACT">Adjustment Kurang (-) — Kurangi Stok Fisik</option>
                    <option value="ADD">Adjustment Tambah (+) — Tambah Stok Fisik</option>
                    <option value="DISPOSAL">Pemusnahan / Berita Acara (BA)</option>
                  </select>
                </div>

                <div>
                  <Label htmlFor="adjust_qty_input">Jumlah (Qty)</Label>
                  <Input
                    id="adjust_qty_input"
                    type="number"
                    min={1}
                    max={adjustType === 'ADD' ? undefined : disposeTarget.qty_available}
                    required
                    value={adjustQty}
                    onChange={(e) => setAdjustQty(Number(e.target.value))}
                    className="mt-1 h-9 text-xs font-mono"
                  />
                </div>

                <div>
                  <Label htmlFor="dispose_ba_reason">Alasan Adjustment / Nomor Berita Acara (BA)</Label>
                  <Input
                    id="dispose_ba_reason"
                    autoFocus
                    required
                    placeholder={
                      adjustType === 'DISPOSAL'
                        ? 'Contoh: BAP-2026/12/001 — Kadaluarsa / Rusak'
                        : 'Contoh: Hasil QC Karantina Zona 27 / Koreksi fisik'
                    }
                    value={disposeReason}
                    onChange={(e) => setDisposeReason(e.target.value)}
                    className="mt-1 text-xs"
                  />
                </div>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDisposeTarget(null)}>
                Batal
              </Button>
              <Button
                type="submit"
                variant={adjustType === 'ADD' ? 'default' : 'destructive'}
                disabled={disposeSaving || !disposeReason.trim() || adjustQty <= 0}
              >
                {disposeSaving
                  ? 'Memproses...'
                  : adjustType === 'ADD'
                  ? 'Simpan Adjustment (+)'
                  : adjustType === 'SUBTRACT'
                  ? 'Simpan Adjustment (-)'
                  : 'Konfirmasi Pemusnahan'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
