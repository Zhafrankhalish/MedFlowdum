'use client'

import React, { useState } from 'react'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ArrowDownLeft, ArrowUpRight, Eye, RefreshCw, ClipboardCheck } from 'lucide-react'
import { getStockFlowSummary } from '@/lib/actions'

export interface DailyTrendPoint {
  date: string
  label: string
  inbound: number
  outbound: number
}

export default function DashboardStockFlow({
  initialInboundQty,
  initialOutboundQty,
  initialRequestedQty = 0,
  initialFulfilledQty = 0,
  initialRejectedQty = 0,
  initialFulfillmentPct = 100,
  dailyTrend = [],
  defaultFrom,
  defaultTo,
}: {
  initialInboundQty: number
  initialOutboundQty: number
  initialRequestedQty?: number
  initialFulfilledQty?: number
  initialRejectedQty?: number
  initialFulfillmentPct?: number
  dailyTrend?: DailyTrendPoint[]
  defaultFrom: string
  defaultTo: string
}) {
  const [fromDate, setFromDate] = useState(defaultFrom)
  const [toDate, setToDate] = useState(defaultTo)
  const [inboundQty, setInboundQty] = useState(initialInboundQty)
  const [outboundQty, setOutboundQty] = useState(initialOutboundQty)
  const [requestedQty, setRequestedQty] = useState(initialRequestedQty)
  const [fulfilledQty, setFulfilledQty] = useState(initialFulfilledQty)
  const [rejectedQty, setRejectedQty] = useState(initialRejectedQty)
  const [fulfillmentPct, setFulfillmentPct] = useState(initialFulfillmentPct)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [hoveredDate, setHoveredDate] = useState<string | null>(null)

  const fetchRange = async (from: string, to: string) => {
    setLoading(true)
    setErrorMsg(null)
    const res = await getStockFlowSummary(from, to)
    setLoading(false)
    if (!res.success) {
      setErrorMsg(res.error || 'Gagal memuat arus barang')
      return
    }
    setInboundQty(res.inboundQty)
    setOutboundQty(res.outboundQty)
    setRequestedQty(res.requestedQty)
    setFulfilledQty(res.fulfilledQty)
    setRejectedQty(res.rejectedQty)
    setFulfillmentPct(res.fulfillmentPct)
  }

  const handleResetMonth = () => {
    setFromDate(defaultFrom)
    setToDate(defaultTo)
    fetchRange(defaultFrom, defaultTo)
  }

  const pctOut =
    inboundQty > 0 ? Math.min(100, Math.max(4, Math.round((outboundQty / inboundQty) * 100))) : 0

  return (
    <Card className="h-full flex flex-col">
      <CardHeader className="pb-3 space-y-2.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <Eye className="h-4 w-4 text-emerald-600" />
            Arus Barang Masuk &amp; Keluar (Stock In &amp; Out)
          </CardTitle>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5">
            <label htmlFor="flow_from" className="text-[var(--color-muted)]">
              Dari
            </label>
            <input
              id="flow_from"
              type="date"
              value={fromDate}
              onChange={(e) => {
                const nextFrom = e.target.value
                setFromDate(nextFrom)
                if (nextFrom && toDate && nextFrom <= toDate) {
                  fetchRange(nextFrom, toDate)
                }
              }}
              className="h-7 rounded-[var(--radius-ctrl)] border border-[var(--color-rule-strong)] bg-[var(--color-surface)] text-[var(--color-ink)] px-2 text-xs font-mono"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <label htmlFor="flow_to" className="text-[var(--color-muted)]">
              s.d.
            </label>
            <input
              id="flow_to"
              type="date"
              value={toDate}
              onChange={(e) => {
                const nextTo = e.target.value
                setToDate(nextTo)
                if (fromDate && nextTo && fromDate <= nextTo) {
                  fetchRange(fromDate, nextTo)
                }
              }}
              className="h-7 rounded-[var(--radius-ctrl)] border border-[var(--color-rule-strong)] bg-[var(--color-surface)] text-[var(--color-ink)] px-2 text-xs font-mono"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-[11px]"
            disabled={loading}
            onClick={handleResetMonth}
          >
            {loading ? <RefreshCw className="h-3 w-3 animate-spin mr-1" /> : null}
            Bulan Berjalan
          </Button>
        </div>
        {errorMsg && <p className="text-xs text-[var(--color-bad-ink)]">{errorMsg}</p>}
      </CardHeader>

      <CardContent className="space-y-4 flex-1 flex flex-col justify-between">
        <div className="grid grid-cols-2 gap-4">
          <div className="rounded-[var(--radius-panel)] border border-[var(--color-ok-border)] bg-[var(--color-ok-bg)] p-4">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--color-ok-ink)]">
              <ArrowDownLeft className="h-4 w-4" /> Total Barang Masuk
            </div>
            <div className="mt-1 text-2xl font-bold font-mono text-[var(--color-ok-ink)]">
              {inboundQty.toLocaleString('id-ID')}
            </div>
            <div className="text-[11px] text-[var(--color-ok-ink)] opacity-85">Saldo Awal + Penerimaan GRN</div>
          </div>
          <div className="rounded-[var(--radius-panel)] border border-[var(--color-rule)] bg-[var(--color-coral-soft)] p-4">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--color-coral-soft-ink)]">
              <ArrowUpRight className="h-4 w-4" /> Total Barang Terkirim
            </div>
            <div className="mt-1 text-2xl font-bold font-mono text-[var(--color-coral-soft-ink)]">
              {outboundQty.toLocaleString('id-ID')}
            </div>
            <div className="text-[11px] text-[var(--color-coral-soft-ink)] opacity-85">Pengeluaran FEFO Terkirim (Shipped)</div>
          </div>
        </div>

        <div className="space-y-2 pt-1">
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="font-medium text-[var(--color-ink-2)]">Stok Masuk (Inbound)</span>
              <span className="font-mono font-semibold text-[var(--color-ink)]">{inboundQty.toLocaleString('id-ID')} unit</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[var(--color-paper-2)] overflow-hidden">
              <div className="h-full bg-emerald-500 rounded-full" style={{ width: inboundQty > 0 ? '100%' : '0%' }} />
            </div>
          </div>
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="font-medium text-[var(--color-ink-2)]">Stok Keluar (Outbound Shipped)</span>
              <span className="font-mono font-semibold text-[var(--color-ink)]">{outboundQty.toLocaleString('id-ID')} unit</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[var(--color-paper-2)] overflow-hidden">
              <div
                className="h-full bg-[var(--color-coral)] rounded-full"
                style={{ width: `${pctOut}%` }}
              />
            </div>
          </div>
        </div>

        {dailyTrend.length > 0 && (() => {
          const maxDayVal = Math.max(1, ...dailyTrend.flatMap((d) => [d.inbound, d.outbound]))
          const BAR_MAX_PX = 68
          const calcBarPx = (val: number) => {
            if (val <= 0) return 2
            // Sqrt scale keeps smaller Outbound values clearly visible alongside large Inbound spikes
            return Math.max(8, Math.round(Math.sqrt(val / maxDayVal) * BAR_MAX_PX))
          }
          const hoveredItem = dailyTrend.find((d) => d.date === hoveredDate) ?? null

          return (
            <div className="rounded-[var(--radius-panel)] border border-[var(--color-rule)] bg-[var(--color-surface)] p-3 space-y-2 relative">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold text-[var(--color-ink)]">Tren 7 Hari Terakhir</span>
                {hoveredItem ? (
                  <div className="flex items-center gap-2.5 text-[11px] font-mono bg-[var(--color-paper-2)] border border-[var(--color-rule-strong)] rounded px-2 py-0.5">
                    <span className="font-semibold text-[var(--color-ink)]">{hoveredItem.label}</span>
                    <span className="text-emerald-500 font-semibold">
                      +{hoveredItem.inbound.toLocaleString('id-ID')}
                    </span>
                    <span className="text-[var(--color-coral)] font-semibold">
                      -{hoveredItem.outbound.toLocaleString('id-ID')}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-3 text-[10px] text-[var(--color-muted)]">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-sm bg-emerald-500" /> Masuk
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-2 w-2 rounded-sm bg-[var(--color-coral)]" /> Keluar
                    </span>
                  </div>
                )}
              </div>
              <div className="grid grid-cols-7 gap-1 items-end pt-2">
                {dailyTrend.map((d) => {
                  const inPx = calcBarPx(d.inbound)
                  const outPx = calcBarPx(d.outbound)
                  const isHovered = hoveredDate === d.date
                  return (
                    <div
                      key={d.date}
                      onMouseEnter={() => setHoveredDate(d.date)}
                      onMouseLeave={() => setHoveredDate(null)}
                      className={`relative flex flex-col items-center gap-1.5 rounded-md py-1 cursor-pointer transition-colors ${
                        isHovered ? 'bg-[var(--color-surface-hover)]' : ''
                      }`}
                    >
                      {isHovered && (
                        <div className="pointer-events-none absolute -top-14 left-1/2 -translate-x-1/2 z-20 whitespace-nowrap rounded-md border border-[var(--color-rule-strong)] bg-[var(--color-ink)] text-[var(--color-surface)] px-2.5 py-1.5 text-[10px] shadow-md">
                          <div className="font-mono font-semibold text-center mb-0.5">{d.date}</div>
                          <div className="flex items-center gap-2 font-mono">
                            <span className="text-emerald-400">In: {d.inbound.toLocaleString('id-ID')}</span>
                            <span className="text-rose-400">Out: {d.outbound.toLocaleString('id-ID')}</span>
                          </div>
                        </div>
                      )}
                      <div className="w-full h-[70px] flex items-end justify-center gap-1">
                        <div
                          className={`w-3 rounded-t transition-all ${
                            d.inbound > 0 ? 'bg-emerald-500' : 'bg-[var(--color-rule-strong)] opacity-40'
                          }`}
                          style={{ height: `${inPx}px` }}
                        />
                        <div
                          className={`w-3 rounded-t transition-all ${
                            d.outbound > 0 ? 'bg-[var(--color-coral)]' : 'bg-[var(--color-rule-strong)] opacity-40'
                          }`}
                          style={{ height: `${outPx}px` }}
                        />
                      </div>
                      <span
                        className={`text-[10px] font-mono leading-none ${
                          isHovered ? 'text-[var(--color-ink)] font-semibold' : 'text-[var(--color-muted)]'
                        }`}
                      >
                        {d.label}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })()}

        <div className="rounded-[var(--radius-panel)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--color-ink)]">
              <ClipboardCheck className="h-4 w-4 text-[var(--color-coral)]" />
              Pemenuhan Permintaan Barang (Fill Rate)
            </div>
            <Badge
              variant={
                fulfillmentPct >= 90 ? 'success' : fulfillmentPct >= 70 ? 'warning' : 'destructive'
              }
              className="font-mono text-xs"
            >
              {fulfillmentPct.toLocaleString('id-ID')}% Terpenuhi
            </Badge>
          </div>
          <div className="h-2.5 w-full rounded-full bg-[var(--color-rule)] overflow-hidden">
            <div
              className={`h-full rounded-full ${
                fulfillmentPct >= 90
                  ? 'bg-emerald-500'
                  : fulfillmentPct >= 70
                  ? 'bg-amber-500'
                  : 'bg-rose-500'
              }`}
              style={{ width: `${Math.min(100, Math.max(0, fulfillmentPct))}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--color-muted)]">
            <span>
              Dipenuhi{' '}
              <strong className="font-mono text-[var(--color-ink)]">
                {fulfilledQty.toLocaleString('id-ID')}
              </strong>{' '}
              /{' '}
              <strong className="font-mono text-[var(--color-ink)]">
                {requestedQty.toLocaleString('id-ID')}
              </strong>{' '}
              unit
              {rejectedQty > 0
                ? ` · ${rejectedQty.toLocaleString('id-ID')} unit ditolak/kurang`
                : ''}
            </span>
            <Link href="/reports" className="text-[var(--color-coral)] hover:underline font-medium">
              Lihat Laporan &rarr;
            </Link>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
