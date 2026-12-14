export interface PrintPageChunk<T> {
  pageNumber: number
  totalPages: number
  startIndex: number
  items: T[]
  isFirstPage: boolean
  isLastPage: boolean
}

export interface PaginatePrintOptions<T> {
  /** Weighted row capacity on non-last pages (no signature/footer block). Default 18 */
  maxUnitsPerPage?: number
  /** Weighted row capacity on first page if first page has a taller header (e.g. Wave Picking). Defaults to maxUnitsPerPage */
  maxUnitsFirstPage?: number
  /** Weighted row capacity when the entire document fits on 1 page (both header + signature). Defaults to min(maxUnitsFirstPage, maxUnitsLastPage) */
  maxUnitsSinglePage?: number
  /** Weighted row capacity on the last page (leaves room for TOTAL + Notes + Signatures). Default 12 */
  maxUnitsLastPage?: number
  /** Optional estimator returning visual row weight (1 for single-line, 2+ for long wrapped item names) */
  estimateUnits?: (item: T) => number
}

export function estimateTextRowUnits(text: string | null | undefined, charsPerLine = 42): number {
  const clean = (text || '').trim()
  if (!clean) return 1
  const lines = Math.max(1, Math.min(4, Math.ceil(clean.length / charsPerLine)))
  // Padding vertikal tetap konstan: baris tambahan hanya menambah ~0.55x tinggi 1 baris normal
  return 1 + (lines - 1) * 0.55
}

/**
 * Splits a single document's line items into explicit A4 print pages so that:
 * - Page numbering resets cleanly per document number (DO / SP / GRN / Shipment)
 * - Continuation pages can repeat the full document header (or omit it for Wave Picking)
 * - The last page always has safe vertical room for TOTAL + Notes + Signature blocks
 */
export function paginatePrintItems<T>(
  items: T[],
  options: PaginatePrintOptions<T> = {}
): PrintPageChunk<T>[] {
  const maxUnitsPerPage = Math.max(4, options.maxUnitsPerPage ?? 18)
  const maxUnitsFirstPage = Math.max(4, options.maxUnitsFirstPage ?? maxUnitsPerPage)
  const maxUnitsLastPage = Math.max(2, Math.min(maxUnitsPerPage, options.maxUnitsLastPage ?? 12))
  const maxUnitsSinglePage = Math.max(
    2,
    options.maxUnitsSinglePage ?? Math.min(maxUnitsFirstPage, maxUnitsLastPage)
  )
  const estimateUnits = options.estimateUnits ?? (() => 1)

  if (items.length === 0) {
    return [
      {
        pageNumber: 1,
        totalPages: 1,
        startIndex: 0,
        items: [],
        isFirstPage: true,
        isLastPage: true,
      },
    ]
  }

  const rawPages: { items: T[]; units: number }[] = []
  let curItems: T[] = []
  let curUnits = 0

  for (const item of items) {
    const w = Math.max(1, estimateUnits(item))
    const cap = rawPages.length === 0 ? maxUnitsFirstPage : maxUnitsPerPage
    if (curItems.length > 0 && curUnits + w > cap) {
      rawPages.push({ items: curItems, units: curUnits })
      curItems = [item]
      curUnits = w
    } else {
      curItems.push(item)
      curUnits += w
    }
  }
  if (curItems.length > 0) {
    rawPages.push({ items: curItems, units: curUnits })
  }

  // Ensure the last page leaves enough vertical room for TOTAL + Notes + Signatures
  const lastCap = rawPages.length === 1 ? maxUnitsSinglePage : maxUnitsLastPage
  const lastPage = rawPages[rawPages.length - 1]
  if (lastPage.units > lastCap) {
    const kept: T[] = []
    const overflow: T[] = []
    let keptUnits = 0
    for (const it of lastPage.items) {
      const w = Math.max(1, estimateUnits(it))
      if (kept.length === 0 || keptUnits + w <= lastCap) {
        kept.push(it)
        keptUnits += w
      } else {
        overflow.push(it)
      }
    }
    if (overflow.length > 0) {
      lastPage.items = kept
      lastPage.units = keptUnits
      rawPages.push({
        items: overflow,
        units: overflow.reduce((s, it) => s + Math.max(1, estimateUnits(it)), 0),
      })
    }
  }

  const totalPages = rawPages.length
  let offset = 0
  return rawPages.map((p, idx) => {
    const chunk: PrintPageChunk<T> = {
      pageNumber: idx + 1,
      totalPages,
      startIndex: offset,
      items: p.items,
      isFirstPage: idx === 0,
      isLastPage: idx === totalPages - 1,
    }
    offset += p.items.length
    return chunk
  })
}

export interface MeasuredPrintPage<T> {
  pageNumber: number
  totalPages: number
  startIndex: number
  items: T[]
  isLastPage: boolean
}

/**
 * Measures actual rendered DOM heights inside an off-screen 186mm A4 container
 * so multi-line item names, vendor/customer info, and totals fill every page
 * up to the bottom margin without manual character-count guesswork.
 */
export function measureDomPrintPages<T>(
  container: HTMLElement | null,
  heightProbe: HTMLElement | null,
  docIndex: number,
  items: T[]
): MeasuredPrintPage<T>[] {
  if (!container || items.length === 0) {
    return [{ pageNumber: 1, totalPages: 1, startIndex: 0, items, isLastPage: true }]
  }

  const docEl = container.querySelector<HTMLElement>(`[data-measure-doc="${docIndex}"]`)
  if (!docEl) {
    return [{ pageNumber: 1, totalPages: 1, startIndex: 0, items, isLastPage: true }]
  }

  const pageHeightPx = heightProbe?.getBoundingClientRect().height || 1005
  const headerH = docEl.querySelector<HTMLElement>('[data-measure-header]')?.getBoundingClientRect().height || 0
  const theadH = docEl.querySelector<HTMLElement>('[data-measure-thead]')?.getBoundingClientRect().height || 0
  const footerH = docEl.querySelector<HTMLElement>('[data-measure-footer]')?.getBoundingClientRect().height || 0
  const totalH = docEl.querySelector<HTMLElement>('[data-measure-total]')?.getBoundingClientRect().height || 0
  const sigH = docEl.querySelector<HTMLElement>('[data-measure-sig]')?.getBoundingClientRect().height || 0
  const rowEls = Array.from(docEl.querySelectorAll<HTMLElement>('[data-measure-row]'))
  const rowHeights = rowEls.map((el) => el.getBoundingClientRect().height || 26)

  const availBodyPx = Math.max(120, pageHeightPx - headerH - theadH - footerH - 14)
  const lastPageExtraPx = totalH + sigH + 10

  const rawPages: Array<{ startIndex: number; items: T[]; usedPx: number }> = []
  let current: { startIndex: number; items: T[]; usedPx: number } = {
    startIndex: 0,
    items: [],
    usedPx: 0,
  }

  items.forEach((item, i) => {
    const rowH = rowHeights[i] || 26
    if (current.items.length > 0 && current.usedPx + rowH > availBodyPx) {
      rawPages.push(current)
      current = { startIndex: i, items: [item], usedPx: rowH }
    } else {
      current.items.push(item)
      current.usedPx += rowH
    }
  })
  if (current.items.length > 0) rawPages.push(current)

  if (rawPages.length > 0) {
    const lastPage = rawPages[rawPages.length - 1]
    if (lastPage.usedPx + lastPageExtraPx > availBodyPx && lastPage.items.length > 1) {
      const carryItems: T[] = []
      let carryPx = 0
      while (lastPage.items.length > 1) {
        const movedIdx = lastPage.startIndex + lastPage.items.length - 1
        const movedH = rowHeights[movedIdx] || 26
        const movedItem = lastPage.items.pop()!
        lastPage.usedPx -= movedH
        carryItems.unshift(movedItem)
        carryPx += movedH
        if (carryPx + lastPageExtraPx <= availBodyPx && lastPage.usedPx <= availBodyPx) {
          break
        }
      }
      if (carryItems.length > 0) {
        rawPages.push({
          startIndex: lastPage.startIndex + lastPage.items.length,
          items: carryItems,
          usedPx: carryPx,
        })
      }
    }
  }

  const totalPages = rawPages.length
  return rawPages.map((pg, idx) => ({
    pageNumber: idx + 1,
    totalPages,
    startIndex: pg.startIndex,
    items: pg.items,
    isLastPage: idx === totalPages - 1,
  }))
}
