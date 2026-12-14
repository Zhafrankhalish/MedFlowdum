'use client'

import React, { useMemo, useState } from 'react'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { AlertTriangle, TrendingDown, ShieldAlert, ChevronLeft, ChevronRight, Truck } from 'lucide-react'
import type { ExpiryAlertRowDTO } from '@/components/dashboard-expiry-alerts'

export interface EmptyStockRiskDTO {
  item_code: string
  item_name: string
  uom: string
  min_stock: number
  total_available: number
  on_order?: number
}

export interface QuarantineBatchDTO {
  id: number
  item_code: string
  item_name: string
  uom: string
  batch_number: string
  bin_code: string
  zone_name: string
  is_dedicated_outbound: boolean
  qty_physical: number
  expired_date: string
}

type RiskTab = 'EXPIRY' | 'EMPTY' | 'QUARANTINE'
type ExpiryFilter = 'ALL' | 'EXPIRED' | 'LT_1M' | 'LT_3M' | 'LT_6M'
type RackScopeFilter = 'ALL' | 'SALABLE' | 'NON_SALABLE'

const PAGE_SIZE = 6

export default function DashboardRiskPanel({
  expiryAlerts,
  emptyItems,
  quarantineBatches,
  quarantineTotalCount,
}: {
  expiryAlerts: ExpiryAlertRowDTO[]
  emptyItems: EmptyStockRiskDTO[]
  quarantineBatches: QuarantineBatchDTO[]
  quarantineTotalCount: number
}) {
  const [activeTab, setActiveTab] = useState<RiskTab>(() => {
    if (expiryAlerts.length > 0) return 'EXPIRY'
    if (emptyItems.length > 0) return 'EMPTY'
    return 'QUARANTINE'
  })
  const [expiryFilter, setExpiryFilter] = useState<ExpiryFilter>('ALL')
  const [rackScope, setRackScope] = useState<RackScopeFilter>('ALL')
  const [page, setPage] = useState(1)

  const scopedExpiry = useMemo(() => {
    if (rackScope === 'SALABLE') return expiryAlerts.filter((a) => a.is_salable !== false)
    if (rackScope === 'NON_SALABLE') return expiryAlerts.filter((a) => a.is_salable === false)
    return expiryAlerts
  }, [expiryAlerts, rackScope])

  const expiryCounts = useMemo(() => {
    let expired = 0
    let lt1m = 0
    let lt3m = 0
    let lt6m = 0
    for (const a of scopedExpiry) {
      if (a.daysLeft <= 0) expired++
      else {
        if (a.daysLeft <= 30) lt1m++
        if (a.daysLeft <= 90) lt3m++
        if (a.daysLeft <= 180) lt6m++
      }
    }
    return { all: scopedExpiry.length, expired, lt1m, lt3m, lt6m }
  }, [scopedExpiry])

  const filteredExpiry = useMemo(() => {
    switch (expiryFilter) {
      case 'EXPIRED':
        return scopedExpiry.filter((a) => a.daysLeft <= 0)
      case 'LT_1M':
        return scopedExpiry.filter((a) => a.daysLeft > 0 && a.daysLeft <= 30)
      case 'LT_3M':
        return scopedExpiry.filter((a) => a.daysLeft > 0 && a.daysLeft <= 90)
      case 'LT_6M':
        return scopedExpiry.filter((a) => a.daysLeft > 0 && a.daysLeft <= 180)
      default:
        return scopedExpiry
    }
  }, [scopedExpiry, expiryFilter])

  const activeTotal =
    activeTab === 'EXPIRY'
      ? filteredExpiry.length
      : activeTab === 'EMPTY'
      ? emptyItems.length
      : quarantineBatches.length

  const totalPages = Math.max(1, Math.ceil(activeTotal / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)

  const pagedExpiry = filteredExpiry.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
  const pagedEmpty = emptyItems.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
  const pagedQuarantine = quarantineBatches.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  const tabs: { key: RiskTab; label: string; count: number; tone: 'bad' | 'warn' | 'neutral' }[] = [
    {
      key: 'EXPIRY',
      label: 'Alert Kedaluwarsa',
      count: expiryAlerts.length,
      tone: expiryCounts.expired > 0 || expiryCounts.lt1m > 0 ? 'bad' : expiryAlerts.length > 0 ? 'warn' : 'neutral',
    },
    {
      key: 'EMPTY',
      label: 'Stok Kosong (0)',
      count: emptyItems.length,
      tone: emptyItems.length > 0 ? 'bad' : 'neutral',
    },
    {
      key: 'QUARANTINE',
      label: 'Karantina / Non-Salable',
      count: quarantineTotalCount,
      tone: quarantineTotalCount > 0 ? 'warn' : 'neutral',
    },
  ]

  const expiryFilterChips: { key: ExpiryFilter; label: string; count: number }[] = [
    { key: 'ALL', label: 'Semua', count: expiryCounts.all },
    { key: 'EXPIRED', label: 'Expired', count: expiryCounts.expired },
    { key: 'LT_1M', label: 'ED < 1 Bln', count: expiryCounts.lt1m },
    { key: 'LT_3M', label: 'ED < 3 Bln', count: expiryCounts.lt3m },
    { key: 'LT_6M', label: 'ED < 6 Bln', count: expiryCounts.lt6m },
  ]

  const ctaLink =
    activeTab === 'EXPIRY'
      ? { href: '/adjustment-stock', label: 'Kelola & Retur ED →' }
      : activeTab === 'EMPTY'
      ? { href: '/planning', label: 'Buat Rencana PO →' }
      : { href: '/transfers', label: 'Rilis QC / Mutasi →' }

  return (
    <Card className="overflow-hidden">
      <CardHeader className="pb-3 space-y-3 border-b border-[var(--color-rule)]">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            {activeTab === 'EXPIRY' ? (
              <AlertTriangle className="h-4 w-4 text-amber-500" />
            ) : activeTab === 'EMPTY' ? (
              <TrendingDown className="h-4 w-4 text-[var(--color-bad-ink)]" />
            ) : (
              <ShieldAlert className="h-4 w-4 text-amber-600" />
            )}
            Panel Risiko Gudang (ED, Stok Kosong &amp; Karantina)
          </CardTitle>
          <Link href={ctaLink.href} className="text-xs font-medium text-[var(--color-coral)] hover:underline shrink-0">
            {ctaLink.label}
          </Link>
        </div>

        {/* Main 3 Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {tabs.map((t) => {
              const isActive = activeTab === t.key
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setActiveTab(t.key)
                    setPage(1)
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-[var(--radius-ctrl)] px-3 py-1.5 text-xs font-medium transition-colors ${
                    isActive
                      ? 'bg-[var(--color-accent)] text-[var(--color-accent-ink)]'
                      : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:bg-[var(--color-surface-hover)]'
                  }`}
                >
                  <span>{t.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] font-mono font-semibold ${
                      isActive
                        ? 'bg-white/20 text-white'
                        : t.tone === 'bad'
                        ? 'bg-[var(--color-bad-bg)] text-[var(--color-bad-ink)]'
                        : t.tone === 'warn'
                        ? 'bg-[var(--color-warn-bg)] text-[var(--color-warn-ink)]'
                        : 'bg-[var(--color-surface)] text-[var(--color-muted)]'
                    }`}
                  >
                    {t.count}
                  </span>
                </button>
              )
            })}
          </div>

          {activeTab === 'EXPIRY' && (
            <select
              aria-label="Filter Rak Alert Kedaluwarsa"
              value={rackScope}
              onChange={(e) => {
                setRackScope(e.target.value as RackScopeFilter)
                setPage(1)
              }}
              className="rounded-[var(--radius-ctrl)] border border-[var(--color-rule-strong)] bg-[var(--color-surface)] px-2 py-1 text-xs text-[var(--color-ink)]"
            >
              <option value="ALL">Semua Rak</option>
              <option value="SALABLE">Salable</option>
              <option value="NON_SALABLE">Non-Salable</option>
            </select>
          )}
        </div>

        {/* Expiry sub-filter chips */}
        {activeTab === 'EXPIRY' && (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {expiryFilterChips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={() => {
                  setExpiryFilter(chip.key)
                  setPage(1)
                }}
                className={`rounded-[var(--radius-ctrl)] px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  expiryFilter === chip.key
                    ? 'bg-[var(--color-ink)] text-[var(--color-surface)]'
                    : 'bg-[var(--color-paper-2)] text-[var(--color-muted)] hover:text-[var(--color-ink)]'
                }`}
              >
                {chip.label} ({chip.count})
              </button>
            ))}
          </div>
        )}
      </CardHeader>

      <CardContent className="p-0">
        {activeTab === 'EXPIRY' && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Item</TableHead>
                  <TableHead className="text-xs">Batch</TableHead>
                  <TableHead className="text-xs">Bin / Status Rak</TableHead>
                  <TableHead className="text-xs text-right">Qty Fisik</TableHead>
                  <TableHead className="text-xs text-center">Sisa ED</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagedExpiry.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-sm text-[var(--color-muted)] py-8">
                      Tidak ada batch pada kategori kedaluwarsa ini
                    </TableCell>
                  </TableRow>
                ) : (
                  pagedExpiry.map((batch) => (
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
                        <div className="font-semibold text-[var(--color-ink)]">{batch.item_code}</div>
                        <div className="text-[var(--color-muted)] truncate max-w-[220px]">{batch.item_name}</div>
                      </TableCell>
                      <TableCell className="text-xs py-2.5 font-mono">{batch.batch_number}</TableCell>
                      <TableCell className="text-xs py-2.5 font-mono">
                        <div className="flex items-center gap-1.5">
                          <span>{batch.bin_code}</span>
                          {batch.is_dedicated_outbound ? (
                            <span className="rounded bg-[var(--color-surface)] border border-[var(--color-coral)] px-1.5 py-0.2 text-[9px] font-sans font-semibold text-[var(--color-coral-soft-ink)]">
                              RAB
                            </span>
                          ) : batch.is_salable === false ? (
                            <span className="rounded bg-[var(--color-surface)] border border-[var(--color-bad-border)] px-1.5 py-0.2 text-[9px] font-sans font-semibold text-[var(--color-bad-ink)]">
                              NON-SALABLE
                            </span>
                          ) : (
                            <span className="rounded bg-[var(--color-surface)] border border-[var(--color-ok-border)] px-1.5 py-0.2 text-[9px] font-sans font-semibold text-[var(--color-ok-ink)]">
                              SALABLE
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs py-2.5 text-right font-mono font-medium">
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
        )}

        {activeTab === 'EMPTY' && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Item</TableHead>
                  <TableHead className="text-xs text-right">Salable Tersedia</TableHead>
                  <TableHead className="text-xs text-right">Min. Stok</TableHead>
                  <TableHead className="text-xs text-center">PO Berjalan</TableHead>
                  <TableHead className="text-xs text-center">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagedEmpty.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-sm text-[var(--color-muted)] py-8">
                      Semua SKU aktif memiliki stok salable
                    </TableCell>
                  </TableRow>
                ) : (
                  pagedEmpty.map((item) => (
                    <TableRow key={item.item_code} className="bg-[var(--color-bad-bg)]">
                      <TableCell className="text-xs py-2.5">
                        <div className="font-semibold text-[var(--color-ink)]">{item.item_code}</div>
                        <div className="text-[var(--color-muted)] truncate max-w-[240px]">{item.item_name}</div>
                      </TableCell>
                      <TableCell className="text-xs py-2.5 text-right font-mono font-bold text-[var(--color-bad-ink)] whitespace-nowrap">
                        0 {item.uom}
                      </TableCell>
                      <TableCell className="text-xs py-2.5 text-right font-mono text-[var(--color-muted)]">
                        {item.min_stock.toLocaleString('id-ID')}
                      </TableCell>
                      <TableCell className="text-xs py-2.5 text-center">
                        {(item.on_order ?? 0) > 0 ? (
                          <Badge variant="outline" className="text-[10px] font-mono gap-1">
                            <Truck className="h-3 w-3" /> +{(item.on_order ?? 0).toLocaleString('id-ID')}
                          </Badge>
                        ) : (
                          <span className="text-[11px] text-[var(--color-muted)]">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs py-2.5 text-center">
                        <Badge variant="destructive" className="text-[11px] whitespace-nowrap">
                          KOSONG
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        )}

        {activeTab === 'QUARANTINE' && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Item</TableHead>
                  <TableHead className="text-xs">Batch</TableHead>
                  <TableHead className="text-xs">Bin &amp; Zona</TableHead>
                  <TableHead className="text-xs text-right">Qty Fisik</TableHead>
                  <TableHead className="text-xs text-center">Exp. Date</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagedQuarantine.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-sm text-[var(--color-muted)] py-8">
                      Tidak ada stok tertahan di rak karantina / non-salable
                    </TableCell>
                  </TableRow>
                ) : (
                  pagedQuarantine.map((b) => (
                    <TableRow key={b.id}>
                      <TableCell className="text-xs py-2.5">
                        <div className="font-semibold text-[var(--color-ink)]">{b.item_code}</div>
                        <div className="text-[var(--color-muted)] truncate max-w-[220px]">{b.item_name}</div>
                      </TableCell>
                      <TableCell className="text-xs py-2.5 font-mono">{b.batch_number}</TableCell>
                      <TableCell className="text-xs py-2.5">
                        <div className="font-mono font-medium">{b.bin_code}</div>
                        <div className="text-[10px] text-[var(--color-muted)]">
                          {b.is_dedicated_outbound ? 'RAB / Dedicated Outbound' : b.zone_name}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs py-2.5 text-right font-mono font-medium whitespace-nowrap">
                        {b.qty_physical.toLocaleString('id-ID')} {b.uom}
                      </TableCell>
                      <TableCell className="text-xs py-2.5 text-center font-mono text-[var(--color-muted)]">
                        {b.expired_date}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        )}

        {activeTotal > PAGE_SIZE && (
          <div className="flex items-center justify-between border-t border-[var(--color-rule)] px-4 py-2.5 text-xs text-[var(--color-muted)]">
            <span>
              Hal {safePage} / {totalPages} ({activeTotal} baris)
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
