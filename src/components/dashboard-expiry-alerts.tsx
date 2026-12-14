'use client'

import React, { useMemo, useState } from 'react'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react'

export interface ExpiryAlertRowDTO {
  id: number
  item_code: string
  item_name: string
  batch_number: string
  bin_code: string
  is_salable?: boolean
  is_dedicated_outbound?: boolean
  qty_physical: number
  daysLeft: number
  label: string
  variant: 'destructive' | 'warning' | 'secondary' | 'success' | 'outline'
}

type ExpiryFilter = 'ALL' | 'EXPIRED' | 'LT_1M' | 'LT_3M' | 'LT_6M'
type RackScopeFilter = 'ALL' | 'SALABLE' | 'NON_SALABLE'
const PAGE_SIZE = 5

export default function DashboardExpiryAlerts({ alerts }: { alerts: ExpiryAlertRowDTO[] }) {
  const [filter, setFilter] = useState<ExpiryFilter>('ALL')
  const [rackScope, setRackScope] = useState<RackScopeFilter>('ALL')
  const [page, setPage] = useState(1)

  const scopedAlerts = useMemo(() => {
    if (rackScope === 'SALABLE') return alerts.filter((a) => a.is_salable !== false)
    if (rackScope === 'NON_SALABLE') return alerts.filter((a) => a.is_salable === false)
    return alerts
  }, [alerts, rackScope])

  const counts = useMemo(() => {
    let expired = 0
    let lt1m = 0
    let lt3m = 0
    let lt6m = 0
    for (const a of scopedAlerts) {
      if (a.daysLeft <= 0) expired++
      else {
        if (a.daysLeft <= 30) lt1m++
        if (a.daysLeft <= 90) lt3m++
        if (a.daysLeft <= 180) lt6m++
      }
    }
    return { all: scopedAlerts.length, expired, lt1m, lt3m, lt6m }
  }, [scopedAlerts])

  const filtered = useMemo(() => {
    switch (filter) {
      case 'EXPIRED':
        return scopedAlerts.filter((a) => a.daysLeft <= 0)
      case 'LT_1M':
        return scopedAlerts.filter((a) => a.daysLeft > 0 && a.daysLeft <= 30)
      case 'LT_3M':
        return scopedAlerts.filter((a) => a.daysLeft > 0 && a.daysLeft <= 90)
      case 'LT_6M':
        return scopedAlerts.filter((a) => a.daysLeft > 0 && a.daysLeft <= 180)
      default:
        return scopedAlerts
    }
  }, [scopedAlerts, filter])

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const pagedAlerts = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  const filterTabs: { key: ExpiryFilter; label: string; count: number }[] = [
    { key: 'ALL', label: 'Semua', count: counts.all },
    { key: 'EXPIRED', label: 'Expired', count: counts.expired },
    { key: 'LT_1M', label: 'ED < 1 Bln', count: counts.lt1m },
    { key: 'LT_3M', label: 'ED < 3 Bln', count: counts.lt3m },
    { key: 'LT_6M', label: 'ED < 6 Bln', count: counts.lt6m },
  ]

  return (
    <Card className="h-full flex flex-col">
      <CardHeader className="pb-3 space-y-2.5">
        <div className="flex flex-row items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <AlertTriangle className="h-4 w-4 text-amber-500" />
            Alert Kedaluwarsa (ED Pendek &amp; Retur)
          </CardTitle>
          <Link href="/adjustment-stock" className="text-xs font-medium text-[var(--color-coral)] hover:underline shrink-0">
            Kelola &amp; Retur &rarr;
          </Link>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {filterTabs.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setFilter(t.key)
                  setPage(1)
                }}
                className={`rounded-[var(--radius-ctrl)] px-2 py-1 text-[11px] font-medium transition-colors ${
                  filter === t.key
                    ? 'bg-[var(--color-accent)] text-[var(--color-accent-ink)]'
                    : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:bg-[var(--color-surface-hover)]'
                }`}
              >
                {t.label} ({t.count})
              </button>
            ))}
          </div>
          <select
            aria-label="Filter Rak Alert Kedaluwarsa"
            value={rackScope}
            onChange={(e) => {
              setRackScope(e.target.value as RackScopeFilter)
              setPage(1)
            }}
            className="rounded-[var(--radius-ctrl)] border border-[var(--color-rule-strong)] bg-[var(--color-surface)] px-2 py-1 text-[11px] text-[var(--color-ink)]"
          >
            <option value="ALL">Semua Rak</option>
            <option value="SALABLE">Salable</option>
            <option value="NON_SALABLE">Non-Salable</option>
          </select>
        </div>
      </CardHeader>

      <CardContent className="p-0 flex-1 flex flex-col justify-between">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs">Item</TableHead>
                <TableHead className="text-xs">Batch</TableHead>
                <TableHead className="text-xs">Bin</TableHead>
                <TableHead className="text-xs text-right">Qty</TableHead>
                <TableHead className="text-xs text-center">Sisa</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pagedAlerts.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-sm text-[var(--color-muted)] py-8">
                    Tidak ada barang pada kategori ini
                  </TableCell>
                </TableRow>
              ) : (
                pagedAlerts.map((batch) => (
                  <TableRow
                    key={batch.id}
                    className={
                      batch.daysLeft <= 0 || batch.daysLeft <= 30
                        ? 'bg-[var(--color-bad-bg)]'
                        : batch.daysLeft <= 90
                        ? 'bg-[var(--color-warn-bg)]'
                        : ''
                    }
                  >
                    <TableCell className="text-xs py-2.5">
                      <div className="font-medium text-[var(--color-ink)]">{batch.item_code}</div>
                      <div className="text-[var(--color-muted)] truncate max-w-[140px]">{batch.item_name}</div>
                    </TableCell>
                    <TableCell className="text-xs py-2.5 font-mono">{batch.batch_number}</TableCell>
                    <TableCell className="text-xs py-2.5 font-mono">
                      <div>{batch.bin_code}</div>
                      {batch.is_dedicated_outbound ? (
                        <span className="inline-block rounded bg-[var(--color-surface)] border border-[var(--color-coral)] px-1.5 py-0.2 text-[9px] font-sans font-semibold text-[var(--color-coral-soft-ink)]">
                          RAB
                        </span>
                      ) : batch.is_salable === false ? (
                        <span className="inline-block rounded bg-[var(--color-surface)] border border-[var(--color-bad-border)] px-1.5 py-0.2 text-[9px] font-sans font-semibold text-[var(--color-bad-ink)]">
                          NON-SALABLE
                        </span>
                      ) : (
                        <span className="inline-block rounded bg-[var(--color-surface)] border border-[var(--color-ok-border)] px-1.5 py-0.2 text-[9px] font-sans font-semibold text-[var(--color-ok-ink)]">
                          SALABLE
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs py-2.5 text-right font-mono">
                      {batch.qty_physical.toLocaleString('id-ID')}
                    </TableCell>
                    <TableCell className="text-xs py-2.5 text-center">
                      <Badge variant={batch.variant} className="text-[11px] whitespace-nowrap">
                        {batch.label}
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
              Hal {safePage} / {totalPages} ({filtered.length} batch)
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
      </CardContent>
    </Card>
  )
}
