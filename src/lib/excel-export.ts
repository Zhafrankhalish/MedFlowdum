import * as XLSX from 'xlsx'
import { format } from 'date-fns'

const FORMULA_TRIGGER_RE = /^[\s]*[=+\-@\t\r]/

/**
 * Neutralizes spreadsheet formula injection (CSV/Excel DDE & formula execution)
 * by prefixing untrusted strings that start with =, +, -, @, tab, or CR with a single quote.
 * Plain numeric strings (e.g. "-150" or "-12.5") are preserved.
 */
export function sanitizeExcelCell(value: unknown): unknown {
  if (typeof value !== 'string') return value
  if (!value) return value
  if (/^[\s]*-?\d+(?:[.,]\d+)?[\s]*$/.test(value)) return value
  if (FORMULA_TRIGGER_RE.test(value)) {
    return `'${value}`
  }
  return value
}

/**
 * Exports rows to an .xlsx file prefixed with `yymmdd_` (and `_active`/`_history` when tabbed),
 * preserving column headers even when `rows` is empty.
 */
export function exportSheetWithHeaders(
  rows: Record<string, unknown>[],
  headers: string[],
  sheetName: string,
  baseFileName: string,
  view?: 'active' | 'history'
) {
  const safeRows = rows.map((row) => {
    const clean: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(row)) {
      clean[k] = sanitizeExcelCell(v)
    }
    return clean
  })
  const ws = XLSX.utils.json_to_sheet(safeRows, { header: headers })
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, sheetName)
  const datePrefix = format(new Date(), 'yyMMdd')
  const viewSuffix = view ? `_${view}` : ''
  XLSX.writeFile(wb, `${datePrefix}_${baseFileName}${viewSuffix}.xlsx`)
}
