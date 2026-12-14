'use client'

import React, { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { applyQuarantinedUpdates } from '@/lib/actions'
import {
  type ContactType,
  type QuarantineEntityType,
  type QuarantinedRow,
  type ImportValidationSummary,
  downloadQuarantinedExcel,
  getQuarantineCategoryLabel,
  buildQuarantinedRowsFromValidation,
} from '@/lib/import-types'
import {
  AlertTriangle,
  AlertCircle,
  Download,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react'

export function ImportPreviewQuarantineBanner({
  summary,
  rows,
  pickIdentifier,
  exportPrefix,
}: {
  summary: ImportValidationSummary
  rows: Record<string, unknown>[]
  pickIdentifier: (row: Record<string, unknown>, idx: number) => string
  exportPrefix: string
}) {
  if (summary.quarantinedCount === 0) return null

  const previewQuarantined = buildQuarantinedRowsFromValidation(
    rows,
    summary.details,
    pickIdentifier
  )

  const parts: string[] = []
  if (summary.existingCount > 0) parts.push(`${summary.existingCount} sudah ada di database`)
  if (summary.duplicateCount > 0) parts.push(`${summary.duplicateCount} duplikat di file`)
  if (summary.invalidCount > 0) parts.push(`${summary.invalidCount} tidak valid`)
  const breakdown = parts.join(', ')

  if (summary.validCount === 0) {
    return (
      <div className="p-3 bg-rose-50 text-rose-800 rounded-md border border-rose-200 text-xs flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-rose-600 flex-shrink-0" />
          <span>
            {summary.existingCount > 0 ? (
              <>
                <strong>Semua {summary.quarantinedCount} baris dikarantina</strong> ({breakdown}). Klik{' '}
                <strong>Review Karantina</strong> untuk mengecek perbedaan data, meng-update data lama, atau menghapus baris dari karantina sementara.
              </>
            ) : (
              <>
                <strong>Semua {summary.quarantinedCount} baris dikarantina</strong> ({breakdown}). Tidak ada baris valid maupun data lama yang bisa direview/di-update.
              </>
            )}
          </span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => downloadQuarantinedExcel(previewQuarantined, exportPrefix)}
          className="h-7 text-xs gap-1 border-rose-300 bg-white text-rose-800 hover:bg-rose-100"
        >
          <Download className="h-3.5 w-3.5" /> Download Data Karantina (.xlsx)
        </Button>
      </div>
    )
  }

  return (
    <div className="p-3 bg-amber-50 text-amber-900 rounded-md border border-amber-300 text-xs flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 text-amber-600 flex-shrink-0" />
        <span>
          <strong>Notifikasi Karantina:</strong> Ditemukan <strong>{summary.quarantinedCount}</strong> baris ({breakdown}). Baris tersebut akan{' '}
          <strong>DIKARANTINA sementara</strong> (tidak menimpa data lama otomatis), sedangkan{' '}
          <strong>{summary.validCount} baris valid</strong> tetap diproses.
        </span>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => downloadQuarantinedExcel(previewQuarantined, exportPrefix)}
        className="h-7 text-xs gap-1 border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
      >
        <Download className="h-3.5 w-3.5" /> Download Karantina ({previewQuarantined.length})
      </Button>
    </div>
  )
}

export function ImportQuarantineResultPanel({
  entity,
  title,
  processedCount,
  quarantined,
  exportPrefix,
  defaultContactType,
  onUpdateRows,
  onAfterUpdate,
  onDismiss,
}: {
  entity: QuarantineEntityType
  title: string
  processedCount: number
  quarantined: QuarantinedRow[]
  exportPrefix: string
  defaultContactType?: ContactType
  onUpdateRows: (nextRows: QuarantinedRow[]) => void
  onAfterUpdate?: (message: string) => void
  onDismiss: () => void
}) {
  const [updatingKey, setUpdatingKey] = useState<string | null>(null)
  const [bulkUpdating, setBulkUpdating] = useState(false)
  const [panelError, setPanelError] = useState<string | null>(null)

  if (!quarantined || quarantined.length === 0) return null

  const updatableDiffRows = quarantined.filter(
    (q) => q.category === 'ALREADY_EXISTS' && q.canUpdate && (q.changes?.length ?? 0) > 0
  )

  const handleUpdateSingle = async (q: QuarantinedRow) => {
    const key = `${q.rowNumber}::${q.identifier}`
    setUpdatingKey(key)
    setPanelError(null)
    const res = await applyQuarantinedUpdates(entity, [q], { defaultContactType })
    if (res.success && (res.updatedCount ?? 0) > 0) {
      const remaining = quarantined.filter(
        (item) => !(item.rowNumber === q.rowNumber && item.identifier === q.identifier)
      )
      onUpdateRows(remaining)
      onAfterUpdate?.(`Data "${q.identifier}" berhasil di-update dan dikeluarkan dari karantina sementara.`)
    } else {
      const msg =
        res.failed?.[0]?.error || res.error || `Gagal memperbarui data "${q.identifier}".`
      setPanelError(msg)
    }
    setUpdatingKey(null)
  }

  const handleUpdateAllDifferent = async () => {
    if (updatableDiffRows.length === 0) return
    setBulkUpdating(true)
    setPanelError(null)
    const res = await applyQuarantinedUpdates(entity, updatableDiffRows, { defaultContactType })
    const failedSet = new Set(
      (res.failed || []).map((f) => `${f.rowNumber}::${f.identifier}`)
    )
    const updatedRows = updatableDiffRows.filter(
      (q) => !failedSet.has(`${q.rowNumber}::${q.identifier}`)
    )
    const updatedKeys = new Set(updatedRows.map((q) => `${q.rowNumber}::${q.identifier}`))
    const remaining = quarantined.filter(
      (item) => !updatedKeys.has(`${item.rowNumber}::${item.identifier}`)
    )
    onUpdateRows(remaining)

    if ((res.updatedCount ?? 0) > 0) {
      onAfterUpdate?.(
        `Berhasil memperbarui ${res.updatedCount} data dari karantina.${
          res.failed?.length ? ` ${res.failed.length} baris gagal di-update.` : ''
        }`
      )
    }
    if (res.failed && res.failed.length > 0) {
      setPanelError(
        `Sebagian gagal di-update: ${res.failed.map((f) => `${f.identifier} (${f.error})`).join('; ')}`
      )
    } else if (!res.success && res.error) {
      setPanelError(res.error)
    }
    setBulkUpdating(false)
  }

  const handleRemoveRow = (q: QuarantinedRow) => {
    setPanelError(null)
    const remaining = quarantined.filter(
      (item) => !(item.rowNumber === q.rowNumber && item.identifier === q.identifier)
    )
    onUpdateRows(remaining)
  }

  return (
    <div className="no-print border border-amber-300 bg-amber-50/70 rounded-lg p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="h-5 w-5 text-amber-600 flex-shrink-0 mt-0.5" />
          <div className="text-xs text-amber-950">
            <div className="font-bold text-sm">
              {title} (Sementara): {processedCount} Diproses, {quarantined.length} Baris Tersisa
            </div>
            <p className="text-amber-800 mt-0.5">
              Karantina bersifat sementara untuk menyaring data: klik <strong>Update</strong> untuk menimpa perbedaan pada data lama, atau klik <strong>Hapus</strong> jika tidak ingin dipakai.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {updatableDiffRows.length > 0 && (
            <Button
              type="button"
              size="sm"
              disabled={bulkUpdating || updatingKey !== null}
              onClick={handleUpdateAllDifferent}
              className="h-8 text-xs gap-1.5 bg-amber-600 hover:bg-amber-700 text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${bulkUpdating ? 'animate-spin' : ''}`} />
              {bulkUpdating
                ? 'Mengupdate...'
                : `Update Semua Berbeda (${updatableDiffRows.length})`}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => downloadQuarantinedExcel(quarantined, exportPrefix)}
            className="h-8 text-xs gap-1.5 bg-white border-amber-300 text-amber-900 hover:bg-amber-100"
          >
            <Download className="h-3.5 w-3.5" /> Download Data Karantina (.xlsx)
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onDismiss}
            className="h-8 text-xs gap-1 bg-white border-rose-200 text-rose-700 hover:bg-rose-50"
          >
            <Trash2 className="h-3.5 w-3.5" /> Hapus Semua
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onDismiss}
            className="h-8 w-8 p-0 text-amber-700 hover:text-amber-950 hover:bg-amber-100"
            title="Tutup Karantina Sementara"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {panelError && (
        <div className="p-2.5 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-rose-600 flex-shrink-0" />
          <span>{panelError}</span>
        </div>
      )}

      <div className="max-h-72 overflow-auto border border-amber-200 rounded-md bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-16 text-xs">Baris #</TableHead>
              <TableHead className="text-xs">Identitas</TableHead>
              <TableHead className="text-xs">Kategori</TableHead>
              <TableHead className="text-xs">Alasan & Perbedaan Kolom</TableHead>
              <TableHead className="text-xs text-right w-40">Aksi</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {quarantined.map((q, idx) => {
              const rowKey = `${q.rowNumber}::${q.identifier}`
              const isUpdating = updatingKey === rowKey || bulkUpdating
              const hasChanges = (q.changes?.length ?? 0) > 0
              return (
                <TableRow
                  key={`${rowKey}-${idx}`}
                  className={q.category === 'INVALID' ? 'bg-rose-50/40' : 'bg-amber-50/40'}
                >
                  <TableCell className="font-mono text-xs align-top">{q.rowNumber}</TableCell>
                  <TableCell className="font-mono text-xs font-semibold align-top">
                    {q.identifier || '-'}
                  </TableCell>
                  <TableCell className="align-top">
                    <Badge
                      variant={q.category === 'INVALID' ? 'danger' : 'warning'}
                      className="text-[10px] whitespace-nowrap"
                    >
                      {getQuarantineCategoryLabel(q.category)}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs text-slate-700 space-y-1 align-top">
                    <div>{q.reason}</div>
                    {q.category === 'ALREADY_EXISTS' && (
                      hasChanges ? (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {q.changes!.map((c, ci) => (
                            <span
                              key={ci}
                              className="inline-flex items-center gap-1 rounded bg-amber-100/90 border border-amber-300 px-1.5 py-0.5 text-[10px] text-amber-950"
                            >
                              <strong>{c.label}:</strong>{' '}
                              <span className="line-through text-slate-500">{c.currentValue}</span>{' '}
                              &rarr; <span className="font-semibold text-emerald-800">{c.incomingValue}</span>
                            </span>
                          ))}
                        </div>
                      ) : (
                        <div className="text-[10px] text-slate-500 italic">
                          Data identik dengan database (tidak ada kolom yang berubah).
                        </div>
                      )
                    )}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap align-top space-x-1">
                    {q.category === 'ALREADY_EXISTS' && q.canUpdate && hasChanges && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isUpdating || updatingKey !== null}
                        onClick={() => handleUpdateSingle(q)}
                        className="h-7 px-2 text-[11px] gap-1 border-emerald-300 text-emerald-800 hover:bg-emerald-50"
                      >
                        <RefreshCw className={`h-3 w-3 ${updatingKey === rowKey ? 'animate-spin' : ''}`} />
                        Update
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={isUpdating}
                      onClick={() => handleRemoveRow(q)}
                      className="h-7 px-2 text-[11px] gap-1 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                      title="Hapus dari karantina sementara"
                    >
                      <Trash2 className="h-3 w-3" /> Hapus
                    </Button>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
