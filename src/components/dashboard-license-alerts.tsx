'use client'

import React, { useMemo, useState } from 'react'
import Link from 'next/link'
import { format } from 'date-fns'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ShieldAlert, ChevronLeft, ChevronRight, Search } from 'lucide-react'

export interface LicenseAlertRowDTO {
  id: string
  scope: 'GUDANG' | 'VENDOR' | 'CUSTOMER'
  owner: string
  label: string
  number: string
  expiryDate: string
  status: 'EXPIRED' | 'EXPIRING_SOON'
  daysLeft: number
  href: string
}

const PAGE_SIZE = 5

export default function DashboardLicenseAlerts({
  alerts,
  alertDays,
}: {
  alerts: LicenseAlertRowDTO[]
  alertDays: number
}) {
  const [scopeFilter, setScopeFilter] = useState<'ALL' | 'GUDANG' | 'VENDOR' | 'CUSTOMER'>('ALL')
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'EXPIRED' | 'EXPIRING_SOON'>('ALL')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)

  const expiredCount = useMemo(
    () => alerts.filter((a) => a.status === 'EXPIRED').length,
    [alerts]
  )
  const soonCount = useMemo(
    () => alerts.filter((a) => a.status === 'EXPIRING_SOON').length,
    [alerts]
  )

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return alerts.filter((a) => {
      if (scopeFilter !== 'ALL' && a.scope !== scopeFilter) return false
      if (statusFilter !== 'ALL' && a.status !== statusFilter) return false
      if (q) {
        const hay = `${a.owner} ${a.label} ${a.number} ${a.scope}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [alerts, scopeFilter, statusFilter, search])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  const scopeTabs: { key: 'ALL' | 'GUDANG' | 'VENDOR' | 'CUSTOMER'; label: string }[] = [
    { key: 'ALL', label: 'Semua Pihak' },
    { key: 'GUDANG', label: 'Gudang' },
    { key: 'VENDOR', label: 'Vendor' },
    { key: 'CUSTOMER', label: 'Customer' },
  ]

  const statusTabs: { key: 'ALL' | 'EXPIRED' | 'EXPIRING_SOON'; label: string }[] = [
    { key: 'ALL', label: 'Semua Status' },
    { key: 'EXPIRED', label: `Kadaluarsa (${expiredCount})` },
    { key: 'EXPIRING_SOON', label: `Mendekati Habis (${soonCount})` },
  ]

  return (
    <Card className={expiredCount > 0 ? 'border-[var(--color-bad-border)]' : soonCount > 0 ? 'border-[var(--color-warn-border)]' : ''}>
      <CardHeader className="pb-3 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldAlert
                className={`h-4 w-4 ${
                  expiredCount > 0
                    ? 'text-[var(--color-bad-ink)]'
                    : soonCount > 0
                    ? 'text-amber-500'
                    : 'text-[var(--color-ok-ink)]'
                }`}
              />
              Notifikasi Perizinan (Gudang, Vendor &amp; Customer)
            </CardTitle>
            <p className="text-xs text-[var(--color-muted)] mt-0.5">
              Ambang peringatan: &le; {alertDays} hari · {expiredCount} Kadaluarsa · {soonCount}{' '}
              Mendekati Habis
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <Link
              href="/settings"
              className="rounded-[var(--radius-ctrl)] border border-[var(--color-rule-strong)] px-2.5 py-1 font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-surface-hover)] transition-colors"
            >
              Izin &amp; Aturan Gudang
            </Link>
            <Link
              href="/contacts"
              className="rounded-[var(--radius-ctrl)] border border-[var(--color-rule-strong)] px-2.5 py-1 font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-surface-hover)] transition-colors"
            >
              Kelola Izin Kontak
            </Link>
          </div>
        </div>

        {alerts.length > 0 && (
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {scopeTabs.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setScopeFilter(t.key)
                    setPage(1)
                  }}
                  className={`rounded-[var(--radius-ctrl)] px-2.5 py-1 text-xs font-medium transition-colors ${
                    scopeFilter === t.key
                      ? 'bg-[var(--color-accent)] text-[var(--color-accent-ink)]'
                      : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:bg-[var(--color-surface-hover)]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
              <span className="text-[var(--color-rule-strong)] mx-0.5">|</span>
              {statusTabs.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setStatusFilter(t.key)
                    setPage(1)
                  }}
                  className={`rounded-[var(--radius-ctrl)] px-2.5 py-1 text-xs font-medium transition-colors ${
                    statusFilter === t.key
                      ? 'bg-[var(--color-accent)] text-[var(--color-accent-ink)]'
                      : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:bg-[var(--color-surface-hover)]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-64">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2" />
              <Input
                placeholder="Cari pemilik / no. izin..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(1)
                }}
                className="h-7 pl-8 text-xs"
              />
            </div>
          </div>
        )}
      </CardHeader>

      <CardContent className="p-0">
        {alerts.length === 0 ? (
          <div className="px-6 py-4 text-xs text-emerald-700 bg-emerald-50/50 border-t border-emerald-100">
            Semua perizinan gudang, vendor, dan customer aktif masih berlaku (&gt; {alertDays} hari).
          </div>
        ) : (
          <>
            <div className="overflow-x-auto border-t">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">Pihak</TableHead>
                    <TableHead className="text-xs">Pemilik Izin</TableHead>
                    <TableHead className="text-xs">Jenis &amp; Nomor Izin</TableHead>
                    <TableHead className="text-xs">Masa Aktif</TableHead>
                    <TableHead className="text-xs text-center">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paged.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={5} className="text-center text-xs text-slate-500 py-6">
                        Tidak ada perizinan yang sesuai filter.
                      </TableCell>
                    </TableRow>
                  ) : (
                    paged.map((a) => (
                      <TableRow
                        key={a.id}
                        className={
                          a.status === 'EXPIRED'
                            ? 'bg-[var(--color-bad-bg)]'
                            : 'bg-[var(--color-warn-bg)]'
                        }
                      >
                        <TableCell className="text-xs py-2.5">
                          <Badge variant="outline" className="text-[10px] bg-[var(--color-surface)]">
                            {a.scope}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs py-2.5 font-medium text-[var(--color-ink)]">
                          <Link href={a.href} className="hover:underline">
                            {a.owner}
                          </Link>
                        </TableCell>
                        <TableCell className="text-xs py-2.5">
                          <div className="text-[var(--color-ink)]">{a.label}</div>
                          <div className="font-mono text-[11px] text-[var(--color-muted)]">{a.number}</div>
                        </TableCell>
                        <TableCell className="text-xs py-2.5 font-mono whitespace-nowrap">
                          {format(new Date(a.expiryDate), 'dd MMM yyyy')}
                        </TableCell>
                        <TableCell className="text-xs py-2.5 text-center">
                          <Badge
                            variant={a.status === 'EXPIRED' ? 'destructive' : 'warning'}
                            className="whitespace-nowrap inline-flex justify-center"
                          >
                            {a.daysLeft < 0
                              ? `Expired ${Math.abs(a.daysLeft)}h`
                              : `Sisa ${a.daysLeft}h`}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>

            {filtered.length > PAGE_SIZE && (
              <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-xs text-slate-600">
                <span>
                  Hal {safePage} / {totalPages} ({filtered.length} izin)
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
