'use client'

import React, { useMemo, useState } from 'react'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ChevronLeft, ChevronRight, Search, ArrowUpRight, Truck } from 'lucide-react'
import { getDrugClassLabel } from '@/lib/cdob-types'

export interface WatchlistItemDTO {
  item_code: string
  item_name: string
  uom: string
  drug_class: string
  min_stock: number
  sale_price: number
  physical: number
  reserved: number
  total_available: number
  valuation: number
  out_7d: number
  on_order: number
}

type WatchlistTab = 'LOW_STOCK' | 'FAST_MOVING' | 'VALUATION' | 'SPECIAL_CLASS'

const SPECIAL_DRUG_CLASSES = new Set(['PREKURSOR', 'PSIKOTROPIKA', 'OOT', 'NARKOTIKA'])
const TOP_LIMIT = 20
const PAGE_SIZE = 10

function getDoiDays(available: number, out7d: number): number | null {
  if (out7d <= 0) return null
  const avgDaily = out7d / 7
  return Math.max(0, Math.round(available / avgDaily))
}

export default function DashboardWatchlist({
  items,
  totalValuation = 0,
}: {
  items: WatchlistItemDTO[]
  totalValuation?: number
}) {
  const buckets = useMemo(() => {
    const lowStock = items
      .filter((i) => i.min_stock > 0 && i.total_available > 0 && i.total_available <= i.min_stock)
      .sort(
        (a, b) =>
          a.total_available / Math.max(1, a.min_stock) -
          b.total_available / Math.max(1, b.min_stock)
      )

    const fastMoving = items
      .filter((i) => i.out_7d > 0)
      .sort((a, b) => b.out_7d - a.out_7d || b.valuation - a.valuation)
      .slice(0, TOP_LIMIT)

    const valuation = items
      .filter((i) => i.physical > 0)
      .sort((a, b) => b.valuation - a.valuation || b.physical - a.physical)
      .slice(0, TOP_LIMIT)

    const specialClass = items
      .filter((i) => SPECIAL_DRUG_CLASSES.has((i.drug_class || '').toUpperCase()))
      .sort((a, b) => a.drug_class.localeCompare(b.drug_class) || a.item_code.localeCompare(b.item_code))

    return {
      LOW_STOCK: lowStock,
      FAST_MOVING: fastMoving,
      VALUATION: valuation,
      SPECIAL_CLASS: specialClass,
    }
  }, [items])

  const initialTab: WatchlistTab =
    buckets.LOW_STOCK.length > 0
      ? 'LOW_STOCK'
      : buckets.FAST_MOVING.length > 0
      ? 'FAST_MOVING'
      : buckets.VALUATION.length > 0
      ? 'VALUATION'
      : 'SPECIAL_CLASS'

  const [activeTab, setActiveTab] = useState<WatchlistTab>(initialTab)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)

  const filteredList = useMemo(() => {
    const base = buckets[activeTab]
    const q = search.trim().toLowerCase()
    if (!q) return base
    return base.filter(
      (it) =>
        it.item_code.toLowerCase().includes(q) ||
        it.item_name.toLowerCase().includes(q) ||
        getDrugClassLabel(it.drug_class).toLowerCase().includes(q)
    )
  }, [buckets, activeTab, search])

  const totalPages = Math.max(1, Math.ceil(filteredList.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const pagedItems = filteredList.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  const tabs: { key: WatchlistTab; label: string; count: number }[] = [
    { key: 'LOW_STOCK', label: 'Menipis (<= Min)', count: buckets.LOW_STOCK.length },
    { key: 'FAST_MOVING', label: `Top ${TOP_LIMIT} Fast Moving (7H)`, count: buckets.FAST_MOVING.length },
    { key: 'VALUATION', label: `Top ${TOP_LIMIT} Valuasi`, count: buckets.VALUATION.length },
    { key: 'SPECIAL_CLASS', label: 'Golongan Khusus', count: buckets.SPECIAL_CLASS.length },
  ]

  const handleTabChange = (tab: WatchlistTab) => {
    setActiveTab(tab)
    setPage(1)
  }

  const renderOnOrderBadge = (onOrder: number, uom: string) =>
    onOrder > 0 ? (
      <span className="inline-flex items-center gap-1 rounded-[var(--radius-ctrl)] border border-[var(--color-ok-border)] bg-[var(--color-ok-bg)] px-2 py-0.5 text-[10px] font-mono font-semibold text-[var(--color-ok-ink)] whitespace-nowrap">
        <Truck className="h-3 w-3 shrink-0" />
        PO OTW: {onOrder.toLocaleString('id-ID')} {uom}
      </span>
    ) : (
      <span className="text-[11px] text-[var(--color-muted)] whitespace-nowrap">Belum ada PO</span>
    )

  return (
    <Card>
      <CardHeader className="pb-3 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Item Watchlist — Prioritas Monitoring Stok</CardTitle>
            <p className="text-xs text-[var(--color-muted)] mt-0.5">
              Ringkasan cepat item menipis, Top {TOP_LIMIT} fast-moving (DOI), Top {TOP_LIMIT} valuasi, dan golongan khusus CDOB.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <Link href="/planning" className="text-xs font-medium text-[var(--color-coral)] hover:underline">
              Supply Planner &rarr;
            </Link>
            <Link href="/stock" className="text-xs font-medium text-[var(--color-ink-2)] hover:underline">
              Semua Stok &rarr;
            </Link>
          </div>
        </div>

        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => handleTabChange(t.key)}
                className={`rounded-[var(--radius-ctrl)] px-2.5 py-1 text-xs font-medium transition-colors flex items-center gap-1.5 ${
                  activeTab === t.key
                    ? 'bg-[var(--color-accent)] text-[var(--color-accent-ink)]'
                    : 'bg-[var(--color-paper-2)] text-[var(--color-ink-2)] hover:bg-[var(--color-surface-hover)]'
                }`}
              >
                <span>{t.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold font-mono ${
                    activeTab === t.key
                      ? 'bg-black/15 text-[var(--color-accent-ink)]'
                      : 'bg-[var(--color-surface)] text-[var(--color-ink)]'
                  }`}
                >
                  {t.count}
                </span>
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-56">
            <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--color-muted)]" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              placeholder="Cari kode / nama item..."
              className="h-8 pl-8 text-xs"
            />
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        <div className="border border-[var(--color-rule)] rounded-[var(--radius-panel)] overflow-x-auto">
          <Table>
            <TableHeader>
              {activeTab === 'LOW_STOCK' && (
                <TableRow>
                  <TableHead className="text-xs">Item</TableHead>
                  <TableHead className="text-xs w-48">Tersedia / Min Stok</TableHead>
                  <TableHead className="text-xs text-right">Reservasi</TableHead>
                  <TableHead className="text-xs">On-Order (PO)</TableHead>
                  <TableHead className="text-xs text-right">Aksi</TableHead>
                </TableRow>
              )}
              {activeTab === 'FAST_MOVING' && (
                <TableRow>
                  <TableHead className="text-xs">Item</TableHead>
                  <TableHead className="text-xs text-right">Keluar (7H)</TableHead>
                  <TableHead className="text-xs text-right">Tersedia (Salable)</TableHead>
                  <TableHead className="text-xs text-center">Est. Habis (DOI)</TableHead>
                  <TableHead className="text-xs">On-Order (PO)</TableHead>
                </TableRow>
              )}
              {activeTab === 'VALUATION' && (
                <TableRow>
                  <TableHead className="text-xs">Item</TableHead>
                  <TableHead className="text-xs">Golongan</TableHead>
                  <TableHead className="text-xs text-right">Fisik</TableHead>
                  <TableHead className="text-xs text-right">Harga Satuan</TableHead>
                  <TableHead className="text-xs text-right">Nilai Persediaan</TableHead>
                </TableRow>
              )}
              {activeTab === 'SPECIAL_CLASS' && (
                <TableRow>
                  <TableHead className="text-xs">Item</TableHead>
                  <TableHead className="text-xs">Golongan CDOB</TableHead>
                  <TableHead className="text-xs text-right">Fisik</TableHead>
                  <TableHead className="text-xs text-right">Reservasi</TableHead>
                  <TableHead className="text-xs text-right">Tersedia (Salable)</TableHead>
                </TableRow>
              )}
            </TableHeader>

            <TableBody>
              {pagedItems.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-xs text-[var(--color-muted)] py-6">
                    {search.trim()
                      ? `Tidak ada item cocok untuk "${search.trim()}".`
                      : 'Tidak ada item pada kategori ini.'}
                  </TableCell>
                </TableRow>
              ) : (
                pagedItems.map((item) => {
                  const pctMin =
                    item.min_stock > 0
                      ? Math.min(100, Math.round((item.total_available / item.min_stock) * 100))
                      : 0
                  const doiDays = getDoiDays(item.total_available, item.out_7d)
                  const sharePct =
                    totalValuation > 0 ? ((item.valuation / totalValuation) * 100).toFixed(1) : null

                  return (
                    <TableRow key={item.item_code}>
                      {/* Shared Item Identity Cell */}
                      <TableCell className="min-w-[200px]">
                        <Link href="/stock" className="group block">
                          <div className="text-xs font-semibold text-[var(--color-ink)] group-hover:text-[var(--color-coral)] transition-colors">
                            {item.item_name}
                          </div>
                          <div className="font-mono text-[10.5px] text-[var(--color-muted)]">
                            {item.item_code} &bull; {item.uom}
                          </div>
                        </Link>
                      </TableCell>

                      {activeTab === 'LOW_STOCK' && (
                        <>
                          <TableCell className="w-48">
                            <div className="flex items-baseline justify-between text-xs font-mono mb-1">
                              <span className="font-bold text-[var(--color-bad-ink)]">
                                {item.total_available.toLocaleString('id-ID')}
                              </span>
                              <span className="text-[10.5px] text-[var(--color-muted)]">
                                / Min {item.min_stock.toLocaleString('id-ID')} {item.uom}
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-[var(--color-paper-2)] overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  pctMin <= 40 ? 'bg-[var(--color-bad)]' : 'bg-[var(--color-warn)]'
                                }`}
                                style={{ width: `${Math.max(6, pctMin)}%` }}
                              />
                            </div>
                          </TableCell>
                          <TableCell className="text-xs text-right font-mono text-[var(--color-warn-ink)]">
                            {item.reserved.toLocaleString('id-ID')}
                          </TableCell>
                          <TableCell>{renderOnOrderBadge(item.on_order, item.uom)}</TableCell>
                          <TableCell className="text-right">
                            <Link
                              href="/planning"
                              className="inline-flex items-center gap-1 rounded-[var(--radius-ctrl)] border border-[var(--color-rule)] bg-[var(--color-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--color-ink)] hover:border-[var(--color-coral)] hover:text-[var(--color-coral)] transition-colors whitespace-nowrap"
                            >
                              Order <ArrowUpRight className="h-3 w-3" />
                            </Link>
                          </TableCell>
                        </>
                      )}

                      {activeTab === 'FAST_MOVING' && (
                        <>
                          <TableCell className="text-xs text-right font-mono font-bold text-[var(--color-coral)] whitespace-nowrap">
                            {item.out_7d.toLocaleString('id-ID')} {item.uom}
                          </TableCell>
                          <TableCell className="text-xs text-right font-mono font-semibold whitespace-nowrap">
                            {item.total_available.toLocaleString('id-ID')} {item.uom}
                          </TableCell>
                          <TableCell className="text-center">
                            {doiDays === null ? (
                              <span className="text-xs text-[var(--color-muted)]">-</span>
                            ) : (
                              <Badge
                                variant={doiDays <= 14 ? 'danger' : doiDays <= 30 ? 'warning' : 'success'}
                                className="text-[10px] font-mono whitespace-nowrap"
                              >
                                ~{doiDays} hari
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell>{renderOnOrderBadge(item.on_order, item.uom)}</TableCell>
                        </>
                      )}

                      {activeTab === 'VALUATION' && (
                        <>
                          <TableCell>
                            <Badge variant="outline" className="text-[10px]">
                              {getDrugClassLabel(item.drug_class)}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs text-right font-mono whitespace-nowrap">
                            {item.physical.toLocaleString('id-ID')} {item.uom}
                          </TableCell>
                          <TableCell className="text-xs text-right font-mono text-[var(--color-ok-ink)] whitespace-nowrap">
                            Rp {item.sale_price.toLocaleString('id-ID')}
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            <div className="text-xs font-mono font-bold text-[var(--color-ink)]">
                              Rp {item.valuation.toLocaleString('id-ID')}
                            </div>
                            {sharePct && Number(sharePct) > 0 && (
                              <div className="text-[10px] font-mono text-[var(--color-muted)]">
                                {sharePct}% total nilai
                              </div>
                            )}
                          </TableCell>
                        </>
                      )}

                      {activeTab === 'SPECIAL_CLASS' && (
                        <>
                          <TableCell>
                            <Badge variant="warning" className="text-[10px]">
                              {getDrugClassLabel(item.drug_class)}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-xs text-right font-mono">
                            {item.physical.toLocaleString('id-ID')}
                          </TableCell>
                          <TableCell className="text-xs text-right font-mono text-[var(--color-warn-ink)]">
                            {item.reserved.toLocaleString('id-ID')}
                          </TableCell>
                          <TableCell className="text-xs text-right font-mono font-bold text-[var(--color-ink)] whitespace-nowrap">
                            {item.total_available.toLocaleString('id-ID')} {item.uom}
                          </TableCell>
                        </>
                      )}
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
        </div>

        {filteredList.length > PAGE_SIZE && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between text-xs text-[var(--color-muted)] pt-1">
            <span>
              Menampilkan {(safePage - 1) * PAGE_SIZE + 1}–
              {Math.min(safePage * PAGE_SIZE, filteredList.length)} dari {filteredList.length} item (Halaman{' '}
              {safePage} / {totalPages})
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5 mr-1" />
                Sebelumnya
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Berikutnya
                <ChevronRight className="h-3.5 w-3.5 ml-1" />
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
