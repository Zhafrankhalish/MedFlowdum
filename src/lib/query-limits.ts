export const DEFAULT_HISTORY_DAYS = 90
export const DEFAULT_HISTORY_TAKE = 500
export const MAX_HISTORY_TAKE = 2500
export const MAX_REPORT_MOVEMENTS_TAKE = 5000

// Excludes Base64 `attachment_data` blob so page loads never pull multi-MB files off disk
export const CONTACT_LICENSE_METADATA_SELECT = {
  id: true,
  contact_id: true,
  license_type: true,
  license_number: true,
  issued_date: true,
  expiry_date: true,
  renewal_status: true,
  renewal_ref_no: true,
  grace_until: true,
  attachment_name: true,
  notes: true,
} as const

export function getHistoryCutoffDate(days: number = DEFAULT_HISTORY_DAYS, now = new Date()): Date {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - Math.max(1, days))
  return d
}

export function resolveHistoryWindowParams(
  rawParams: Record<string, string | string[] | undefined> | undefined,
  defaultDays: number = DEFAULT_HISTORY_DAYS
): {
  cutoffDate: Date | null
  takeLimit: number
  rangeKey: '30d' | '90d' | '365d' | 'all'
} {
  const rawRange = Array.isArray(rawParams?.range) ? rawParams?.range[0] : rawParams?.range
  const normalized = (rawRange || '').trim().toLowerCase()
  if (normalized === 'all') {
    return { cutoffDate: null, takeLimit: MAX_HISTORY_TAKE, rangeKey: 'all' }
  }
  if (normalized === '30d') {
    return { cutoffDate: getHistoryCutoffDate(30), takeLimit: DEFAULT_HISTORY_TAKE, rangeKey: '30d' }
  }
  if (normalized === '365d') {
    return { cutoffDate: getHistoryCutoffDate(365), takeLimit: MAX_HISTORY_TAKE, rangeKey: '365d' }
  }
  return {
    cutoffDate: getHistoryCutoffDate(defaultDays),
    takeLimit: DEFAULT_HISTORY_TAKE,
    rangeKey: '90d',
  }
}

export function parseIsoDateParam(val: string | string[] | undefined): string | null {
  const s = (Array.isArray(val) ? val[0] : val || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  return s
}

export function formatIsoDay(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function computeWindowedMovementsBalance<
  T extends {
    item_id: number
    movement_type: string
    qty_change: number
  },
>(
  movementsAscending: T[],
  openingBalanceByItem: Map<number, number>
): (T & { item_balance_after: number })[] {
  const runningByItem = new Map<number, number>(openingBalanceByItem)
  return movementsAscending.map((m) => {
    const isReservation = m.movement_type === 'RESERVE' || m.movement_type === 'RESERVE_RELEASE'
    const prev = runningByItem.get(m.item_id) ?? 0
    const next = isReservation ? prev : prev + m.qty_change
    runningByItem.set(m.item_id, next)
    return {
      ...m,
      item_balance_after: next,
    }
  })
}

export function computeWindowedMovementsBalanceDesc<
  T extends {
    item_id: number
    movement_type: string
    qty_change: number
  },
>(
  movementsDescending: T[],
  closingBalanceByItem: Map<number, number>
): (T & { item_balance_after: number })[] {
  const runningByItem = new Map<number, number>(closingBalanceByItem)
  return movementsDescending.map((m) => {
    const isReservation = m.movement_type === 'RESERVE' || m.movement_type === 'RESERVE_RELEASE'
    const balanceAfter = runningByItem.get(m.item_id) ?? 0
    if (!isReservation) {
      runningByItem.set(m.item_id, balanceAfter - m.qty_change)
    }
    return {
      ...m,
      item_balance_after: balanceAfter,
    }
  })
}

