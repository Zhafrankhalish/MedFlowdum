'use client'

import React from 'react'
import { format } from 'date-fns'
import { Button } from '@/components/ui/button'

export function isWithinDateRange(dateVal: Date | string, from: string, to: string): boolean {
  const day = format(new Date(dateVal), 'yyyy-MM-dd')
  if (from && day < from) return false
  if (to && day > to) return false
  return true
}

export function getCurrentMonthDateRange(now = new Date()) {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return {
    from: `${y}-${m}-01`,
    to: `${y}-${m}-${d}`,
  }
}

export default function HistoryDateFilter({
  from,
  to,
  onFromChange,
  onToChange,
  defaultFrom,
  defaultTo,
  labelPrefix = 'History',
}: {
  from: string
  to: string
  onFromChange: (v: string) => void
  onToChange: (v: string) => void
  defaultFrom: string
  defaultTo: string
  labelPrefix?: string
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-slate-500">Dari</span>
      <input
        type="date"
        aria-label={`${labelPrefix} Dari Tanggal`}
        value={from}
        onChange={(e) => onFromChange(e.target.value)}
        className="h-10 rounded-md border border-slate-300 bg-white px-2 text-xs"
      />
      <span className="text-slate-500">s.d.</span>
      <input
        type="date"
        aria-label={`${labelPrefix} Sampai Tanggal`}
        value={to}
        onChange={(e) => onToChange(e.target.value)}
        className="h-10 rounded-md border border-slate-300 bg-white px-2 text-xs"
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-10 text-xs"
        onClick={() => {
          onFromChange(defaultFrom)
          onToChange(defaultTo)
        }}
      >
        Bulan Berjalan
      </Button>
      {(from || to) && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-10 text-xs"
          onClick={() => {
            onFromChange('')
            onToChange('')
          }}
        >
          Semua Tanggal
        </Button>
      )}
    </div>
  )
}
