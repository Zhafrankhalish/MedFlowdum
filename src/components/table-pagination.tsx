'use client'

import React from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

export const PAGE_SIZE_OPTIONS = [10, 25, 50] as const
export type PageSizeOption = (typeof PAGE_SIZE_OPTIONS)[number]

export function getPaginationPages(current: number, total: number): (number | 'ellipsis')[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1)
  }
  if (current <= 4) {
    return [1, 2, 3, 4, 5, 'ellipsis', total]
  }
  if (current >= total - 3) {
    return [1, 'ellipsis', total - 4, total - 3, total - 2, total - 1, total]
  }
  return [1, 'ellipsis', current - 1, current, current + 1, 'ellipsis', total]
}

export function usePagination<T>(
  items: T[],
  initialPageSize: PageSizeOption = 10,
  options?: { urlKey?: string; syncUrl?: boolean }
) {
  const syncUrl = options?.syncUrl !== false
  const urlKey = options?.urlKey ? `${options.urlKey}_` : ''
  const pageParam = `${urlKey}page`
  const sizeParam = `${urlKey}size`

  const [pageSize, setPageSize] = React.useState<PageSizeOption>(initialPageSize)
  const [page, setPage] = React.useState(1)
  const hydratedRef = React.useRef(false)

  // SSR-safe restore from URL query (?page=3&size=25) on client mount (survives F5/refresh)
  React.useEffect(() => {
    if (!syncUrl || typeof window === 'undefined') {
      hydratedRef.current = true
      return
    }
    const params = new URLSearchParams(window.location.search)
    const rawSize = Number(params.get(sizeParam))
    if (PAGE_SIZE_OPTIONS.includes(rawSize as PageSizeOption)) {
      setPageSize(rawSize as PageSizeOption)
    }
    const rawPage = Number(params.get(pageParam))
    if (Number.isInteger(rawPage) && rawPage >= 1) {
      setPage(rawPage)
    }
    hydratedRef.current = true
  }, [syncUrl, pageParam, sizeParam])

  const totalPages = Math.max(1, Math.ceil(items.length / pageSize))
  const safePage = Math.min(Math.max(1, page), totalPages)
  const paginatedItems = items.slice((safePage - 1) * pageSize, safePage * pageSize)

  const writeUrl = React.useCallback(
    (nextPage: number, nextSize: PageSizeOption) => {
      if (!syncUrl || !hydratedRef.current || typeof window === 'undefined') return
      const url = new URL(window.location.href)
      if (nextPage > 1) url.searchParams.set(pageParam, String(nextPage))
      else url.searchParams.delete(pageParam)
      if (nextSize !== initialPageSize) url.searchParams.set(sizeParam, String(nextSize))
      else url.searchParams.delete(sizeParam)
      const nextHref = `${url.pathname}${url.search}${url.hash}`
      const curHref = `${window.location.pathname}${window.location.search}${window.location.hash}`
      if (nextHref !== curHref) {
        window.history.replaceState(window.history.state, '', nextHref)
      }
    },
    [syncUrl, pageParam, sizeParam, initialPageSize]
  )

  // Keep URL aligned if totalPages shrinks below current page (e.g. last item on page 3 moved out)
  React.useEffect(() => {
    if (!hydratedRef.current) return
    if (page !== safePage && items.length > 0) {
      setPage(safePage)
      writeUrl(safePage, pageSize)
    }
  }, [page, safePage, items.length, pageSize, writeUrl])

  const handlePageChange = (next: number) => {
    const clamped = Math.min(Math.max(1, next), totalPages)
    setPage(clamped)
    writeUrl(clamped, pageSize)
  }

  const handlePageSizeChange = (next: PageSizeOption) => {
    setPageSize(next)
    setPage(1)
    writeUrl(1, next)
  }

  return {
    pageSize,
    setPageSize: handlePageSizeChange,
    currentPage: safePage,
    setCurrentPage: handlePageChange,
    paginatedItems,
    totalItems: items.length,
  }
}

export function PageSizeSelect({
  id,
  value,
  onChange,
}: {
  id: string
  value: PageSizeOption
  onChange: (next: PageSizeOption) => void
}) {
  return (
    <div className="flex items-center gap-2 text-xs text-slate-600">
      <label htmlFor={id} className="whitespace-nowrap">
        Tampilkan
      </label>
      <select
        id={id}
        aria-label="Jumlah baris per halaman"
        className="border border-slate-300 rounded-md px-2 py-1 text-xs bg-white h-8 font-medium text-slate-700"
        value={value}
        onChange={(e) => onChange(Number(e.target.value) as PageSizeOption)}
      >
        {PAGE_SIZE_OPTIONS.map((size) => (
          <option key={size} value={size}>
            {size}
          </option>
        ))}
      </select>
      <span className="whitespace-nowrap">baris / halaman</span>
    </div>
  )
}

export function TablePaginationFooter({
  totalItems,
  pageSize,
  currentPage,
  onPageChange,
  itemLabel = 'data',
}: {
  totalItems: number
  pageSize: number
  currentPage: number
  onPageChange: (next: number) => void
  itemLabel?: string
}) {
  if (totalItems <= 0) return null
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize))
  const safePage = Math.min(Math.max(1, currentPage), totalPages)
  const startIndex = (safePage - 1) * pageSize
  const endIndex = Math.min(startIndex + pageSize, totalItems)
  const pages = getPaginationPages(safePage, totalPages)

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
      <div>
        Menampilkan {(startIndex + 1).toLocaleString('id-ID')} sampai{' '}
        {endIndex.toLocaleString('id-ID')} dari {totalItems.toLocaleString('id-ID')} {itemLabel}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          aria-label="Halaman sebelumnya"
          disabled={safePage <= 1}
          onClick={() => onPageChange(Math.max(1, safePage - 1))}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:pointer-events-none disabled:opacity-40 transition-colors"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        {pages.map((p, idx) =>
          p === 'ellipsis' ? (
            <span
              key={`ellipsis-${idx}`}
              className="inline-flex h-8 min-w-[2rem] items-center justify-center px-1.5 text-slate-400 select-none"
            >
              ...
            </span>
          ) : (
            <button
              key={p}
              type="button"
              onClick={() => onPageChange(p)}
              className={`inline-flex h-8 min-w-[2rem] items-center justify-center rounded-md px-2 text-xs font-medium transition-colors ${
                p === safePage
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {p.toLocaleString('id-ID')}
            </button>
          )
        )}
        <button
          type="button"
          aria-label="Halaman berikutnya"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:pointer-events-none disabled:opacity-40 transition-colors"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
