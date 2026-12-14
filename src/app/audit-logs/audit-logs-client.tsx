'use client'

import React, { useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { format } from 'date-fns'
import { exportSheetWithHeaders } from '@/lib/excel-export'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import {
  BUILTIN_ROLE_DEFINITIONS,
  getUserRoleLabel,
  type RoleDefinitionDTO,
} from '@/lib/auth-types'
import { Download, Eye, History, Search } from 'lucide-react'
import { TablePaginationFooter, type PageSizeOption } from '@/components/table-pagination'

interface AuditLogRow {
  id: number
  user_id: number | null
  username: string
  user_name: string
  user_role: string
  action: string
  entity_type: string
  entity_id: string | null
  summary: string
  before_data: string | null
  after_data: string | null
  createdAt: string
}

interface AuditFilterState {
  q: string
  role: string
  entity: string
  from: string
  to: string
}

const PAGE_SIZE_OPTIONS = [10, 25, 50] as const

function prettyJson(raw: string | null): string {
  if (!raw) return '-'
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

export default function AuditLogsClient({
  initialLogs,
  totalCount,
  currentPage,
  pageSize,
  entityTypes = [],
  initialFilters = { q: '', role: 'ALL', entity: 'ALL', from: '', to: '' },
  roles = BUILTIN_ROLE_DEFINITIONS,
}: {
  initialLogs: AuditLogRow[]
  totalCount: number
  currentPage: number
  pageSize: PageSizeOption
  entityTypes?: string[]
  initialFilters?: AuditFilterState
  roles?: RoleDefinitionDTO[]
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [searchInput, setSearchInput] = useState(initialFilters.q)
  const [detailLog, setDetailLog] = useState<AuditLogRow | null>(null)

  useEffect(() => {
    setSearchInput(initialFilters.q)
  }, [initialFilters.q])

  const navigateWith = (next: Partial<AuditFilterState & { page: number; pageSize: PageSizeOption }>) => {
    const merged = {
      q: next.q ?? initialFilters.q,
      role: next.role ?? initialFilters.role,
      entity: next.entity ?? initialFilters.entity,
      from: next.from ?? initialFilters.from,
      to: next.to ?? initialFilters.to,
      page: next.page ?? currentPage,
      pageSize: next.pageSize ?? pageSize,
    }
    const sp = new URLSearchParams()
    if (merged.q.trim()) sp.set('q', merged.q.trim())
    if (merged.role !== 'ALL') sp.set('role', merged.role)
    if (merged.entity !== 'ALL') sp.set('entity', merged.entity)
    if (merged.from) sp.set('from', merged.from)
    if (merged.to) sp.set('to', merged.to)
    if (merged.page > 1) sp.set('page', String(merged.page))
    if (merged.pageSize !== 25) sp.set('pageSize', String(merged.pageSize))

    const qs = sp.toString()
    startTransition(() => {
      router.push(qs ? `/audit-logs?${qs}` : '/audit-logs')
    })
  }

  useEffect(() => {
    const trimmed = searchInput.trim()
    if (trimmed === initialFilters.q) return
    const timer = setTimeout(() => {
      navigateWith({ q: trimmed, page: 1 })
    }, 350)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput])

  const handleExportExcel = () => {
    const rows = initialLogs.map((l) => ({
      Waktu: format(new Date(l.createdAt), 'yyyy-MM-dd HH:mm:ss'),
      Username: l.username,
      'Nama Pengguna': l.user_name,
      Peran: l.user_role,
      Aksi: l.action,
      Entitas: l.entity_type,
      'ID Entitas': l.entity_id || '-',
      Ringkasan: l.summary,
    }))
    exportSheetWithHeaders(
      rows,
      ['Waktu', 'Username', 'Nama Pengguna', 'Peran', 'Aksi', 'Entitas', 'ID Entitas', 'Ringkasan'],
      'Audit_Trail',
      'audit_trail'
    )
  }

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <History className="h-6 w-6 text-blue-600" />
            Audit Trail Aktivitas Pengguna
          </h1>
          <p className="text-sm text-slate-500">
            Catatan kronologis aktor, waktu, aksi, dan nilai sebelum/sesudah setiap perubahan master dan transaksi (Server-Paginated).
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={handleExportExcel} className="gap-1.5">
          <Download className="h-4 w-4" /> Export Halaman Ini (Excel)
        </Button>
      </div>

      {/* Server Filters */}
      <div className="flex flex-wrap items-center gap-3 bg-slate-50 p-3.5 rounded-lg border">
        <div className="relative w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Cari pengguna, aksi, ringkasan..."
            className="pl-9 h-9 text-xs bg-white"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                navigateWith({ q: searchInput.trim(), page: 1 })
              }
            }}
          />
        </div>

        <select
          className="border border-slate-300 rounded-md px-2.5 py-1.5 text-xs bg-white h-9"
          value={initialFilters.role}
          onChange={(e) => navigateWith({ role: e.target.value, page: 1 })}
        >
          <option value="ALL">Semua Peran</option>
          {roles.map((r) => (
            <option key={r.code} value={r.code}>
              {r.name}
            </option>
          ))}
        </select>

        <select
          className="border border-slate-300 rounded-md px-2.5 py-1.5 text-xs bg-white h-9"
          value={initialFilters.entity}
          onChange={(e) => navigateWith({ entity: e.target.value, page: 1 })}
        >
          <option value="ALL">Semua Modul / Entitas</option>
          {entityTypes.map((et) => (
            <option key={et} value={et}>
              {et}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1.5 text-xs">
          <span className="text-slate-500">Dari:</span>
          <Input
            type="date"
            className="h-9 text-xs w-36 bg-white"
            value={initialFilters.from}
            onChange={(e) => navigateWith({ from: e.target.value, page: 1 })}
          />
          <span className="text-slate-500">s/d:</span>
          <Input
            type="date"
            className="h-9 text-xs w-36 bg-white"
            value={initialFilters.to}
            onChange={(e) => navigateWith({ to: e.target.value, page: 1 })}
          />
        </div>
      </div>

      <Card className={isPending ? 'opacity-80 transition-opacity' : ''}>
        <CardHeader className="pb-2 flex flex-row items-center justify-between">
          <CardTitle className="text-base">
            Log Audit ({totalCount.toLocaleString('id-ID')} Entri)
          </CardTitle>
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <span>Tampilkan</span>
            <select
              className="border border-slate-300 rounded px-2 py-1 bg-white"
              value={pageSize}
              onChange={(e) =>
                navigateWith({ pageSize: Number(e.target.value) as PageSizeOption, page: 1 })
              }
            >
              {PAGE_SIZE_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <span>baris</span>
          </div>
        </CardHeader>
        <CardContent>
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Waktu</TableHead>
                  <TableHead>Aktor</TableHead>
                  <TableHead>Peran</TableHead>
                  <TableHead>Aksi</TableHead>
                  <TableHead>Entitas</TableHead>
                  <TableHead>Ringkasan</TableHead>
                  <TableHead className="text-right">Before/After</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {initialLogs.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center py-6 text-xs text-slate-500">
                      Belum ada catatan audit yang cocok.
                    </TableCell>
                  </TableRow>
                ) : (
                  initialLogs.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="text-xs font-mono text-slate-500 whitespace-nowrap">
                        {format(new Date(l.createdAt), 'dd/MM/yyyy HH:mm:ss')}
                      </TableCell>
                      <TableCell className="text-xs">
                        <div className="font-semibold text-slate-900">{l.user_name}</div>
                        <div className="font-mono text-[11px] text-slate-500">@{l.username}</div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-[10px]">
                          {l.user_role === 'SYSTEM' ? 'System' : getUserRoleLabel(l.user_role, roles)}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary" className="font-mono text-[10px]">
                          {l.action}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs font-mono">
                        {l.entity_type}
                        {l.entity_id ? ` #${l.entity_id}` : ''}
                      </TableCell>
                      <TableCell className="text-xs text-slate-700 max-w-md">{l.summary}</TableCell>
                      <TableCell className="text-right">
                        {(l.before_data || l.after_data) ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setDetailLog(l)}
                            className="h-7 px-2 text-xs gap-1"
                          >
                            <Eye className="h-3 w-3" /> Detail
                          </Button>
                        ) : (
                          <span className="text-xs text-slate-400">-</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          <TablePaginationFooter
            totalItems={totalCount}
            pageSize={pageSize}
            currentPage={currentPage}
            onPageChange={(nextPage) => navigateWith({ page: nextPage })}
            itemLabel="log"
          />
        </CardContent>
      </Card>

      {/* Before/After Snapshot Modal */}
      <Dialog open={detailLog !== null} onOpenChange={(o) => !o && setDetailLog(null)}>
        <DialogContent className="max-w-3xl" onClose={() => setDetailLog(null)}>
          <DialogHeader>
            <DialogTitle className="text-base">
              Snapshot Audit #{detailLog?.id} — {detailLog?.action} ({detailLog?.entity_type})
            </DialogTitle>
          </DialogHeader>
          {detailLog && (
            <div className="space-y-3 py-1">
              <div className="text-xs text-slate-600">
                <strong>Aktor:</strong> {detailLog.user_name} (@{detailLog.username} · {detailLog.user_role}) ·{' '}
                <strong>Waktu:</strong> {format(new Date(detailLog.createdAt), 'dd/MM/yyyy HH:mm:ss')}
              </div>
              <div className="text-xs bg-slate-50 border rounded p-2.5">{detailLog.summary}</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-600 mb-1">Before Data</div>
                  <pre className="text-[11px] font-mono bg-slate-900 text-slate-100 rounded p-3 max-h-72 overflow-auto">
                    {prettyJson(detailLog.before_data)}
                  </pre>
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-600 mb-1">After Data</div>
                  <pre className="text-[11px] font-mono bg-slate-900 text-slate-100 rounded p-3 max-h-72 overflow-auto">
                    {prettyJson(detailLog.after_data)}
                  </pre>
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDetailLog(null)}>
              Tutup
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
