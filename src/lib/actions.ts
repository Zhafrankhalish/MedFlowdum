'use server'

import { prisma } from '@/lib/prisma'
import {
  nextPONumber,
  nextPONumberForType,
  nextSPNumberForType,
  nextGRNNumber,
  nextTRFNumber,
  nextDONumber,
  nextSHPNumber,
  nextReturnNumber,
  nextREQNumber,
  nextOPNNumber,
  nextCCNumber,
  nextDSPNumber,
  nextDSCNumber,
} from '@/lib/number-gen'
import type {
  ContactType,
  ItemCategory,
  QuarantineCategory,
  QuarantineEntityType,
  QuarantineFieldDiff,
  QuarantinedRow,
  RowValidationDetail,
  ImportValidationSummary,
  BulkImportResult,
  QuarantineUpdateResult,
} from '@/lib/import-types'
import {
  parseContactImportRow,
  getItemCategoryLabel,
  normalizeItemCategory,
  parseOptionalBoolean,
} from '@/lib/import-types'
import {
  type DrugClass,
  type POType,
  type CycleCountSchedule,
  type WarehouseConfigDTO,
  DEFAULT_WAREHOUSE_CONFIG,
  CYCLE_COUNT_SCHEDULE_OPTIONS,
  getCycleCountSlotsForSchedule,
  OPNAME_VARIANCE_REASONS,
  getDrugClassLabel,
  normalizeDrugClass,
  getPOTypeMeta,
  normalizePOType,
  isAutoNumberOnlyPOType,
  getItemPOType,
  getPOGroupKey,
  deriveSummaryPOType,
  getDOGroupKey,
  getLicenseTypeLabel,
  addMonths,
} from '@/lib/cdob-types'
import crypto from 'node:crypto'
import { getActionActor, requireModuleAction, requireAnyModuleAction } from '@/lib/auth'
import { hasModuleAction, hasUserPermission, type ModuleKey } from '@/lib/auth-types'
import { recordAuditLog } from '@/lib/audit'
import { revalidatePath } from 'next/cache'

function getDayBounds(date: Date): { gte: Date; lte: Date } {
  const gte = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0)
  const lte = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999)
  return { gte, lte }
}

function safeRevalidatePath(path: string) {
  try {
    revalidatePath(path)
  } catch {
    // Invariant: safe when called outside Next.js request store
  }
}

function movementActorFields(actor: {
  id: number
  username: string
  full_name: string
  role: string
}) {
  return {
    actor_user_id: actor.id,
    actor_username: actor.username,
    actor_name: actor.full_name,
    actor_role: actor.role,
  }
}

function toStr(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim()
}

function hasProvidedValue(value: unknown): boolean {
  return value !== null && value !== undefined && String(value).trim() !== ''
}

function collectFieldDiff(
  diffs: QuarantineFieldDiff[],
  field: string,
  label: string,
  currentVal: unknown,
  incomingVal: unknown,
  allowBlankIncoming = false
) {
  const cur = toStr(currentVal)
  const inc = toStr(incomingVal)
  if (!allowBlankIncoming && inc === '') return
  if (cur !== inc) {
    diffs.push({
      field,
      label,
      currentValue: cur || '(kosong)',
      incomingValue: inc || '(kosong)',
    })
  }
}

function appendDiffSummary(baseReason: string, diffs?: QuarantineFieldDiff[]): string {
  if (!diffs || diffs.length === 0) return baseReason
  const cols = diffs.map((d) => d.label).join(', ')
  return `${baseReason} (${diffs.length} kolom berbeda: ${cols})`
}

function makeValidationDetail(
  index: number,
  category: QuarantineCategory | null,
  reason: string | null,
  meta?: {
    existingId?: number
    canUpdate?: boolean
    changes?: QuarantineFieldDiff[]
  }
): RowValidationDetail {
  return {
    index,
    status: reason ? 'QUARANTINE' : 'VALID',
    category: reason ? category || 'INVALID' : null,
    reason,
    ...(meta?.existingId !== undefined ? { existingId: meta.existingId } : {}),
    ...(meta?.canUpdate !== undefined ? { canUpdate: meta.canUpdate } : {}),
    ...(meta?.changes !== undefined ? { changes: meta.changes } : {}),
  }
}

function summarizeValidation(
  rows: Record<string, unknown>[],
  details: RowValidationDetail[],
  pickIdentifier: (row: Record<string, unknown>, idx: number) => string
): {
  summary: ImportValidationSummary
  validIndices: number[]
  quarantined: QuarantinedRow[]
} {
  const errors = details.map((d) => d.reason)
  const validIndices: number[] = []
  const quarantined: QuarantinedRow[] = []
  let duplicateCount = 0
  let existingCount = 0
  let invalidCount = 0

  for (let i = 0; i < details.length; i++) {
    const d = details[i]
    if (d.status === 'VALID') {
      validIndices.push(i)
    } else {
      if (d.category === 'DUPLICATE_IN_FILE') duplicateCount++
      else if (d.category === 'ALREADY_EXISTS') existingCount++
      else invalidCount++
      quarantined.push({
        rowNumber: i + 1,
        identifier: pickIdentifier(rows[i], i),
        category: d.category || 'INVALID',
        reason: d.reason || 'Data dikarantina',
        raw: rows[i],
        ...(d.existingId !== undefined ? { existingId: d.existingId } : {}),
        ...(d.canUpdate !== undefined ? { canUpdate: d.canUpdate } : {}),
        ...(d.changes !== undefined ? { changes: d.changes } : {}),
      })
    }
  }

  const quarantinedCount = quarantined.length
  return {
    summary: {
      errors,
      details,
      validCount: validIndices.length,
      quarantinedCount,
      duplicateCount,
      existingCount,
      invalidCount,
      errorCount: quarantinedCount,
    },
    validIndices,
    quarantined,
  }
}

// --- MODULE 0: DATA BULK IMPORT ACTIONS ---

export interface LocationImportRow {
  zone_code: string
  zone_name: string
  bin_code: string
  is_salable?: boolean | string
  description?: string
}

async function runLocationsValidation(rows: Record<string, unknown>[]) {
  const existingLocs = await prisma.storageLocation.findMany({
    select: {
      id: true,
      bin_code: true,
      zone_code: true,
      zone_name: true,
      is_salable: true,
      description: true,
    },
  })
  const dbLocMap = new Map(existingLocs.map((l) => [l.bin_code.trim().toUpperCase(), l]))
  const seen = new Map<string, number>()
  const details: RowValidationDetail[] = []

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const zone = toStr(r.zone_code).toUpperCase()
    const zoneName = toStr(r.zone_name)
    const bin = toStr(r.bin_code).toUpperCase()
    const desc = toStr(r.description)
    const rawSalable = r.is_salable ?? r.salable
    const parsedSalable = hasProvidedValue(rawSalable) ? parseOptionalBoolean(rawSalable) : null
    const issues: string[] = []
    if (!zone) issues.push('zone_code kosong')
    else if (!/^[A-Z0-9]{1,10}$/.test(zone)) {
      issues.push(`zone_code "${zone}" harus huruf/angka 1-10 karakter`)
    }
    if (!zoneName) issues.push('zone_name kosong')
    if (!bin) issues.push('bin_code kosong')
    else if (!/^[A-Z0-9]+-[A-Z0-9-]+$/.test(bin)) {
      issues.push(`bin_code "${bin}" harus format KODEZONA-RAK (contoh: 01-A, 04-A)`)
    } else if (zone && !bin.startsWith(`${zone}-`)) {
      issues.push(`bin_code harus diawali ${zone}-`)
    }
    if (hasProvidedValue(rawSalable) && parsedSalable === null) {
      issues.push(`is_salable "${toStr(rawSalable)}" tidak valid (gunakan YA/TIDAK atau TRUE/FALSE)`)
    }

    if (issues.length > 0) {
      details.push(makeValidationDetail(i, 'INVALID', issues.join('; ')))
    } else if (seen.has(bin)) {
      details.push(
        makeValidationDetail(
          i,
          'DUPLICATE_IN_FILE',
          `bin_code "${bin}" duplikat di file (baris #${seen.get(bin)}) — dikarantina`
        )
      )
    } else if (dbLocMap.has(bin)) {
      const existing = dbLocMap.get(bin)!
      const diffs: QuarantineFieldDiff[] = []
      collectFieldDiff(diffs, 'zone_code', 'Zone', existing.zone_code, zone)
      collectFieldDiff(diffs, 'zone_name', 'Nama Zona', existing.zone_name, zoneName)
      if (parsedSalable !== null) {
        collectFieldDiff(
          diffs,
          'is_salable',
          'Status Salable',
          existing.is_salable ? 'SALABLE' : 'NON-SALABLE',
          parsedSalable ? 'SALABLE' : 'NON-SALABLE'
        )
      }
      collectFieldDiff(diffs, 'description', 'Deskripsi', existing.description || '', desc)
      details.push(
        makeValidationDetail(
          i,
          'ALREADY_EXISTS',
          appendDiffSummary(`bin_code "${bin}" sudah ada di Master Lokasi — dikarantina`, diffs),
          { existingId: existing.id, canUpdate: true, changes: diffs }
        )
      )
    } else {
      seen.set(bin, i + 1)
      details.push(makeValidationDetail(i, null, null))
    }
  }

  return summarizeValidation(rows, details, (r, idx) => toStr(r.bin_code) || `Baris ${idx + 1}`)
}

export async function bulkImportLocations(rows: LocationImportRow[]): Promise<BulkImportResult> {
  try {
    const guard = await requireModuleAction('IMPORT', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const rawRows = rows as unknown as Record<string, unknown>[]
    const { validIndices, quarantined } = await runLocationsValidation(rawRows)

    let imported = 0
    if (validIndices.length > 0) {
      await prisma.$transaction(async (tx) => {
        for (const i of validIndices) {
          const row = rows[i]
          const raw = rawRows[i]
          const zone = toStr(row.zone_code).toUpperCase()
          const bin = toStr(row.bin_code).toUpperCase()
          const rawSalable = raw.is_salable ?? raw.salable
          const parsedBool = hasProvidedValue(rawSalable) ? parseOptionalBoolean(rawSalable) : null
          const is_salable = parsedBool !== null ? parsedBool : !['23', '25', '27'].includes(zone)
          await tx.storageLocation.create({
            data: {
              zone_code: zone,
              zone_name: toStr(row.zone_name),
              bin_code: bin,
              is_salable,
              description: toStr(row.description) || null,
            },
          })
          imported++
        }
      })
      safeRevalidatePath('/master')
      safeRevalidatePath('/import')
      await recordAuditLog({
        actor: guard.actor,
        action: 'BULK_IMPORT_LOCATIONS',
        entity_type: 'StorageLocation',
        summary: `Import massal ${imported} lokasi rak (${quarantined.length} karantina)`,
        after_data: { imported, quarantinedCount: quarantined.length },
      })
    }

    return {
      success: true,
      count: imported,
      processedRows: imported,
      quarantinedCount: quarantined.length,
      quarantined,
    }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export interface ItemImportRow {
  item_code: string
  item_name: string
  category?: string
  kategori?: string
  drug_class?: string
  golongan_obat?: string
  golongan?: string
  uom?: string
  default_zone_code?: string
  min_stock?: number
  return_window_days?: number | string
  batas_retur?: number | string
  harga?: number | string
  price?: number | string
  cost_price?: number
  sale_price?: number
  is_active?: boolean | string
  status?: string
  // Support standard Products & Services columns directly
  '*ItemCode'?: string
  ItemCode?: string
  ItemName?: string
  PurchasesUnitPrice?: number | string
  SalesUnitPrice?: number | string
}

async function runItemsValidation(rows: Record<string, unknown>[]) {
  const existingItems = await prisma.masterItem.findMany({
    select: {
      id: true,
      item_code: true,
      item_name: true,
      category: true,
      drug_class: true,
      uom: true,
      default_zone_code: true,
      min_stock: true,
      return_window_days: true,
      cost_price: true,
      sale_price: true,
      is_active: true,
    },
  })
  const dbItemMap = new Map(existingItems.map((i) => [i.item_code.trim().toUpperCase(), i]))
  const seen = new Map<string, number>()
  const details: RowValidationDetail[] = []

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const code = toStr(r.item_code || r['*ItemCode'] || r.ItemCode)
    const name = toStr(r.item_name || r.ItemName)
    const zone = toStr(r.default_zone_code).toUpperCase()
    const uom = toStr(r.uom)
    const rawCat = toStr(r.category ?? r.kategori)
    const parsedCat = rawCat ? normalizeItemCategory(rawCat) : null
    const rawDrugClass = toStr(r.drug_class ?? r.golongan_obat ?? r.golongan)
    const parsedDrugClass = rawDrugClass ? normalizeDrugClass(rawDrugClass) : null
    const rawRetWin = r.return_window_days ?? r.batas_retur
    const rawPrice = r.harga ?? r.price ?? r.sale_price ?? r.SalesUnitPrice
    const rawActive = r.is_active ?? r.status
    const parsedActive = hasProvidedValue(rawActive) ? parseOptionalBoolean(rawActive) : null
    const issues: string[] = []
    if (!code) issues.push('item_code kosong')
    if (!name) issues.push('item_name kosong')
    if (zone && !/^[A-Z0-9]{1,10}$/.test(zone)) {
      issues.push(`default_zone_code "${zone}" harus huruf/angka 1-10 karakter`)
    }
    if (rawCat && !parsedCat) {
      issues.push(`category "${rawCat}" harus OBAT/ALKES/KOSMETIKA/LAINNYA`)
    }
    if (rawDrugClass && !parsedDrugClass) {
      issues.push(`drug_class "${rawDrugClass}" harus REGULER/PREKURSOR/PSIKOTROPIKA/OOT/NARKOTIKA`)
    }
    if (hasProvidedValue(rawRetWin) && (isNaN(Number(rawRetWin)) || Number(rawRetWin) < 0 || !Number.isInteger(Number(rawRetWin)))) {
      issues.push('return_window_days harus bilangan bulat >= 0')
    }
    if (hasProvidedValue(rawActive) && parsedActive === null) {
      issues.push(`status "${toStr(rawActive)}" tidak valid`)
    }
    for (const f of ['min_stock', 'harga', 'price', 'cost_price', 'sale_price'] as const) {
      if (r[f] !== undefined && r[f] !== '' && (isNaN(Number(r[f])) || Number(r[f]) < 0)) {
        issues.push(`${f} harus angka >= 0`)
      }
    }

    const codeUpper = code.toUpperCase()
    if (issues.length > 0) {
      details.push(makeValidationDetail(i, 'INVALID', issues.join('; ')))
    } else if (seen.has(codeUpper)) {
      details.push(
        makeValidationDetail(
          i,
          'DUPLICATE_IN_FILE',
          `item_code "${code}" duplikat di file (baris #${seen.get(codeUpper)}) — dikarantina`
        )
      )
    } else if (dbItemMap.has(codeUpper)) {
      const existing = dbItemMap.get(codeUpper)!
      const diffs: QuarantineFieldDiff[] = []
      collectFieldDiff(diffs, 'item_name', 'Nama Item', existing.item_name, name)
      if (parsedCat) {
        collectFieldDiff(
          diffs,
          'category',
          'Kategori',
          getItemCategoryLabel(existing.category),
          getItemCategoryLabel(parsedCat)
        )
      }
      if (parsedDrugClass) {
        const effCat = parsedCat || existing.category
        const normIncomingDC: DrugClass = effCat === 'OBAT' ? parsedDrugClass : 'REGULER'
        collectFieldDiff(
          diffs,
          'drug_class',
          'Golongan Obat',
          getDrugClassLabel(existing.drug_class),
          getDrugClassLabel(normIncomingDC)
        )
      }
      collectFieldDiff(diffs, 'uom', 'Satuan', existing.uom, uom)
      collectFieldDiff(diffs, 'default_zone_code', 'Zone', existing.default_zone_code, zone)
      if (hasProvidedValue(r.min_stock)) {
        collectFieldDiff(diffs, 'min_stock', 'Min Stok', String(existing.min_stock), String(Number(r.min_stock)))
      }
      if (hasProvidedValue(rawRetWin)) {
        collectFieldDiff(diffs, 'return_window_days', 'Batas Retur (Hari)', String(existing.return_window_days), String(Number(rawRetWin)))
      }
      if (hasProvidedValue(rawPrice) && !isNaN(Number(rawPrice))) {
        collectFieldDiff(diffs, 'sale_price', 'Harga', String(existing.sale_price), String(Number(rawPrice)))
      }
      if (parsedActive !== null) {
        collectFieldDiff(
          diffs,
          'is_active',
          'Status',
          existing.is_active ? 'ACTIVE' : 'INACTIVE',
          parsedActive ? 'ACTIVE' : 'INACTIVE'
        )
      }
      details.push(
        makeValidationDetail(
          i,
          'ALREADY_EXISTS',
          appendDiffSummary(`item_code "${code}" sudah ada di Master Item — dikarantina`, diffs),
          { existingId: existing.id, canUpdate: true, changes: diffs }
        )
      )
    } else {
      seen.set(codeUpper, i + 1)
      details.push(makeValidationDetail(i, null, null))
    }
  }

  return summarizeValidation(
    rows,
    details,
    (r, idx) => toStr(r.item_code || r['*ItemCode'] || r.ItemCode) || `Baris ${idx + 1}`
  )
}

export async function bulkImportItems(rows: ItemImportRow[]): Promise<BulkImportResult> {
  try {
    const guard = await requireModuleAction('IMPORT', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const rawRows = rows as unknown as Record<string, unknown>[]
    const { validIndices, quarantined } = await runItemsValidation(rawRows)

    let imported = 0
    if (validIndices.length > 0) {
      await prisma.$transaction(async (tx) => {
        for (const i of validIndices) {
          const row = rows[i]
          const r = rawRows[i]
          const code = toStr(row.item_code || row['*ItemCode'] || row.ItemCode)
          const name = toStr(row.item_name || row.ItemName)
          const rawCat = toStr(row.category ?? row.kategori)
          const category: ItemCategory = (rawCat ? normalizeItemCategory(rawCat) : null) || 'LAINNYA'
          const rawDC = toStr(r.drug_class ?? r.golongan_obat ?? r.golongan)
          const drugClass: DrugClass =
            category === 'OBAT' ? normalizeDrugClass(rawDC) || 'REGULER' : 'REGULER'
          const uom = toStr(row.uom) || 'Unit'
          const zone = toStr(row.default_zone_code).toUpperCase() || '03'
          const minStock = Number(row.min_stock || 0)
          const rawRetWin = r.return_window_days ?? r.batas_retur
          const returnWindowDays =
            hasProvidedValue(rawRetWin) && !isNaN(Number(rawRetWin)) ? Number(rawRetWin) : 90
          const rawPrice = row.harga ?? row.price ?? row.sale_price ?? row.SalesUnitPrice
          const salePrice = hasProvidedValue(rawPrice) && !isNaN(Number(rawPrice)) ? Number(rawPrice) : 0
          const rawCost = row.cost_price ?? row.PurchasesUnitPrice
          const costPrice = hasProvidedValue(rawCost) && !isNaN(Number(rawCost)) ? Number(rawCost) : salePrice
          const isActive = parseOptionalBoolean(row.is_active ?? row.status) ?? true

          await tx.masterItem.create({
            data: {
              item_code: code,
              item_name: name,
              category,
              drug_class: drugClass,
              uom,
              default_zone_code: zone,
              min_stock: minStock,
              return_window_days: returnWindowDays,
              cost_price: costPrice,
              sale_price: salePrice,
              is_active: isActive,
            },
          })
          imported++
        }
      })
      safeRevalidatePath('/master')
      safeRevalidatePath('/import')
      await recordAuditLog({
        actor: guard.actor,
        action: 'BULK_IMPORT_ITEMS',
        entity_type: 'MasterItem',
        summary: `Import massal ${imported} master item (${quarantined.length} karantina)`,
        after_data: { imported, quarantinedCount: quarantined.length },
      })
    }

    return {
      success: true,
      count: imported,
      processedRows: imported,
      quarantinedCount: quarantined.length,
      quarantined,
    }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export interface OpeningStockImportRow {
  item_code: string
  bin_code: string
  batch_number: string
  expired_date: string // YYYY-MM-DD
  qty_physical: number
}

async function runStockValidation(rows: Record<string, unknown>[]) {
  const [items, locs, existingBatches] = await Promise.all([
    prisma.masterItem.findMany({ select: { id: true, item_code: true } }),
    prisma.storageLocation.findMany({ select: { id: true, bin_code: true } }),
    prisma.inventoryBatch.findMany({
      select: {
        id: true,
        item_id: true,
        location_id: true,
        batch_number: true,
        expired_date: true,
        qty_physical: true,
        qty_reserved: true,
      },
    }),
  ])
  const itemMap = new Map(items.map((i) => [i.item_code.trim().toUpperCase(), i]))
  const locMap = new Map(locs.map((l) => [l.bin_code.trim().toUpperCase(), l]))
  const dbBatchMap = new Map(
    existingBatches.map((b) => [
      `${b.item_id}||${b.location_id}||${b.batch_number.trim().toUpperCase()}`,
      b,
    ])
  )
  const seen = new Map<string, number>()
  const details: RowValidationDetail[] = []

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const code = toStr(r.item_code).toUpperCase()
    const bin = toStr(r.bin_code).toUpperCase()
    const batch = toStr(r.batch_number)
    const expDate = parseImportDate(r.expired_date)
    const qty = Number(r.qty_physical)
    const issues: string[] = []

    const item = code ? itemMap.get(code) : undefined
    const loc = bin ? locMap.get(bin) : undefined
    if (!code) issues.push('item_code kosong')
    else if (!item) issues.push(`item_code ${code} tidak ada di Master Item`)
    if (!bin) issues.push('bin_code kosong')
    else if (!loc) issues.push(`bin_code ${bin} tidak ada di Master Lokasi`)
    if (!batch) issues.push('batch_number kosong')
    if (!expDate) issues.push('expired_date tidak valid (gunakan YYYY-MM-DD)')
    if (isNaN(qty) || qty <= 0 || !Number.isInteger(qty)) {
      issues.push('qty_physical harus bilangan bulat > 0')
    }

    if (issues.length > 0 || !item || !loc || !expDate) {
      details.push(makeValidationDetail(i, 'INVALID', issues.join('; ')))
      continue
    }

    const batchKey = `${item.id}||${loc.id}||${batch.toUpperCase()}`
    if (seen.has(batchKey)) {
      details.push(
        makeValidationDetail(
          i,
          'DUPLICATE_IN_FILE',
          `Batch "${batch}" item "${code}" di bin "${bin}" duplikat di file (baris #${seen.get(batchKey)}) — dikarantina`
        )
      )
    } else if (dbBatchMap.has(batchKey)) {
      const existing = dbBatchMap.get(batchKey)!
      const diffs: QuarantineFieldDiff[] = []
      collectFieldDiff(
        diffs,
        'expired_date',
        'Expired Date',
        existing.expired_date.toISOString().slice(0, 10),
        expDate.toISOString().slice(0, 10)
      )
      collectFieldDiff(diffs, 'qty_physical', 'Qty Fisik', String(existing.qty_physical), String(qty))
      const canUpdate = qty >= existing.qty_reserved
      const baseReason = canUpdate
        ? `Stok batch "${batch}" item "${code}" di bin "${bin}" sudah ada di database — dikarantina`
        : `Stok batch "${batch}" sudah ada (teralokasi ${existing.qty_reserved}, tidak dapat diturunkan ke ${qty})`
      details.push(
        makeValidationDetail(i, 'ALREADY_EXISTS', appendDiffSummary(baseReason, diffs), {
          existingId: existing.id,
          canUpdate,
          changes: diffs,
        })
      )
    } else {
      seen.set(batchKey, i + 1)
      details.push(makeValidationDetail(i, null, null))
    }
  }

  return {
    ...summarizeValidation(
      rows,
      details,
      (r, idx) => `${toStr(r.item_code)} / ${toStr(r.bin_code)} / ${toStr(r.batch_number)}` || `Baris ${idx + 1}`
    ),
    itemMap,
    locMap,
  }
}

export async function bulkImportOpeningStock(
  rows: OpeningStockImportRow[]
): Promise<BulkImportResult> {
  try {
    const guard = await requireModuleAction('IMPORT', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const rawRows = rows as unknown as Record<string, unknown>[]
    const { validIndices, quarantined, itemMap, locMap } = await runStockValidation(rawRows)

    let imported = 0
    if (validIndices.length > 0) {
      await prisma.$transaction(async (tx) => {
        for (const i of validIndices) {
          const row = rows[i]
          const item = itemMap.get(toStr(row.item_code).toUpperCase())
          const location = locMap.get(toStr(row.bin_code).toUpperCase())
          const expDate = parseImportDate(row.expired_date)
          const batch = toStr(row.batch_number)
          const qty = Number(row.qty_physical)
          if (!item || !location || !expDate) continue

          await tx.inventoryBatch.create({
            data: {
              item_id: item.id,
              location_id: location.id,
              batch_number: batch,
              expired_date: expDate,
              qty_physical: qty,
              qty_reserved: 0,
              qty_available: qty,
            },
          })

          await tx.stockMovement.create({
            data: {
              item_id: item.id,
              bin_code: location.bin_code,
              batch_number: batch,
              expired_date: expDate,
              movement_type: 'INITIAL_IMPORT',
              reference_no: 'INITIAL-STOCK-IMPORT',
              qty_change: qty,
              balance_after: qty,
              ...movementActorFields(guard.actor),
            },
          })
          imported++
        }
      })
      safeRevalidatePath('/')
      safeRevalidatePath('/stock')
      safeRevalidatePath('/reports')
      safeRevalidatePath('/import')
      await recordAuditLog({
        actor: guard.actor,
        action: 'BULK_IMPORT_STOCK',
        entity_type: 'InventoryBatch',
        summary: `Import massal ${imported} batch saldo awal stok (${quarantined.length} karantina)`,
        after_data: { imported, quarantinedCount: quarantined.length },
      })
    }

    return {
      success: true,
      count: imported,
      processedRows: imported,
      quarantinedCount: quarantined.length,
      quarantined,
    }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

// --- MASTER DATA CRUD ACTIONS ---

function revalidateItemRoutes() {
  for (const p of [
    '/master',
    '/import',
    '/purchase-orders',
    '/goods-receipt',
    '/item-requests',
    '/outbound',
    '/returns/clinic',
    '/stock',
    '/reports',
    '/',
  ]) {
    safeRevalidatePath(p)
  }
}

export async function createStorageLocation(data: {
  zone_code: string
  zone_name: string
  bin_code: string
  is_salable?: boolean
  is_dedicated_outbound?: boolean
  description?: string
}) {
  try {
    const guard = await requireModuleAction('MASTER', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const zone_code = data.zone_code.trim().toUpperCase()
    const zone_name = data.zone_name.trim()
    const bin_code = data.bin_code.trim().toUpperCase()
    if (!zone_code || !/^[A-Z0-9]{1,10}$/.test(zone_code)) {
      return { success: false, error: 'Kode zona wajib diisi (huruf/angka 1-10 karakter)' }
    }
    if (!zone_name) {
      return { success: false, error: 'Nama kategori ruangan / zona wajib diisi' }
    }
    if (!bin_code) {
      return { success: false, error: 'Kode bin / rak wajib diisi' }
    }
    const is_dedicated_outbound = Boolean(data.is_dedicated_outbound)
    const is_salable = is_dedicated_outbound
      ? false
      : typeof data.is_salable === 'boolean'
      ? data.is_salable
      : !['23', '25', '27'].includes(zone_code)
    const loc = await prisma.storageLocation.create({
      data: {
        zone_code,
        zone_name,
        bin_code,
        is_salable,
        is_dedicated_outbound,
        description: data.description?.trim() || null,
      },
    })
    for (const p of ['/master', '/import', '/goods-receipt', '/transfers', '/stock', '/item-requests', '/outbound', '/returns/clinic', '/']) {
      safeRevalidatePath(p)
    }
    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_LOCATION',
      entity_type: 'StorageLocation',
      entity_id: loc.id,
      summary: `Menambah lokasi rak ${loc.bin_code} (${loc.zone_name})`,
      after_data: loc,
    })
    return { success: true, data: loc }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function updateStorageLocation(
  id: number,
  data: {
    zone_name?: string
    description?: string | null
  }
) {
  try {
    const guard = await requireModuleAction('MASTER', 'EDIT')
    if (!guard.ok) return { success: false, error: guard.error }

    const existing = await prisma.storageLocation.findUnique({ where: { id } })
    if (!existing) return { success: false, error: 'Lokasi rak tidak ditemukan' }

    const nextZoneName =
      data.zone_name !== undefined ? data.zone_name.trim() || existing.zone_name : existing.zone_name
    const nextDescription =
      data.description !== undefined ? data.description?.trim() || null : existing.description

    const updated = await prisma.storageLocation.update({
      where: { id },
      data: {
        zone_name: nextZoneName,
        description: nextDescription,
      },
    })

    for (const p of ['/master', '/goods-receipt', '/transfers', '/stock', '/item-requests', '/outbound', '/']) {
      safeRevalidatePath(p)
    }
    await recordAuditLog({
      actor: guard.actor,
      action: 'UPDATE_LOCATION',
      entity_type: 'StorageLocation',
      entity_id: updated.id,
      summary: `Memperbarui keterangan lokasi ${updated.bin_code}: ${updated.description || updated.zone_name}`,
      before_data: existing,
      after_data: updated,
    })
    return { success: true, data: updated }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function toggleStorageLocationActive(id: number, is_active: boolean) {
  try {
    const guard = await requireModuleAction('MASTER', 'TOGGLE')
    if (!guard.ok) return { success: false, error: guard.error }

    const existing = await prisma.storageLocation.findUnique({ where: { id } })
    if (!existing) return { success: false, error: 'Lokasi rak tidak ditemukan' }

    if (!is_active) {
      const stockAgg = await prisma.inventoryBatch.aggregate({
        where: { location_id: id, qty_physical: { gt: 0 } },
        _sum: { qty_physical: true },
      })
      const activeQty = stockAgg._sum.qty_physical ?? 0
      if (activeQty > 0) {
        return {
          success: false,
          error: `Rak ${existing.bin_code} masih memiliki stok fisik (${activeQty.toLocaleString('id-ID')} unit). Kosongkan atau pindahkan stok terlebih dahulu sebelum menonaktifkan rak.`,
        }
      }
    }

    const updated = await prisma.storageLocation.update({
      where: { id },
      data: { is_active },
    })

    for (const p of ['/master', '/goods-receipt', '/transfers', '/stock', '/item-requests', '/outbound', '/']) {
      safeRevalidatePath(p)
    }
    await recordAuditLog({
      actor: guard.actor,
      action: 'TOGGLE_LOCATION_ACTIVE',
      entity_type: 'StorageLocation',
      entity_id: updated.id,
      summary: `${is_active ? 'Mengaktifkan' : 'Menonaktifkan'} lokasi rak ${updated.bin_code} (Zona ${updated.zone_code})`,
      before_data: { is_active: existing.is_active },
      after_data: { is_active: updated.is_active },
    })
    return { success: true, data: updated }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function createMasterItem(data: {
  item_code: string
  item_name: string
  category?: ItemCategory | string
  drug_class?: DrugClass | string
  uom: string
  default_zone_code: string
  min_stock?: number
  max_stock?: number
  lead_time_days?: number
  moq?: number
  pack_size?: number
  return_window_days?: number
  price?: number
  cost_price?: number
  sale_price?: number
  is_active?: boolean
}) {
  try {
    const guard = await requireModuleAction('MASTER', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const item_code = data.item_code.trim().toUpperCase()
    const item_name = data.item_name.trim()
    const uom = data.uom.trim()
    const default_zone_code = data.default_zone_code.trim().toUpperCase()
    if (!item_code || !item_name || !uom || !default_zone_code) {
      return { success: false, error: 'Kode item, nama item, satuan, dan zona standar wajib diisi' }
    }
    const rawCat = (data.category || '').toString().trim()
    const parsedCat = rawCat ? normalizeItemCategory(rawCat) : 'LAINNYA'
    if (rawCat && !parsedCat) {
      return { success: false, error: 'Kategori harus Obat, Alkes, Kosmetika, atau Lainnya' }
    }
    const category = parsedCat || 'LAINNYA'
    const rawDC = (data.drug_class || '').toString().trim()
    const parsedDC = rawDC ? normalizeDrugClass(rawDC) : 'REGULER'
    if (rawDC && !parsedDC) {
      return { success: false, error: 'Golongan obat tidak valid (Reguler/Prekursor/Psikotropika/OOT/Narkotika)' }
    }
    const drug_class: DrugClass = category === 'OBAT' ? parsedDC || 'REGULER' : 'REGULER'

    const price = Number(data.sale_price ?? data.price ?? 0)
    const minStock = Number(data.min_stock || 0)
    const maxStock = Number(data.max_stock || 0)
    const leadTimeDays = data.lead_time_days !== undefined ? Number(data.lead_time_days) : 7
    const moq = data.moq !== undefined ? Number(data.moq) : 1
    const packSize = data.pack_size !== undefined ? Number(data.pack_size) : 1
    const returnWindowDays =
      data.return_window_days !== undefined ? Number(data.return_window_days) : 90
    if (
      isNaN(price) || price < 0 ||
      isNaN(minStock) || minStock < 0 ||
      isNaN(maxStock) || maxStock < 0 ||
      isNaN(leadTimeDays) || leadTimeDays < 0 ||
      isNaN(moq) || moq < 1 ||
      isNaN(packSize) || packSize < 1 ||
      isNaN(returnWindowDays) || returnWindowDays < 0
    ) {
      return { success: false, error: 'Harga, Stok Min/Max, Lead Time, MOQ, dan Pack Size tidak valid' }
    }
    const costPrice = data.cost_price !== undefined ? Number(data.cost_price) : price

    const item = await prisma.masterItem.create({
      data: {
        item_code,
        item_name,
        category,
        drug_class,
        uom,
        default_zone_code,
        min_stock: minStock,
        max_stock: maxStock,
        lead_time_days: leadTimeDays,
        moq,
        pack_size: packSize,
        return_window_days: returnWindowDays,
        cost_price: costPrice,
        sale_price: price,
        is_active: data.is_active ?? true,
      },
    })
    revalidateItemRoutes()
    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_ITEM',
      entity_type: 'MasterItem',
      entity_id: item.id,
      summary: `Menambah master item ${item.item_code} (${item.item_name})`,
      after_data: item,
    })
    return { success: true, data: item }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function updateMasterItem(
  id: number,
  data: {
    item_code: string
    item_name: string
    category: ItemCategory
    drug_class?: DrugClass
    uom: string
    default_zone_code: string
    min_stock: number
    max_stock?: number
    lead_time_days?: number
    moq?: number
    pack_size?: number
    return_window_days?: number
    sale_price: number
    is_active?: boolean
  }
) {
  try {
    const guard = await requireModuleAction('MASTER', 'EDIT')
    if (!guard.ok) return { success: false, error: guard.error }

    const item_code = data.item_code.trim().toUpperCase()
    const item_name = data.item_name.trim()
    const uom = data.uom.trim()
    const default_zone_code = data.default_zone_code.trim().toUpperCase()
    if (!item_code || !item_name || !uom || !default_zone_code) {
      return { success: false, error: 'Kode item, nama item, satuan, dan zona standar wajib diisi' }
    }
    const parsedCat = normalizeItemCategory(data.category)
    if (!parsedCat) {
      return { success: false, error: 'Kategori harus Obat, Alkes, Kosmetika, atau Lainnya' }
    }
    const parsedDC = data.drug_class ? normalizeDrugClass(data.drug_class) : 'REGULER'
    if (data.drug_class && !parsedDC) {
      return { success: false, error: 'Golongan obat tidak valid' }
    }
    const drug_class: DrugClass = parsedCat === 'OBAT' ? parsedDC || 'REGULER' : 'REGULER'

    const minStock = Number(data.min_stock)
    const salePrice = Number(data.sale_price)
    const returnWindowDays =
      data.return_window_days !== undefined ? Number(data.return_window_days) : undefined
    if (
      isNaN(minStock) ||
      minStock < 0 ||
      isNaN(salePrice) ||
      salePrice < 0 ||
      (returnWindowDays !== undefined && (isNaN(returnWindowDays) || returnWindowDays < 0))
    ) {
      return { success: false, error: 'Harga, Minimal Stok, dan Batas Retur harus angka >= 0' }
    }

    const dupCode = await prisma.masterItem.findFirst({
      where: { item_code, id: { not: id } },
    })
    if (dupCode) {
      return { success: false, error: `Kode item ${item_code} sudah digunakan oleh item lain` }
    }

    const existing = await prisma.masterItem.findUnique({ where: { id } })
    if (!existing) {
      return { success: false, error: 'Master Item tidak ditemukan' }
    }

    const updated = await prisma.masterItem.update({
      where: { id },
      data: {
        item_code,
        item_name,
        category: parsedCat,
        drug_class,
        uom,
        default_zone_code,
        min_stock: minStock,
        ...(data.max_stock !== undefined ? { max_stock: Math.max(0, Number(data.max_stock) || 0) } : {}),
        ...(data.lead_time_days !== undefined ? { lead_time_days: Math.max(0, Number(data.lead_time_days) || 0) } : {}),
        ...(data.moq !== undefined ? { moq: Math.max(1, Number(data.moq) || 1) } : {}),
        ...(data.pack_size !== undefined ? { pack_size: Math.max(1, Number(data.pack_size) || 1) } : {}),
        ...(returnWindowDays !== undefined ? { return_window_days: returnWindowDays } : {}),
        cost_price: salePrice,
        sale_price: salePrice,
        ...(typeof data.is_active === 'boolean' ? { is_active: data.is_active } : {}),
      },
    })
    revalidateItemRoutes()
    await recordAuditLog({
      actor: guard.actor,
      action: 'UPDATE_ITEM',
      entity_type: 'MasterItem',
      entity_id: id,
      summary: `Memperbarui master item ${updated.item_code} (${updated.item_name})`,
      before_data: existing,
      after_data: updated,
    })
    return { success: true, data: updated }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function toggleMasterItemActive(id: number, is_active: boolean) {
  try {
    const guard = await requireModuleAction('MASTER', 'TOGGLE')
    if (!guard.ok) return { success: false, error: guard.error }

    const existing = await prisma.masterItem.findUnique({ where: { id } })
    if (!existing) return { success: false, error: 'Master Item tidak ditemukan' }

    const updated = await prisma.masterItem.update({
      where: { id },
      data: { is_active },
    })
    revalidateItemRoutes()
    await recordAuditLog({
      actor: guard.actor,
      action: is_active ? 'ACTIVATE_ITEM' : 'DEACTIVATE_ITEM',
      entity_type: 'MasterItem',
      entity_id: id,
      summary: `${is_active ? 'Mengaktifkan' : 'Menonaktifkan'} master item ${updated.item_code} (${updated.item_name})`,
      before_data: { is_active: existing.is_active },
      after_data: { is_active: updated.is_active },
    })
    return { success: true, data: updated }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function createContact(data: {
  contact_code: string
  name: string
  type: ContactType
  email?: string
  phone?: string
  address?: string
  pic_name?: string
}) {
  try {
    const guard = await requireModuleAction('CONTACTS', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const contact = await prisma.contact.create({
      data: {
        contact_code: data.contact_code.trim().toUpperCase(),
        name: data.name.trim(),
        type: data.type,
        email: data.email?.trim() || null,
        phone: data.phone?.trim() || null,
        address: data.address?.trim() || null,
        pic_name: data.pic_name?.trim() || null,
      },
    })
    safeRevalidatePath('/contacts')
    safeRevalidatePath('/purchase-orders')
    safeRevalidatePath('/outbound')
    safeRevalidatePath('/shipment')
    safeRevalidatePath('/item-requests')
    safeRevalidatePath('/returns/vendor')
    safeRevalidatePath('/returns/clinic')
    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_CONTACT',
      entity_type: 'Contact',
      entity_id: contact.id,
      summary: `Menambah kontak ${contact.contact_code} (${contact.name}) [${contact.type}]`,
      after_data: contact,
    })
    return { success: true, data: contact }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

type ContactLookupClient = Pick<typeof prisma, 'contact'>

async function resolveContactId(
  client: ContactLookupClient,
  name: string,
  type?: ContactType
): Promise<number | null> {
  const key = name.trim().toLowerCase()
  if (!key) return null
  const contacts = await client.contact.findMany({
    select: { id: true, contact_code: true, name: true, type: true },
  })
  const pool = type ? contacts.filter((c) => c.type === type) : contacts
  const matched =
    pool.find(
      (c) => c.name.trim().toLowerCase() === key || c.contact_code.trim().toLowerCase() === key
    ) ||
    contacts.find(
      (c) => c.name.trim().toLowerCase() === key || c.contact_code.trim().toLowerCase() === key
    )
  return matched?.id ?? null
}

export async function updateContact(
  id: number,
  data: {
    contact_code: string
    name: string
    type: ContactType
    email?: string
    phone?: string
    address?: string
    pic_name?: string
    is_active?: boolean
  }
) {
  try {
    const guard = await requireModuleAction('CONTACTS', 'EDIT')
    if (!guard.ok) return { success: false, error: guard.error }

    const prevSnapshot = await prisma.contact.findUnique({ where: { id } })
    const newName = data.name.trim()
    const newAddress = data.address?.trim() || null

    const contact = await prisma.$transaction(async (tx) => {
      const prev = await tx.contact.findUnique({ where: { id } })
      if (!prev) throw new Error('Kontak tidak ditemukan')

      const updated = await tx.contact.update({
        where: { id },
        data: {
          contact_code: data.contact_code.trim().toUpperCase(),
          name: newName,
          type: data.type,
          email: data.email?.trim() || null,
          phone: data.phone?.trim() || null,
          address: newAddress,
          pic_name: data.pic_name?.trim() || null,
          ...(typeof data.is_active === 'boolean' ? { is_active: data.is_active } : {}),
        },
      })

      const oldKey = prev.name.trim().toLowerCase()
      const codeKey = prev.contact_code.trim().toLowerCase()

      const [allPOs, allRequests, allOutbounds, allReturns, allShipments] = await Promise.all([
        tx.purchaseOrder.findMany({ select: { id: true, contact_id: true, vendor_name: true } }),
        tx.itemRequest.findMany({ select: { id: true, contact_id: true, requester_name: true } }),
        tx.outboundOrder.findMany({ select: { id: true, contact_id: true, customer_name: true } }),
        tx.returnOrder.findMany({ select: { id: true, contact_id: true, partner_name: true } }),
        tx.shipment.findMany({ select: { id: true, courier_name: true } }),
      ])

      const matchedPOIds = allPOs
        .filter((p) => {
          const n = p.vendor_name.trim().toLowerCase()
          return p.contact_id === id || n === oldKey || n === codeKey
        })
        .map((p) => p.id)
      if (matchedPOIds.length > 0) {
        await tx.purchaseOrder.updateMany({
          where: { id: { in: matchedPOIds } },
          data: { contact_id: id, vendor_name: newName },
        })
      }

      const matchedReqIds = allRequests
        .filter((r) => {
          const n = r.requester_name.trim().toLowerCase()
          return r.contact_id === id || n === oldKey || n === codeKey
        })
        .map((r) => r.id)
      if (matchedReqIds.length > 0) {
        await tx.itemRequest.updateMany({
          where: { id: { in: matchedReqIds } },
          data: {
            contact_id: id,
            requester_name: newName,
            ...(newAddress ? { destination: newAddress } : {}),
          },
        })
      }

      const matchedObIds = allOutbounds
        .filter((o) => {
          const n = o.customer_name.trim().toLowerCase()
          return o.contact_id === id || n === oldKey || n === codeKey
        })
        .map((o) => o.id)
      if (matchedObIds.length > 0) {
        await tx.outboundOrder.updateMany({
          where: { id: { in: matchedObIds } },
          data: {
            contact_id: id,
            customer_name: newName,
            ...(newAddress ? { destination: newAddress } : {}),
          },
        })
      }

      const matchedRetIds = allReturns
        .filter((r) => {
          const n = r.partner_name.trim().toLowerCase()
          return r.contact_id === id || n === oldKey || n === codeKey
        })
        .map((r) => r.id)
      if (matchedRetIds.length > 0) {
        await tx.returnOrder.updateMany({
          where: { id: { in: matchedRetIds } },
          data: { contact_id: id, partner_name: newName },
        })
      }

      const matchedShipmentIds = allShipments
        .filter((s) => {
          const n = s.courier_name.trim().toLowerCase()
          return n === oldKey || n === codeKey
        })
        .map((s) => s.id)
      if (matchedShipmentIds.length > 0) {
        await tx.shipment.updateMany({
          where: { id: { in: matchedShipmentIds } },
          data: { courier_name: newName },
        })
      }

      return updated
    })

    safeRevalidatePath('/contacts')
    safeRevalidatePath('/purchase-orders')
    safeRevalidatePath('/goods-receipt')
    safeRevalidatePath('/outbound')
    safeRevalidatePath('/shipment')
    safeRevalidatePath('/item-requests')
    safeRevalidatePath('/returns/vendor')
    safeRevalidatePath('/returns/clinic')
    safeRevalidatePath('/reports')
    safeRevalidatePath('/')
    await recordAuditLog({
      actor: guard.actor,
      action: 'UPDATE_CONTACT',
      entity_type: 'Contact',
      entity_id: id,
      summary: `Memperbarui kontak ${contact.contact_code} (${contact.name})`,
      before_data: prevSnapshot,
      after_data: contact,
    })
    return { success: true, data: contact }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function toggleContactActive(id: number, is_active: boolean) {
  try {
    const guard = await requireModuleAction('CONTACTS', 'TOGGLE')
    if (!guard.ok) return { success: false, error: guard.error }

    const prev = await prisma.contact.findUnique({ where: { id } })
    if (!prev) return { success: false, error: 'Kontak tidak ditemukan' }

    const contact = await prisma.contact.update({
      where: { id },
      data: { is_active },
    })
    safeRevalidatePath('/contacts')
    safeRevalidatePath('/purchase-orders')
    safeRevalidatePath('/outbound')
    safeRevalidatePath('/shipment')
    safeRevalidatePath('/item-requests')
    safeRevalidatePath('/returns/vendor')
    safeRevalidatePath('/returns/clinic')
    await recordAuditLog({
      actor: guard.actor,
      action: is_active ? 'ACTIVATE_CONTACT' : 'DEACTIVATE_CONTACT',
      entity_type: 'Contact',
      entity_id: id,
      summary: `${is_active ? 'Mengaktifkan' : 'Menonaktifkan'} kontak ${contact.contact_code} (${contact.name})`,
      before_data: { is_active: prev.is_active },
      after_data: { is_active: contact.is_active },
    })
    return { success: true, data: contact }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

// --- WAREHOUSE PROFILE, CDOB RULES & PARTNER LICENSES ---

function parseNullableConfigDate(raw?: string | null): Date | null {
  if (!raw || !raw.trim()) return null
  const parsed = parseImportDate(raw.trim()) ?? new Date(raw.trim())
  if (isNaN(parsed.getTime())) {
    throw new Error(`Format tanggal "${raw}" tidak valid`)
  }
  return parsed
}

async function readWarehouseConfigInternal(): Promise<WarehouseConfigDTO> {
  const row = await prisma.warehouseConfig.findUnique({ where: { id: 1 } })
  if (!row) return { ...DEFAULT_WAREHOUSE_CONFIG }
  return {
    id: row.id,
    company_name: row.company_name,
    address: row.address,
    city: row.city,
    izin_pbf: row.izin_pbf,
    izin_pbf_expiry: row.izin_pbf_expiry ? row.izin_pbf_expiry.toISOString() : null,
    izin_pak: row.izin_pak,
    izin_pak_expiry: row.izin_pak_expiry ? row.izin_pak_expiry.toISOString() : null,
    cdob_ccp: row.cdob_ccp,
    cdob_ccp_expiry: row.cdob_ccp_expiry ? row.cdob_ccp_expiry.toISOString() : null,
    cdob_ccp_active: row.cdob_ccp_active,
    cdob_lainnya: row.cdob_lainnya,
    cdob_lainnya_expiry: row.cdob_lainnya_expiry ? row.cdob_lainnya_expiry.toISOString() : null,
    cdakb_number: row.cdakb_number,
    cdakb_expiry: row.cdakb_expiry ? row.cdakb_expiry.toISOString() : null,
    cdakb_active: row.cdakb_active,
    apj_name: row.apj_name,
    apj_stra: row.apj_stra,
    apj_stra_expiry: row.apj_stra_expiry ? row.apj_stra_expiry.toISOString() : null,
    apj_sipa: row.apj_sipa,
    apj_sipa_expiry: row.apj_sipa_expiry ? row.apj_sipa_expiry.toISOString() : null,
    pjt_alkes_name: row.pjt_alkes_name,
    pjt_alkes_sip: row.pjt_alkes_sip,
    pjt_alkes_sipa_expiry: row.pjt_alkes_sipa_expiry ? row.pjt_alkes_sipa_expiry.toISOString() : null,
    pjt_alkes_stra: row.pjt_alkes_stra,
    pjt_alkes_stra_expiry: row.pjt_alkes_stra_expiry ? row.pjt_alkes_stra_expiry.toISOString() : null,
    license_alert_days: row.license_alert_days,
    block_expired_license_tx: row.block_expired_license_tx,
    min_ed_months_receive: row.min_ed_months_receive,
    block_short_ed_receive: row.block_short_ed_receive,
    min_ed_months_outbound: row.min_ed_months_outbound,
    default_return_window_days: row.default_return_window_days,
    opname_interval_days: row.opname_interval_days,
    cycle_count_enabled: row.cycle_count_enabled,
    cycle_count_schedule: (CYCLE_COUNT_SCHEDULE_OPTIONS.some((o) => o.value === row.cycle_count_schedule)
      ? row.cycle_count_schedule
      : 'TWICE_09_18') as CycleCountSchedule,
    cycle_count_blind: row.cycle_count_blind,
  }
}

export async function getWarehouseConfig(): Promise<WarehouseConfigDTO> {
  const actor = await getActionActor()
  if (!actor) return { ...DEFAULT_WAREHOUSE_CONFIG }
  return readWarehouseConfigInternal()
}

export async function updateWarehouseConfig(
  data: Omit<
    WarehouseConfigDTO,
    | 'id'
    | 'opname_interval_days'
    | 'cycle_count_enabled'
    | 'cycle_count_schedule'
    | 'cycle_count_blind'
    | 'pjt_alkes_name'
    | 'pjt_alkes_sip'
    | 'pjt_alkes_sipa_expiry'
    | 'pjt_alkes_stra'
    | 'pjt_alkes_stra_expiry'
    | 'cdob_ccp_active'
    | 'cdakb_number'
    | 'cdakb_expiry'
    | 'cdakb_active'
  > &
    Partial<
      Pick<
        WarehouseConfigDTO,
        | 'opname_interval_days'
        | 'cycle_count_enabled'
        | 'cycle_count_schedule'
        | 'cycle_count_blind'
        | 'pjt_alkes_name'
        | 'pjt_alkes_sip'
        | 'pjt_alkes_sipa_expiry'
        | 'pjt_alkes_stra'
        | 'pjt_alkes_stra_expiry'
        | 'cdob_ccp_active'
        | 'cdakb_number'
        | 'cdakb_expiry'
        | 'cdakb_active'
      >
    >
) {
  try {
    const guard = await requireModuleAction('SETTINGS', 'EDIT')
    if (!guard.ok) return { success: false, error: guard.error }

    const beforeConfig = await getWarehouseConfig()
    const company_name = data.company_name.trim()
    const address = data.address.trim()
    const city = data.city.trim() || 'Tangerang'
    const apj_name = data.apj_name.trim()
    const apj_sipa = data.apj_sipa.trim()
    if (!company_name || !address || !apj_name) {
      return { success: false, error: 'Nama perusahaan, alamat gudang, dan nama APJ wajib diisi' }
    }
    const nums = [
      Number(data.license_alert_days),
      Number(data.min_ed_months_receive),
      Number(data.min_ed_months_outbound),
      Number(data.default_return_window_days),
      Number(data.opname_interval_days ?? beforeConfig.opname_interval_days),
    ]
    if (nums.some((n) => isNaN(n) || n < 0 || !Number.isInteger(n)) || nums[4] < 1) {
      return {
        success: false,
        error: 'Parameter hari/bulan aturan gudang harus bilangan bulat >= 0 (interval opname >= 1 hari)',
      }
    }
    const scheduleVal = CYCLE_COUNT_SCHEDULE_OPTIONS.some((o) => o.value === data.cycle_count_schedule)
      ? (data.cycle_count_schedule as CycleCountSchedule)
      : beforeConfig.cycle_count_schedule

    const payload = {
      company_name,
      address,
      city,
      izin_pbf: data.izin_pbf.trim(),
      izin_pbf_expiry: parseNullableConfigDate(data.izin_pbf_expiry),
      izin_pak: data.izin_pak.trim(),
      izin_pak_expiry: parseNullableConfigDate(data.izin_pak_expiry),
      cdob_ccp: data.cdob_ccp.trim(),
      cdob_ccp_expiry: parseNullableConfigDate(data.cdob_ccp_expiry),
      cdob_ccp_active:
        typeof data.cdob_ccp_active === 'boolean'
          ? data.cdob_ccp_active
          : beforeConfig.cdob_ccp_active,
      cdob_lainnya: data.cdob_lainnya.trim(),
      cdob_lainnya_expiry: parseNullableConfigDate(data.cdob_lainnya_expiry),
      cdakb_number:
        typeof data.cdakb_number === 'string'
          ? data.cdakb_number.trim()
          : beforeConfig.cdakb_number,
      cdakb_expiry:
        data.cdakb_expiry !== undefined
          ? parseNullableConfigDate(data.cdakb_expiry)
          : parseNullableConfigDate(beforeConfig.cdakb_expiry),
      cdakb_active:
        typeof data.cdakb_active === 'boolean'
          ? data.cdakb_active
          : beforeConfig.cdakb_active,
      apj_name,
      apj_stra: data.apj_stra.trim(),
      apj_stra_expiry: parseNullableConfigDate(data.apj_stra_expiry),
      apj_sipa,
      apj_sipa_expiry: parseNullableConfigDate(data.apj_sipa_expiry),
      pjt_alkes_name: (data.pjt_alkes_name || '').trim(),
      pjt_alkes_sip: (data.pjt_alkes_sip || '').trim(),
      pjt_alkes_sipa_expiry: parseNullableConfigDate(data.pjt_alkes_sipa_expiry),
      pjt_alkes_stra: (data.pjt_alkes_stra || '').trim(),
      pjt_alkes_stra_expiry: parseNullableConfigDate(data.pjt_alkes_stra_expiry),
      license_alert_days: nums[0],
      block_expired_license_tx: Boolean(data.block_expired_license_tx),
      min_ed_months_receive: nums[1],
      block_short_ed_receive: Boolean(data.block_short_ed_receive),
      min_ed_months_outbound: nums[2],
      default_return_window_days: nums[3],
      opname_interval_days: nums[4],
      cycle_count_enabled:
        typeof data.cycle_count_enabled === 'boolean'
          ? data.cycle_count_enabled
          : beforeConfig.cycle_count_enabled,
      cycle_count_schedule: scheduleVal,
      cycle_count_blind:
        typeof data.cycle_count_blind === 'boolean'
          ? data.cycle_count_blind
          : beforeConfig.cycle_count_blind,
    }

    await prisma.warehouseConfig.upsert({
      where: { id: 1 },
      create: { id: 1, ...payload },
      update: payload,
    })

    for (const p of [
      '/',
      '/settings',
      '/contacts',
      '/purchase-orders',
      '/goods-receipt',
      '/item-requests',
      '/outbound',
      '/shipment',
      '/expiry',
    ]) {
      safeRevalidatePath(p)
    }

    const updatedConfig = await getWarehouseConfig()
    await recordAuditLog({
      actor: guard.actor,
      action: 'UPDATE_WAREHOUSE_CONFIG',
      entity_type: 'WarehouseConfig',
      entity_id: 1,
      summary: 'Memperbarui Profil Gudang, APJ & Aturan Gudang',
      before_data: beforeConfig,
      after_data: updatedConfig,
    })

    return { success: true, data: updatedConfig }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

const SAFE_LICENSE_DATA_URI_RE =
  /^data:(application\/pdf|image\/(?:png|jpeg|jpg|webp));base64,[A-Za-z0-9+/=\s]+$/

function validateLicenseAttachmentData(dataUrl?: string | null): { valid: true } | { valid: false; error: string } {
  if (!dataUrl) return { valid: true }
  if (dataUrl.length > 3_600_000) {
    return { valid: false, error: 'Ukuran lampiran maksimal 2.5 MB' }
  }
  if (!SAFE_LICENSE_DATA_URI_RE.test(dataUrl.trim())) {
    return {
      valid: false,
      error: 'Format lampiran tidak diizinkan. Hanya file PDF, PNG, JPG, atau WEBP (base64) yang diperbolehkan.',
    }
  }
  return { valid: true }
}

function sanitizeAttachmentName(name?: string | null): string | null {
  if (!name) return null
  const cleaned = name.replace(/[/\\:*?"<>|\r\n]+/g, '_').replace(/\.\.+/g, '.').trim()
  return cleaned ? cleaned.slice(0, 180) : null
}

export async function createContactLicense(data: {
  contact_id: number
  license_type: string
  license_number: string
  issued_date?: string | null
  expiry_date: string
  renewal_status?: string | null
  renewal_ref_no?: string | null
  grace_until?: string | null
  attachment_name?: string | null
  attachment_data?: string | null
  notes?: string | null
}) {
  try {
    const guard = await requireModuleAction('CONTACTS', 'LICENSE')
    if (!guard.ok) return { success: false, error: guard.error }

    const license_type = data.license_type.trim().toUpperCase()
    const license_number = data.license_number.trim()
    if (!data.contact_id || !license_type || !license_number) {
      return { success: false, error: 'Jenis izin dan nomor izin wajib diisi' }
    }
    const expiry_date = parseNullableConfigDate(data.expiry_date)
    if (!expiry_date) {
      return { success: false, error: 'Tanggal berakhir (masa aktif) izin wajib diisi' }
    }
    const issued_date = parseNullableConfigDate(data.issued_date)
    const renewal_status = data.renewal_status === 'IN_RENEWAL' ? 'IN_RENEWAL' : 'NONE'
    const grace_until = renewal_status === 'IN_RENEWAL' ? parseNullableConfigDate(data.grace_until) : null
    if (renewal_status === 'IN_RENEWAL' && !grace_until) {
      return { success: false, error: 'Tanggal batas masa tenggang (grace period) wajib diisi jika status Dalam Proses Perpanjangan' }
    }
    const attCheck = validateLicenseAttachmentData(data.attachment_data)
    if (!attCheck.valid) {
      return { success: false, error: attCheck.error }
    }

    const lic = await prisma.contactLicense.create({
      data: {
        contact_id: Number(data.contact_id),
        license_type,
        license_number,
        issued_date,
        expiry_date,
        renewal_status,
        renewal_ref_no: renewal_status === 'IN_RENEWAL' ? data.renewal_ref_no?.trim() || null : null,
        grace_until,
        attachment_name: sanitizeAttachmentName(data.attachment_name),
        attachment_data: data.attachment_data ? data.attachment_data.trim() : null,
        notes: data.notes?.trim() || null,
      },
    })

    for (const p of ['/contacts', '/purchase-orders', '/item-requests', '/outbound', '/']) {
      safeRevalidatePath(p)
    }
    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_LICENSE',
      entity_type: 'ContactLicense',
      entity_id: lic.id,
      summary: `Menambah izin ${lic.license_type} (${lic.license_number}) untuk kontak #${lic.contact_id}`,
      after_data: { ...lic, attachment_data: lic.attachment_data ? `[BASE64 ${lic.attachment_data.length} chars]` : null },
    })
    return { success: true, data: { ...lic, attachment_data: null } }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function getContactLicenseAttachment(id: number) {
  try {
    const guard = await requireModuleAction('CONTACTS', 'VIEW')
    if (!guard.ok) return { success: false, error: guard.error }

    const row = await prisma.contactLicense.findUnique({
      where: { id: Number(id) },
      select: {
        id: true,
        license_type: true,
        attachment_name: true,
        attachment_data: true,
      },
    })
    if (!row || !row.attachment_data) {
      return { success: false, error: 'Lampiran file tidak ditemukan untuk izin ini.' }
    }
    return {
      success: true,
      data: {
        id: row.id,
        license_type: row.license_type,
        attachment_name: row.attachment_name,
        attachment_data: row.attachment_data,
      },
    }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function updateContactLicense(
  id: number,
  data: {
    license_type: string
    license_number: string
    issued_date?: string | null
    expiry_date: string
    renewal_status?: string | null
    renewal_ref_no?: string | null
    grace_until?: string | null
    attachment_name?: string | null
    attachment_data?: string | null
    notes?: string | null
  }
) {
  try {
    const guard = await requireModuleAction('CONTACTS', 'LICENSE')
    if (!guard.ok) return { success: false, error: guard.error }

    const beforeLic = await prisma.contactLicense.findUnique({ where: { id } })
    const license_type = data.license_type.trim().toUpperCase()
    const license_number = data.license_number.trim()
    if (!license_type || !license_number) {
      return { success: false, error: 'Jenis izin dan nomor izin wajib diisi' }
    }
    const expiry_date = parseNullableConfigDate(data.expiry_date)
    if (!expiry_date) {
      return { success: false, error: 'Tanggal berakhir (masa aktif) izin wajib diisi' }
    }
    const issued_date = parseNullableConfigDate(data.issued_date)
    const renewal_status = data.renewal_status === 'IN_RENEWAL' ? 'IN_RENEWAL' : 'NONE'
    const grace_until = renewal_status === 'IN_RENEWAL' ? parseNullableConfigDate(data.grace_until) : null
    if (renewal_status === 'IN_RENEWAL' && !grace_until) {
      return { success: false, error: 'Tanggal batas masa tenggang (grace period) wajib diisi jika status Dalam Proses Perpanjangan' }
    }
    const attCheck = validateLicenseAttachmentData(data.attachment_data)
    if (!attCheck.valid) {
      return { success: false, error: attCheck.error }
    }

    const nextAttachmentName =
      data.attachment_name !== undefined
        ? sanitizeAttachmentName(data.attachment_name)
        : beforeLic?.attachment_name ?? null
    const preserveExistingAttachment =
      Boolean(nextAttachmentName) &&
      nextAttachmentName === (beforeLic?.attachment_name ?? null) &&
      !data.attachment_data

    const lic = await prisma.contactLicense.update({
      where: { id },
      data: {
        license_type,
        license_number,
        issued_date,
        expiry_date,
        renewal_status,
        renewal_ref_no: renewal_status === 'IN_RENEWAL' ? data.renewal_ref_no?.trim() || null : null,
        grace_until,
        ...(data.attachment_name !== undefined ? { attachment_name: nextAttachmentName } : {}),
        ...(preserveExistingAttachment
          ? {}
          : data.attachment_data !== undefined
          ? { attachment_data: data.attachment_data || null }
          : {}),
        notes: data.notes?.trim() || null,
      },
    })

    for (const p of ['/contacts', '/purchase-orders', '/item-requests', '/outbound', '/']) {
      safeRevalidatePath(p)
    }
    await recordAuditLog({
      actor: guard.actor,
      action: 'UPDATE_LICENSE',
      entity_type: 'ContactLicense',
      entity_id: id,
      summary: `Memperbarui izin ${lic.license_type} (${lic.license_number})`,
      before_data: beforeLic
        ? { ...beforeLic, attachment_data: beforeLic.attachment_data ? `[BASE64 ${beforeLic.attachment_data.length} chars]` : null }
        : null,
      after_data: { ...lic, attachment_data: lic.attachment_data ? `[BASE64 ${lic.attachment_data.length} chars]` : null },
    })
    return { success: true, data: { ...lic, attachment_data: null } }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function deleteContactLicense(id: number) {
  try {
    const guard = await requireModuleAction('CONTACTS', 'LICENSE')
    if (!guard.ok) return { success: false, error: guard.error }

    const prevLic = await prisma.contactLicense.findUnique({ where: { id } })
    await prisma.contactLicense.delete({ where: { id } })
    for (const p of ['/contacts', '/purchase-orders', '/item-requests', '/outbound', '/']) {
      safeRevalidatePath(p)
    }
    await recordAuditLog({
      actor: guard.actor,
      action: 'DELETE_LICENSE',
      entity_type: 'ContactLicense',
      entity_id: id,
      summary: `Menghapus izin ${prevLic?.license_type || ''} (${prevLic?.license_number || id})`,
      before_data: prevLic,
    })
    return { success: true }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

type LicenseLookupClient = Pick<typeof prisma, 'contactLicense'>

async function assertPartnerLicensesValid(
  client: LicenseLookupClient,
  contactId: number | null | undefined,
  partnerLabel: string,
  config: WarehouseConfigDTO,
  options?: {
    actor?: Parameters<typeof recordAuditLog>[0]['actor']
    override?: { enabled?: boolean; reason?: string }
    contextLabel?: string
  }
): Promise<{
  valid: boolean
  error?: string
  blockedContactId?: number
  inGracePeriod?: boolean
  overridden?: boolean
}> {
  if (!contactId || !config.block_expired_license_tx) return { valid: true }
  const licenses = await client.contactLicense.findMany({
    where: { contact_id: contactId },
    orderBy: { expiry_date: 'desc' },
  })
  if (licenses.length === 0) return { valid: true }

  // Lapisan 1: Cek hanya izin TERBARU per license_type (arsip izin lama yg sudah diganti tidak memblokir)
  const latestByType = new Map<string, (typeof licenses)[number]>()
  for (const l of licenses) {
    const key = (l.license_type || 'LAINNYA').trim().toUpperCase()
    if (!latestByType.has(key)) {
      latestByType.set(key, l)
    }
  }

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const blockingExpired: (typeof licenses)[number][] = []
  let inGracePeriod = false

  for (const l of latestByType.values()) {
    const exp = new Date(l.expiry_date)
    exp.setHours(0, 0, 0, 0)
    if (exp < today) {
      if (l.renewal_status === 'IN_RENEWAL' && l.grace_until) {
        const grace = new Date(l.grace_until)
        grace.setHours(0, 0, 0, 0)
        if (!isNaN(grace.getTime()) && grace >= today) {
          inGracePeriod = true
          continue
        }
      }
      blockingExpired.push(l)
    }
  }

  if (blockingExpired.length > 0) {
    const detail = blockingExpired
      .map((l) => `${getLicenseTypeLabel(l.license_type)} (${l.license_number})`)
      .join(', ')

    // Lapisan 3: Controlled Override khusus APJ / ADMIN dengan alasan wajib + Audit Trail
    if (options?.override?.enabled) {
      const role = (options.actor?.role || '').toUpperCase()
      const canOverride = role === 'ADMIN' || role === 'APJ'
      const reason = (options.override.reason || '').trim()
      if (!canOverride) {
        return {
          valid: false,
          blockedContactId: contactId,
          error: `Override izin kadaluarsa hanya dapat dilakukan oleh APJ atau Admin.`,
        }
      }
      if (reason.length < 5) {
        return {
          valid: false,
          blockedContactId: contactId,
          error: `Alasan override APJ wajib diisi minimal 5 karakter.`,
        }
      }
      if (options.actor) {
        await recordAuditLog({
          actor: options.actor,
          action: 'LICENSE_EXPIRY_OVERRIDE',
          entity_type: 'ContactLicense',
          entity_id: contactId,
          summary: `Override APJ izin kadaluarsa ${partnerLabel} (${detail}) pada ${options.contextLabel || 'Transaksi'}: ${reason}`,
          after_data: {
            contact_id: contactId,
            partner: partnerLabel,
            expired_licenses: detail,
            reason,
            context: options.contextLabel || 'Transaksi',
          },
        })
      }
      return { valid: true, overridden: true }
    }

    return {
      valid: false,
      blockedContactId: contactId,
      error: `Transaksi diblokir: izin ${partnerLabel} sudah kadaluarsa (${detail}). Perbarui masa aktif izin / aktifkan masa tenggang OSS di Master Kontak terlebih dahulu.`,
    }
  }

  return { valid: true, inGracePeriod }
}

// --- MODULE 1: PURCHASE ORDER ACTIONS ---

export async function createPurchaseOrder(data: {
  po_number?: string
  po_type?: POType | string
  vendor_name: string
  order_date?: string
  expected_date?: string
  payment_terms?: string
  require_approval?: boolean
  notes?: string
  license_override?: { enabled?: boolean; reason?: string }
  items: { item_id: number; qty_ordered: number; unit_price?: number }[]
}) {
  try {
    const guard = await requireModuleAction('PURCHASE_ORDERS', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const vendorName = data.vendor_name.trim()
    if (!vendorName) {
      return { success: false, error: 'Nama vendor harus diisi' }
    }

    let orderDate = new Date()
    if (data.order_date && data.order_date.trim()) {
      const parsedDate = parseImportDate(data.order_date.trim())
      if (!parsedDate) {
        return { success: false, error: 'Format Tanggal PO tidak valid' }
      }
      orderDate = parsedDate
    }

    const itemLineMap = new Map<number, { qty_ordered: number; unit_price: number }>()
    for (const i of data.items) {
      const itemId = Number(i.item_id)
      const qty = Number(i.qty_ordered)
      const unitPrice = Number(i.unit_price)
      if (itemId > 0 && Number.isInteger(qty) && qty > 0) {
        if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
          return { success: false, error: 'Harga satuan setiap item PO wajib diisi (> 0)' }
        }
        const prev = itemLineMap.get(itemId)
        itemLineMap.set(itemId, {
          qty_ordered: (prev?.qty_ordered || 0) + qty,
          unit_price: unitPrice,
        })
      }
    }
    if (itemLineMap.size === 0) {
      return { success: false, error: 'Minimal harus ada 1 item dengan qty > 0' }
    }

    const selectedItems = await prisma.masterItem.findMany({
      where: { id: { in: Array.from(itemLineMap.keys()) } },
      select: { id: true, item_code: true, item_name: true, category: true, drug_class: true, sale_price: true },
    })
    if (selectedItems.length !== itemLineMap.size) {
      return { success: false, error: 'Sebagian item tidak ditemukan di Master Item' }
    }

    // Otomatis pecah Surat Pesanan (SP) berdasarkan klasifikasi Master Item (category + drug_class)
    const spGroups = new Map<string, { spType: POType; itemIds: number[] }>()
    for (const it of selectedItems) {
      const { groupKey, spType } = getPOGroupKey(it)
      const existingGrp = spGroups.get(groupKey)
      if (existingGrp) {
        existingGrp.itemIds.push(it.id)
      } else {
        spGroups.set(groupKey, { spType, itemIds: [it.id] })
      }
    }
    const spGroupList = Array.from(spGroups.entries()).map(([groupKey, grp]) => ({
      groupKey,
      ...grp,
    }))
    const summaryPoType = deriveSummaryPOType(spGroupList.map((g) => g.spType))

    const contact_id = await resolveContactId(prisma, vendorName, 'SUPPLIER')
    const config = await getWarehouseConfig()
    const licCheck = await assertPartnerLicensesValid(
      prisma,
      contact_id,
      `Vendor "${vendorName}"`,
      config,
      { actor: guard.actor, override: data.license_override, contextLabel: 'Buat Purchase Order' }
    )
    if (!licCheck.valid) {
      return { success: false, error: licCheck.error, blockedContactId: licCheck.blockedContactId }
    }

    const customNo = data.po_number?.trim() || undefined
    const po_number = customNo || (await nextPONumber())
    if (customNo) {
      const existingPO = await prisma.purchaseOrder.findUnique({ where: { po_number } })
      if (existingPO) {
        return {
          success: false,
          error: `Nomor PO "${po_number}" sudah terdaftar. Gunakan nomor PO lain.`,
        }
      }
    }

    // Pre-generate seluruh nomor SP SEBELUM masuk prisma.$transaction (anti SQLite lock)
    const preparedSPs: { groupKey: string; spType: POType; sp_number: string; itemIds: number[] }[] = []
    for (const grp of spGroupList) {
      const sp_number = await nextSPNumberForType(grp.spType)
      preparedSPs.push({
        groupKey: grp.groupKey,
        spType: grp.spType,
        sp_number,
        itemIds: grp.itemIds,
      })
    }

    let expectedDate: Date | null = null
    if (data.expected_date && data.expected_date.trim()) {
      const parsedExp = parseImportDate(data.expected_date.trim())
      if (!parsedExp) {
        return { success: false, error: 'Format Tanggal ETA tidak valid' }
      }
      expectedDate = parsedExp
    }

    const canApprovePO = hasModuleAction(guard.actor, 'PURCHASE_ORDERS', 'APPROVE')
    const approvalStatus = !canApprovePO || data.require_approval ? 'PENDING_APPROVAL' : 'APPROVED'

    const po = await prisma.$transaction(async (tx) => {
      const created = await tx.purchaseOrder.create({
        data: {
          po_number,
          po_type: summaryPoType,
          contact_id,
          vendor_name: vendorName,
          order_date: orderDate,
          expected_date: expectedDate,
          payment_terms: data.payment_terms?.trim() || null,
          status: 'OPEN',
          approval_status: approvalStatus,
          approved_by: approvalStatus === 'APPROVED' ? guard.actor.full_name : null,
          approved_at: approvalStatus === 'APPROVED' ? new Date() : null,
          notes: data.notes?.trim() || null,
        },
      })

      for (const spDef of preparedSPs) {
        const createdSP = await tx.purchaseOrderSP.create({
          data: {
            po_id: created.id,
            sp_number: spDef.sp_number,
            sp_type: spDef.spType,
          },
        })
        await tx.purchaseOrderItem.createMany({
          data: spDef.itemIds.map((item_id) => {
            const line = itemLineMap.get(item_id)!
            return {
              po_id: created.id,
              sp_id: createdSP.id,
              item_id,
              qty_ordered: line.qty_ordered,
              qty_received: 0,
              unit_price: line.unit_price,
            }
          }),
        })
      }

      if (approvalStatus === 'APPROVED') {
        for (const [item_id, line] of itemLineMap.entries()) {
          await tx.masterItem.update({
            where: { id: item_id },
            data: { sale_price: line.unit_price },
          })
        }
      }

      return tx.purchaseOrder.findUniqueOrThrow({
        where: { id: created.id },
        include: { items: true, sps: { orderBy: { id: 'asc' } } },
      })
    })
    safeRevalidatePath('/purchase-orders')
    safeRevalidatePath('/planning')
    safeRevalidatePath('/goods-receipt')
    safeRevalidatePath('/reports')
    safeRevalidatePath('/master')
    safeRevalidatePath('/stock')
    safeRevalidatePath('/')
    const spNumbersSummary = po.sps.map((s) => s.sp_number).join(', ')
    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_PO',
      entity_type: 'PurchaseOrder',
      entity_id: po.id,
      summary: `Membuat PO ${po.po_number} (${vendorName}) dengan ${po.sps.length} SP: ${spNumbersSummary}`,
      after_data: po,
    })
    return { success: true, data: po }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function approvePurchaseOrder(poId: number) {
  try {
    const guard = await requireModuleAction('PURCHASE_ORDERS', 'APPROVE')
    if (!guard.ok) return { success: false, error: guard.error }

    const existing = await prisma.purchaseOrder.findUnique({
      where: { id: poId },
      include: { items: true },
    })
    if (!existing) return { success: false, error: 'Purchase Order tidak ditemukan' }
    if (existing.approval_status === 'APPROVED') {
      return { success: false, error: `PO ${existing.po_number} sudah berstatus APPROVED` }
    }

    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.purchaseOrder.updateMany({
        where: { id: poId, approval_status: { not: 'APPROVED' } },
        data: {
          approval_status: 'APPROVED',
          approved_by: guard.actor.full_name,
          approved_at: new Date(),
        },
      })
      if (claimed.count === 0) {
        throw new Error(`PO ${existing.po_number} sudah berstatus APPROVED`)
      }

      for (const line of existing.items) {
        if (Number.isFinite(line.unit_price) && line.unit_price > 0) {
          await tx.masterItem.update({
            where: { id: line.item_id },
            data: { sale_price: line.unit_price },
          })
        }
      }

      return tx.purchaseOrder.findUniqueOrThrow({ where: { id: poId } })
    })
    for (const p of ['/purchase-orders', '/planning', '/goods-receipt', '/reports', '/']) {
      safeRevalidatePath(p)
    }
    await recordAuditLog({
      actor: guard.actor,
      action: 'APPROVE_PO',
      entity_type: 'PurchaseOrder',
      entity_id: updated.id,
      summary: `Menyetujui PO ${updated.po_number} (${updated.vendor_name})`,
      before_data: { approval_status: existing.approval_status },
      after_data: { approval_status: updated.approval_status, approved_by: updated.approved_by },
    })
    return { success: true, data: updated }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function rejectPurchaseOrder(poId: number, reason: string) {
  try {
    const guard = await requireModuleAction('PURCHASE_ORDERS', 'APPROVE')
    if (!guard.ok) return { success: false, error: guard.error }

    const cleanReason = (reason || '').trim()
    if (!cleanReason) return { success: false, error: 'Alasan penolakan PO wajib diisi' }

    const existing = await prisma.purchaseOrder.findUnique({ where: { id: poId } })
    if (!existing) return { success: false, error: 'Purchase Order tidak ditemukan' }
    if (existing.status === 'COMPLETED' || existing.status === 'PARTIAL') {
      return { success: false, error: `PO ${existing.po_number} sudah memiliki penerimaan GRN` }
    }

    const updated = await prisma.purchaseOrder.update({
      where: { id: poId },
      data: {
        approval_status: 'REJECTED',
        status: 'CLOSED',
        approved_by: guard.actor.full_name,
        approved_at: new Date(),
        notes: existing.notes ? `${existing.notes}\n[DITOLAK] ${cleanReason}` : `[DITOLAK] ${cleanReason}`,
      },
    })
    for (const p of ['/purchase-orders', '/planning', '/goods-receipt', '/reports', '/']) {
      safeRevalidatePath(p)
    }
    await recordAuditLog({
      actor: guard.actor,
      action: 'REJECT_PO',
      entity_type: 'PurchaseOrder',
      entity_id: updated.id,
      summary: `Menolak PO ${updated.po_number}: ${cleanReason}`,
      before_data: { approval_status: existing.approval_status, status: existing.status },
      after_data: { approval_status: updated.approval_status, status: updated.status },
    })
    return { success: true, data: updated }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function createDraftPOFromPlanner(data: {
  vendor_name: string
  expected_date?: string
  payment_terms?: string
  notes?: string
  items: { item_id: number; qty_ordered: number }[]
}) {
  try {
    const guard = await requireModuleAction('PLANNING', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const vendorName = data.vendor_name.trim()
    if (!vendorName) return { success: false, error: 'Vendor wajib dipilih' }

    const validItems = data.items.filter((x) => Number(x.item_id) > 0 && Number(x.qty_ordered) > 0)
    if (validItems.length === 0) return { success: false, error: 'Pilih minimal 1 SKU dengan qty > 0' }

    const masterRows = await prisma.masterItem.findMany({
      where: { id: { in: validItems.map((x) => Number(x.item_id)) } },
      select: { id: true, item_code: true, item_name: true, category: true, drug_class: true, cost_price: true, sale_price: true, lead_time_days: true },
    })
    const masterMap = new Map(masterRows.map((m) => [m.id, m]))
    const contact_id = await resolveContactId(prisma, vendorName, 'SUPPLIER')

    const spGroups = new Map<
      string,
      {
        spType: POType
        lines: { item_id: number; qty_ordered: number; unit_price: number; lead_time_days: number }[]
      }
    >()
    for (const it of validItems) {
      const m = masterMap.get(Number(it.item_id))
      if (!m) continue
      const { groupKey, spType } = getPOGroupKey(m)
      const grp = spGroups.get(groupKey) || { spType, lines: [] }
      const price = Number(m.cost_price > 0 ? m.cost_price : m.sale_price > 0 ? m.sale_price : 1)
      grp.lines.push({
        item_id: m.id,
        qty_ordered: Math.round(Number(it.qty_ordered)),
        unit_price: price,
        lead_time_days: m.lead_time_days || 7,
      })
      spGroups.set(groupKey, grp)
    }

    const now = new Date()
    const explicitExp = data.expected_date?.trim() ? parseImportDate(data.expected_date.trim()) : null
    const allLines = Array.from(spGroups.values()).flatMap((g) => g.lines)
    const maxLead = Math.max(...allLines.map((l) => l.lead_time_days), 7)
    const eta = explicitExp || new Date(now.getTime() + maxLead * 86400000)

    const po_number = await nextPONumber()
    const summaryPoType = deriveSummaryPOType(Array.from(spGroups.values()).map((g) => g.spType))
    const preparedSPs: {
      spType: POType
      sp_number: string
      lines: { item_id: number; qty_ordered: number; unit_price: number }[]
    }[] = []
    for (const grp of spGroups.values()) {
      const sp_number = await nextSPNumberForType(grp.spType)
      preparedSPs.push({ spType: grp.spType, sp_number, lines: grp.lines })
    }

    const created = await prisma.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.create({
        data: {
          po_number,
          po_type: summaryPoType,
          contact_id,
          vendor_name: vendorName,
          order_date: now,
          expected_date: eta,
          payment_terms: data.payment_terms?.trim() || null,
          status: 'OPEN',
          approval_status: 'PENDING_APPROVAL',
          notes: data.notes?.trim() || 'Draft PO dari Supply Planner (Menunggu Approval Procurement)',
        },
      })
      for (const spDef of preparedSPs) {
        const createdSP = await tx.purchaseOrderSP.create({
          data: {
            po_id: po.id,
            sp_number: spDef.sp_number,
            sp_type: spDef.spType,
          },
        })
        await tx.purchaseOrderItem.createMany({
          data: spDef.lines.map((l) => ({
            po_id: po.id,
            sp_id: createdSP.id,
            item_id: l.item_id,
            qty_ordered: l.qty_ordered,
            qty_received: 0,
            unit_price: l.unit_price,
          })),
        })
      }
      return po
    })
    const createdNumbers = [created.po_number]

    for (const p of ['/purchase-orders', '/planning', '/reports', '/']) {
      safeRevalidatePath(p)
    }
    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_DRAFT_PO_PLANNER',
      entity_type: 'PurchaseOrder',
      entity_id: createdNumbers.join(','),
      summary: `Membuat Draft PO dari Planner (${createdNumbers.join(', ')}) untuk ${vendorName}`,
      after_data: { po_numbers: createdNumbers, vendor_name: vendorName, item_count: validItems.length },
    })
    return { success: true, po_numbers: createdNumbers }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function updatePurchaseOrder(data: {
  id: number
  po_number?: string
  po_type?: POType | string
  vendor_name: string
  order_date?: string
  expected_date?: string
  payment_terms?: string
  notes?: string
  items: { item_id: number; qty_ordered: number; unit_price?: number }[]
}) {
  try {
    const guard = await requireModuleAction('PURCHASE_ORDERS', 'EDIT')
    if (!guard.ok) return { success: false, error: guard.error }

    const existing = await prisma.purchaseOrder.findUnique({
      where: { id: Number(data.id) },
      include: {
        sps: { include: { items: { select: { item_id: true } } }, orderBy: { id: 'asc' } },
        items: { include: { item: true, sp: true } },
        goodsReceipts: { select: { id: true } },
      },
    })
    if (!existing) return { success: false, error: 'Purchase Order tidak ditemukan' }
    if (existing.status === 'COMPLETED' || existing.status === 'CLOSED') {
      return {
        success: false,
        error: `PO ${existing.po_number} berstatus ${existing.status} dan tidak dapat diedit`,
      }
    }

    const hasReceived =
      existing.goodsReceipts.length > 0 || existing.items.some((it) => it.qty_received > 0)
    const canApprovePO = hasModuleAction(guard.actor, 'PURCHASE_ORDERS', 'APPROVE')
    if (hasReceived && !canApprovePO) {
      return {
        success: false,
        error: 'PO yang sudah memiliki penerimaan GRN hanya dapat diubah oleh Approver (APJ / Admin)',
      }
    }

    const vendorName = data.vendor_name.trim()
    if (!vendorName) {
      return { success: false, error: 'Nama vendor harus diisi' }
    }
    if (hasReceived && vendorName.toLowerCase() !== existing.vendor_name.trim().toLowerCase()) {
      return {
        success: false,
        error: 'Vendor tidak dapat diubah karena sebagian barang pada PO ini sudah diterima (GRN)',
      }
    }

    let orderDate = existing.order_date
    if (data.order_date && data.order_date.trim()) {
      const parsedDate = parseImportDate(data.order_date.trim())
      if (!parsedDate) {
        return { success: false, error: 'Format Tanggal PO tidak valid' }
      }
      orderDate = parsedDate
    }

    const itemLineMap = new Map<number, { qty_ordered: number; unit_price: number }>()
    for (const i of data.items) {
      const itemId = Number(i.item_id)
      const qty = Number(i.qty_ordered)
      const unitPrice = Number(i.unit_price)
      if (itemId > 0 && Number.isInteger(qty) && qty > 0) {
        if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
          return { success: false, error: 'Harga satuan setiap item PO wajib diisi (> 0)' }
        }
        const prev = itemLineMap.get(itemId)
        itemLineMap.set(itemId, {
          qty_ordered: (prev?.qty_ordered || 0) + qty,
          unit_price: unitPrice,
        })
      }
    }
    if (itemLineMap.size === 0) {
      return { success: false, error: 'Minimal harus ada 1 item dengan qty > 0' }
    }

    const selectedItems = await prisma.masterItem.findMany({
      where: { id: { in: Array.from(itemLineMap.keys()) } },
      select: {
        id: true,
        item_code: true,
        item_name: true,
        category: true,
        drug_class: true,
        sale_price: true,
      },
    })
    if (selectedItems.length !== itemLineMap.size) {
      return { success: false, error: 'Sebagian item tidak ditemukan di Master Item' }
    }

    // Kelompokkan item ke grup SP berdasarkan Master Item (category + drug_class)
    const spGroups = new Map<string, { spType: POType; itemIds: number[] }>()
    for (const it of selectedItems) {
      const { groupKey, spType } = getPOGroupKey(it)
      const grp = spGroups.get(groupKey)
      if (grp) grp.itemIds.push(it.id)
      else spGroups.set(groupKey, { spType, itemIds: [it.id] })
    }
    const summaryPoType = deriveSummaryPOType(Array.from(spGroups.values()).map((g) => g.spType))

    const receivedByItemId = new Map<number, { qty_received: number; item_name: string }>()
    for (const oldLine of existing.items) {
      if (oldLine.qty_received > 0) {
        const prev = receivedByItemId.get(oldLine.item_id)
        receivedByItemId.set(oldLine.item_id, {
          qty_received: (prev?.qty_received || 0) + oldLine.qty_received,
          item_name: oldLine.item.item_name,
        })
      }
    }

    for (const [itemId, rec] of receivedByItemId.entries()) {
      const nextLine = itemLineMap.get(itemId)
      if (!nextLine) {
        return {
          success: false,
          error: `Item "${rec.item_name}" sudah diterima sebanyak ${rec.qty_received} pada GRN dan tidak dapat dihapus dari PO`,
        }
      }
      if (nextLine.qty_ordered < rec.qty_received) {
        return {
          success: false,
          error: `Qty pesan untuk "${rec.item_name}" (${nextLine.qty_ordered}) tidak boleh kurang dari qty yang sudah diterima (${rec.qty_received})`,
        }
      }
    }

    const contact_id = await resolveContactId(prisma, vendorName, 'SUPPLIER')
    if (!hasReceived) {
      const config = await getWarehouseConfig()
      const licCheck = await assertPartnerLicensesValid(
        prisma,
        contact_id,
        `Vendor "${vendorName}"`,
        config
      )
      if (!licCheck.valid) {
        return { success: false, error: licCheck.error }
      }
    }

    const customNo = data.po_number?.trim()
    let nextPoNumber = existing.po_number
    if (hasReceived) {
      if (customNo && customNo !== existing.po_number) {
        return {
          success: false,
          error: 'Nomor PO tidak dapat diubah karena sebagian barang pada PO ini sudah diterima (GRN)',
        }
      }
    } else if (customNo) {
      nextPoNumber = customNo
    }

    if (nextPoNumber !== existing.po_number) {
      const conflict = await prisma.purchaseOrder.findUnique({ where: { po_number: nextPoNumber } })
      if (conflict && conflict.id !== existing.id) {
        return {
          success: false,
          error: `Nomor PO "${nextPoNumber}" sudah terdaftar. Gunakan nomor PO lain.`,
        }
      }
    }

    // Petakan existing SP berdasarkan groupKey agar nomor SP yang sudah terbit tetap dipertahankan
    const existingSPByGroupKey = new Map<string, { id: number; sp_number: string; sp_type: string }>()
    for (const sp of existing.sps) {
      if (sp.sp_type === 'NARKOTIKA') {
        const firstItemId = sp.items[0]?.item_id
        if (firstItemId) {
          existingSPByGroupKey.set(`NARKOTIKA:${firstItemId}`, sp)
        }
      } else if (!existingSPByGroupKey.has(sp.sp_type)) {
        existingSPByGroupKey.set(sp.sp_type, sp)
      }
    }

    // Pre-generate nomor SP baru (hanya untuk grup SP yang belum ada) SEBELUM transaksi
    const newSPDefs: { groupKey: string; spType: POType; sp_number: string }[] = []
    for (const [groupKey, grp] of spGroups.entries()) {
      if (!existingSPByGroupKey.has(groupKey)) {
        const sp_number = await nextSPNumberForType(grp.spType)
        newSPDefs.push({ groupKey, spType: grp.spType, sp_number })
      }
    }

    const nextItemsPlain = Array.from(itemLineMap.entries()).map(([item_id, line]) => ({
      item_id,
      qty_ordered: line.qty_ordered,
      qty_received: receivedByItemId.get(item_id)?.qty_received || 0,
      unit_price: line.unit_price,
    }))
    const totalReceived = nextItemsPlain.reduce((s, l) => s + l.qty_received, 0)
    const allFulfilled =
      totalReceived > 0 && nextItemsPlain.every((l) => l.qty_received >= l.qty_ordered)
    const nextStatus = allFulfilled ? 'COMPLETED' : totalReceived > 0 ? 'PARTIAL' : 'OPEN'

    const itemToGroupKey = new Map<number, string>()
    for (const [groupKey, grp] of spGroups.entries()) {
      for (const iid of grp.itemIds) itemToGroupKey.set(iid, groupKey)
    }

    const nextApprovalStatus =
      existing.approval_status === 'REJECTED'
        ? 'PENDING_APPROVAL'
        : !hasReceived && existing.approval_status === 'APPROVED' && !canApprovePO
        ? 'PENDING_APPROVAL'
        : existing.approval_status || 'APPROVED'

    const updated = await prisma.$transaction(
      async (tx) => {
        const resolvedSPIdByGroupKey = new Map<string, number>()
        for (const [gk, sp] of existingSPByGroupKey.entries()) {
          if (spGroups.has(gk)) resolvedSPIdByGroupKey.set(gk, sp.id)
        }
        for (const def of newSPDefs) {
          const createdSP = await tx.purchaseOrderSP.create({
            data: {
              po_id: existing.id,
              sp_number: def.sp_number,
              sp_type: def.spType,
            },
          })
          resolvedSPIdByGroupKey.set(def.groupKey, createdSP.id)
        }

        await tx.purchaseOrderItem.deleteMany({ where: { po_id: existing.id } })
        await tx.purchaseOrder.update({
          where: { id: existing.id },
          data: {
            po_number: nextPoNumber,
            po_type: summaryPoType,
            contact_id,
            vendor_name: vendorName,
            order_date: orderDate,
            expected_date:
              data.expected_date !== undefined
                ? data.expected_date.trim()
                  ? parseImportDate(data.expected_date.trim()) || existing.expected_date
                  : null
                : existing.expected_date,
            payment_terms:
              data.payment_terms !== undefined
                ? data.payment_terms.trim() || null
                : existing.payment_terms,
            status: nextStatus,
            approval_status: nextApprovalStatus,
            approved_by: nextApprovalStatus === 'APPROVED' ? existing.approved_by : null,
            approved_at: nextApprovalStatus === 'APPROVED' ? existing.approved_at : null,
            notes: data.notes?.trim() || null,
            items: {
              create: nextItemsPlain.map((l) => ({
                ...l,
                sp_id: resolvedSPIdByGroupKey.get(itemToGroupKey.get(l.item_id) || '') ?? null,
              })),
            },
          },
        })

        // Bersihkan SP lama yang sudah tidak punya item lagi
        const activeSpIds = Array.from(resolvedSPIdByGroupKey.values())
        await tx.purchaseOrderSP.deleteMany({
          where: {
            po_id: existing.id,
            id: { notIn: activeSpIds },
          },
        })

        if (nextApprovalStatus === 'APPROVED') {
          for (const [item_id, line] of itemLineMap.entries()) {
            await tx.masterItem.update({
              where: { id: item_id },
              data: { sale_price: line.unit_price },
            })
          }
        }

        return tx.purchaseOrder.findUniqueOrThrow({
          where: { id: existing.id },
          include: { items: true, sps: { orderBy: { id: 'asc' } } },
        })
      },
      { maxWait: 10000, timeout: 20000 }
    )

    for (const p of ['/purchase-orders', '/goods-receipt', '/reports', '/master', '/stock', '/']) {
      safeRevalidatePath(p)
    }

    const spSummary = updated.sps.map((s) => s.sp_number).join(', ')
    await recordAuditLog({
      actor: guard.actor,
      action: 'UPDATE_PO',
      entity_type: 'PurchaseOrder',
      entity_id: updated.id,
      summary: `Mengubah PO ${updated.po_number} (${vendorName}) — ${updated.sps.length} SP: ${spSummary}`,
      before_data: existing,
      after_data: updated,
    })

    return { success: true, data: updated }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function updatePurchaseOrderPrices(
  poId: number,
  lines: { po_item_id: number; unit_price: number }[]
) {
  try {
    const guard = await requireModuleAction('PURCHASE_ORDERS', 'EDIT')
    if (!guard.ok) return { success: false, error: guard.error }

    const po = await prisma.purchaseOrder.findUnique({
      where: { id: poId },
      include: {
        items: { include: { item: true } },
        goodsReceipts: { select: { id: true } },
      },
    })
    if (!po) return { success: false, error: 'Purchase Order tidak ditemukan' }
    if (po.status === 'CLOSED') {
      return { success: false, error: `PO ${po.po_number} berstatus CLOSED dan tidak dapat diubah` }
    }
    const canApprovePO = hasModuleAction(guard.actor, 'PURCHASE_ORDERS', 'APPROVE')
    const hasReceived =
      po.goodsReceipts.length > 0 || po.items.some((it) => it.qty_received > 0)
    if (hasReceived && !canApprovePO) {
      return {
        success: false,
        error: 'Harga PO yang sudah memiliki penerimaan GRN hanya dapat diubah oleh Approver (APJ / Admin)',
      }
    }
    const nextApprovalStatus =
      po.approval_status === 'REJECTED'
        ? 'PENDING_APPROVAL'
        : !hasReceived && po.approval_status === 'APPROVED' && !canApprovePO
        ? 'PENDING_APPROVAL'
        : po.approval_status || 'APPROVED'

    const lineMap = new Map(po.items.map((pi) => [pi.id, pi]))
    const updates: { po_item_id: number; item_id: number; old_price: number; new_price: number }[] = []

    for (const row of lines) {
      const existing = lineMap.get(Number(row.po_item_id))
      if (!existing) continue
      const nextPrice = Number(row.unit_price)
      if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
        return {
          success: false,
          error: `Harga satuan untuk ${existing.item.item_name} harus > 0`,
        }
      }
      updates.push({
        po_item_id: existing.id,
        item_id: existing.item_id,
        old_price: existing.unit_price,
        new_price: nextPrice,
      })
    }

    if (updates.length === 0) {
      return { success: false, error: 'Tidak ada baris item PO yang diperbarui' }
    }

    await prisma.$transaction(async (tx) => {
      if (nextApprovalStatus !== po.approval_status) {
        await tx.purchaseOrder.update({
          where: { id: po.id },
          data: {
            approval_status: nextApprovalStatus,
            approved_by: nextApprovalStatus === 'APPROVED' ? po.approved_by : null,
            approved_at: nextApprovalStatus === 'APPROVED' ? po.approved_at : null,
          },
        })
      }
      for (const u of updates) {
        await tx.purchaseOrderItem.update({
          where: { id: u.po_item_id },
          data: { unit_price: u.new_price },
        })
        if (nextApprovalStatus === 'APPROVED') {
          await tx.masterItem.update({
            where: { id: u.item_id },
            data: { sale_price: u.new_price },
          })
        }
      }
    })

    for (const p of ['/purchase-orders', '/master', '/stock', '/']) {
      safeRevalidatePath(p)
    }

    await recordAuditLog({
      actor: guard.actor,
      action: 'UPDATE_PO_PRICE',
      entity_type: 'PurchaseOrder',
      entity_id: po.id,
      summary: `Mengubah harga satuan pada PO ${po.po_number} (${updates.length} item) & update harga master`,
      before_data: updates.map((u) => ({ po_item_id: u.po_item_id, unit_price: u.old_price })),
      after_data: updates.map((u) => ({ po_item_id: u.po_item_id, unit_price: u.new_price })),
    })

    return { success: true }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function closePurchaseOrder(poId: number, reason: string) {
  try {
    const guard = await requireModuleAction('PURCHASE_ORDERS', 'CLOSE')
    if (!guard.ok) return { success: false, error: guard.error }

    const cleanReason = reason.trim()
    if (!cleanReason) {
      return { success: false, error: 'Alasan penutupan PO wajib diisi' }
    }

    const po = await prisma.purchaseOrder.findUnique({ where: { id: poId } })
    if (!po) return { success: false, error: 'Purchase Order tidak ditemukan' }
    if (po.status === 'CLOSED') {
      return { success: false, error: `PO ${po.po_number} sudah berstatus CLOSED` }
    }
    if (po.status === 'COMPLETED') {
      return { success: false, error: `PO ${po.po_number} sudah COMPLETED` }
    }

    const nextNotes = po.notes ? `${po.notes} | CLOSED: ${cleanReason}` : `CLOSED: ${cleanReason}`

    await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: {
        status: 'CLOSED',
        notes: nextNotes,
      },
    })

    for (const p of ['/purchase-orders', '/goods-receipt', '/reports', '/']) {
      safeRevalidatePath(p)
    }

    await recordAuditLog({
      actor: guard.actor,
      action: 'CLOSE_PO',
      entity_type: 'PurchaseOrder',
      entity_id: po.id,
      summary: `Menutup PO ${po.po_number}: ${cleanReason}`,
      before_data: { status: po.status, notes: po.notes },
      after_data: { status: 'CLOSED', reason: cleanReason },
    })

    return { success: true }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export interface POImportRow {
  po_number?: string | number
  no_po?: string | number
  po_type?: string
  jenis_sp?: string
  vendor_name?: string
  supplier?: string
  vendor?: string
  order_date?: string | number
  tanggal?: string | number
  notes?: string
  catatan?: string
  item_code?: string
  qty_ordered?: number | string
  qty?: number | string
  unit_price?: number | string
  harga?: number | string
  harga_satuan?: number | string
}

function normalizePOImportRow(row: Record<string, unknown>) {
  const poNo = toStr(row.po_number ?? row.no_po)
  const rawPoType = toStr(row.po_type ?? row.jenis_sp)
  const vendor = toStr(row.vendor_name ?? row.supplier ?? row.vendor)
  const dateRaw = row.order_date ?? row.tanggal
  const hasDate = dateRaw !== null && dateRaw !== undefined && toStr(dateRaw) !== ''
  const parsedDate = hasDate ? parseImportDate(dateRaw) : null
  const notes = toStr(row.notes ?? row.catatan)
  const code = toStr(row.item_code).toUpperCase()
  const qty = Number(row.qty_ordered ?? row.qty ?? 0)
  const rawPrice = row.unit_price ?? row.harga ?? row.harga_satuan
  const hasPrice = rawPrice !== null && rawPrice !== undefined && toStr(rawPrice) !== ''
  const unitPrice = hasPrice ? Number(rawPrice) : NaN
  return { poNo, rawPoType, vendor, hasDate, parsedDate, notes, code, qty, hasPrice, unitPrice }
}

async function runPOImportValidation(rows: Record<string, unknown>[]) {
  const [items, existingPOs] = await Promise.all([
    prisma.masterItem.findMany({
      select: { id: true, item_code: true, item_name: true, category: true, drug_class: true, sale_price: true },
    }),
    prisma.purchaseOrder.findMany({
      select: {
        id: true,
        po_number: true,
        po_type: true,
        status: true,
        vendor_name: true,
        order_date: true,
        notes: true,
        items: { select: { id: true, item_id: true, qty_ordered: true } },
      },
    }),
  ])
  const itemByCode = new Map(items.map((i) => [i.item_code.trim().toUpperCase(), i]))
  const dbPOMap = new Map(existingPOs.map((p) => [p.po_number.trim().toUpperCase(), p]))
  const dbAutoSignatureMap = new Map<string, (typeof existingPOs)[number]>()
  for (const po of existingPOs) {
    const dk = po.order_date.toISOString().slice(0, 10)
    const vKey = po.vendor_name.trim().toLowerCase()
    for (const pi of po.items) {
      dbAutoSignatureMap.set(`${vKey}||${dk}||${pi.item_id}||${pi.qty_ordered}`, po)
    }
  }

  const poVendorMap = new Map<string, string>()
  const poTypeMap = new Map<string, POType>()
  const seenItemKeys = new Map<string, number>()
  const details: RowValidationDetail[] = []

  const buildPODiffs = (
    existing: (typeof existingPOs)[number],
    vendor: string,
    notes: string,
    code: string,
    itemId: number | undefined,
    qty: number
  ): QuarantineFieldDiff[] => {
    const diffs: QuarantineFieldDiff[] = []
    collectFieldDiff(diffs, 'vendor_name', 'Vendor', existing.vendor_name, vendor)
    collectFieldDiff(diffs, 'notes', 'Catatan', existing.notes || '', notes)
    if (itemId && !isNaN(qty) && qty > 0) {
      const line = existing.items.find((pi) => pi.item_id === itemId)
      if (line) {
        collectFieldDiff(diffs, 'qty_ordered', `Qty ${code}`, String(line.qty_ordered), String(qty))
      } else {
        diffs.push({
          field: 'qty_ordered',
          label: `Item ${code}`,
          currentValue: '(belum ada)',
          incomingValue: String(qty),
        })
      }
    }
    return diffs
  }

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const { poNo, rawPoType, vendor, hasDate, parsedDate, notes, code, qty, hasPrice, unitPrice } = normalizePOImportRow(r)
    const issues: string[] = []
    const parsedPoType = rawPoType ? normalizePOType(rawPoType) : null

    if (!vendor) issues.push('vendor_name kosong')
    if (!code) issues.push('item_code kosong')
    else if (!itemByCode.has(code)) issues.push(`item_code "${code}" tidak ada di Master Item`)
    if (rawPoType && !parsedPoType) {
      issues.push(`jenis_sp "${rawPoType}" tidak valid (REGULER/PREKURSOR/PSIKOTROPIKA/OOT/NARKOTIKA/ALKES)`)
    }
    if (isNaN(qty) || qty <= 0 || !Number.isInteger(qty)) {
      issues.push('qty_ordered harus bilangan bulat > 0')
    }
    if (hasPrice && (!Number.isFinite(unitPrice) || unitPrice <= 0)) {
      issues.push('unit_price harus angka > 0')
    } else if (!hasPrice && code && itemByCode.has(code) && !(itemByCode.get(code)!.sale_price > 0)) {
      issues.push('unit_price wajib diisi (> 0) karena harga master masih 0')
    }
    if (hasDate && !parsedDate) {
      issues.push('order_date tidak valid (gunakan YYYY-MM-DD)')
    }

    const item = code ? itemByCode.get(code) : undefined
    const effectivePoNo = poNo
    const poKey = effectivePoNo.toUpperCase()

    if (effectivePoNo && dbPOMap.has(poKey)) {
      const existing = dbPOMap.get(poKey)!
      const diffs = buildPODiffs(existing, vendor, notes, code, item?.id, qty)
      const canUpdate = existing.status === 'OPEN' && !!item && !isNaN(qty) && qty > 0 && Number.isInteger(qty)
      const baseReason =
        existing.status === 'OPEN'
          ? `po_number "${effectivePoNo}" sudah ada di database — dikarantina`
          : `po_number "${effectivePoNo}" sudah berstatus ${existing.status} (tidak bisa di-update)`
      details.push(
        makeValidationDetail(i, 'ALREADY_EXISTS', appendDiffSummary(baseReason, diffs), {
          existingId: existing.id,
          canUpdate,
          changes: diffs,
        })
      )
      continue
    }

    if (effectivePoNo && vendor) {
      const seenVendor = poVendorMap.get(poKey)
      if (seenVendor && seenVendor !== vendor.toLowerCase()) {
        issues.push(`vendor_name berbeda untuk po_number "${effectivePoNo}"`)
      } else if (!seenVendor) {
        poVendorMap.set(poKey, vendor.toLowerCase())
      }
    }

    if (issues.length > 0) {
      details.push(makeValidationDetail(i, 'INVALID', issues.join('; ')))
      continue
    }

    const effectiveDate = parsedDate || new Date()
    const dateKey = effectiveDate.toISOString().slice(0, 10)
    const groupKey = effectivePoNo
      ? `PO::${poKey}`
      : `AUTO::${vendor.toLowerCase()}||${dateKey}`
    const seenItemKey = `${groupKey}||${code}`

    if (seenItemKeys.has(seenItemKey)) {
      details.push(
        makeValidationDetail(
          i,
          'DUPLICATE_IN_FILE',
          `Duplikat item "${code}" pada ${effectivePoNo ? `PO "${effectivePoNo}"` : `vendor "${vendor}"`} di file (baris #${seenItemKeys.get(seenItemKey)}) — dikarantina`
        )
      )
      continue
    }

    if (!effectivePoNo && item) {
      const sigKey = `${vendor.toLowerCase()}||${dateKey}||${item.id}||${qty}`
      const existing = dbAutoSignatureMap.get(sigKey)
      if (existing) {
        const diffs = buildPODiffs(existing, vendor, notes, code, item.id, qty)
        details.push(
          makeValidationDetail(
            i,
            'ALREADY_EXISTS',
            appendDiffSummary(
              `PO untuk vendor "${vendor}", tanggal ${dateKey}, item "${code}" sudah ada (${existing.po_number}) — dikarantina`,
              diffs
            ),
            { existingId: existing.id, canUpdate: existing.status === 'OPEN', changes: diffs }
          )
        )
        continue
      }
    }

    seenItemKeys.set(seenItemKey, i + 1)
    details.push(makeValidationDetail(i, null, null))
  }

  return {
    ...summarizeValidation(rows, details, (r, idx) => {
      const poNo = toStr(r.po_number ?? r.no_po)
      const code = toStr(r.item_code)
      return poNo && code ? `${poNo} / ${code}` : poNo || code || `Baris ${idx + 1}`
    }),
    itemByCode,
  }
}

export async function validatePOImportRows(
  rows: Record<string, unknown>[]
): Promise<ImportValidationSummary> {
  const guard = await requireModuleAction('PURCHASE_ORDERS', 'CREATE')
  if (!guard.ok) throw new Error(guard.error)
  const { summary } = await runPOImportValidation(rows)
  return summary
}

export async function bulkImportPurchaseOrders(rows: POImportRow[]): Promise<BulkImportResult> {
  try {
    const guard = await requireModuleAction('PURCHASE_ORDERS', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    if (!rows || rows.length === 0) {
      throw new Error('Tidak ada baris Purchase Order untuk diimpor')
    }

    const rawRows = rows as unknown as Record<string, unknown>[]
    const validation = await runPOImportValidation(rawRows)

    const groups = new Map<
      string,
      {
        po_number: string | null
        vendor_name: string
        order_date: Date
        notes: string | null
        items: Map<
          number,
          { qty_ordered: number; unit_price: number; category: string; drug_class: string }
        >
      }
    >()

    for (const i of validation.validIndices) {
      const r = rawRows[i]
      const { poNo, vendor, parsedDate, notes, code, qty, hasPrice, unitPrice } = normalizePOImportRow(r)
      const item = validation.itemByCode.get(code)
      if (!item) continue
      const effectivePrice = hasPrice && Number.isFinite(unitPrice) && unitPrice > 0 ? unitPrice : item.sale_price

      const effectivePoNo = poNo
      const effectiveDate = parsedDate || new Date()
      const dateKey = effectiveDate.toISOString().slice(0, 10)
      const groupKey = effectivePoNo
        ? `PO::${effectivePoNo.toUpperCase()}`
        : `AUTO::${vendor.toLowerCase()}||${dateKey}`

      const existingGroup = groups.get(groupKey)
      if (existingGroup) {
        const prevLine = existingGroup.items.get(item.id)
        existingGroup.items.set(item.id, {
          qty_ordered: (prevLine?.qty_ordered || 0) + qty,
          unit_price: effectivePrice,
          category: item.category,
          drug_class: item.drug_class,
        })
        if (!existingGroup.notes && notes) existingGroup.notes = notes
      } else {
        const itemsMap = new Map<
          number,
          { qty_ordered: number; unit_price: number; category: string; drug_class: string }
        >()
        itemsMap.set(item.id, {
          qty_ordered: qty,
          unit_price: effectivePrice,
          category: item.category,
          drug_class: item.drug_class,
        })
        groups.set(groupKey, {
          po_number: effectivePoNo || null,
          vendor_name: vendor,
          order_date: effectiveDate,
          notes: notes || null,
          items: itemsMap,
        })
      }
    }

    const config = await getWarehouseConfig()
    for (const grp of groups.values()) {
      const cid = await resolveContactId(prisma, grp.vendor_name, 'SUPPLIER')
      const licCheck = await assertPartnerLicensesValid(prisma, cid, `Vendor "${grp.vendor_name}"`, config)
      if (!licCheck.valid) {
        return { success: false, error: licCheck.error }
      }
    }

    let createdCount = 0
    if (groups.size > 0) {
      const preparedPOs: {
        po_number: string
        po_type: string
        vendor_name: string
        order_date: Date
        notes: string | null
        sps: {
          sp_number: string
          sp_type: POType
          lines: { item_id: number; qty_ordered: number; unit_price: number }[]
        }[]
      }[] = []

      for (const grp of groups.values()) {
        const po_number = grp.po_number || (await nextPONumber())
        const spMap = new Map<
          string,
          { spType: POType; lines: { item_id: number; qty_ordered: number; unit_price: number }[] }
        >()
        for (const [item_id, line] of grp.items.entries()) {
          const { groupKey, spType } = getPOGroupKey({
            id: item_id,
            category: line.category,
            drug_class: line.drug_class,
          })
          const spEntry = spMap.get(groupKey) || { spType, lines: [] }
          spEntry.lines.push({ item_id, qty_ordered: line.qty_ordered, unit_price: line.unit_price })
          spMap.set(groupKey, spEntry)
        }
        const sps: {
          sp_number: string
          sp_type: POType
          lines: { item_id: number; qty_ordered: number; unit_price: number }[]
        }[] = []
        for (const spEntry of spMap.values()) {
          const sp_number = await nextSPNumberForType(spEntry.spType)
          sps.push({ sp_number, sp_type: spEntry.spType, lines: spEntry.lines })
        }
        preparedPOs.push({
          po_number,
          po_type: deriveSummaryPOType(sps.map((s) => s.sp_type)),
          vendor_name: grp.vendor_name,
          order_date: grp.order_date,
          notes: grp.notes,
          sps,
        })
      }

      const canApproveImportedPO = hasModuleAction(guard.actor, 'PURCHASE_ORDERS', 'APPROVE')
      const importApprovalStatus = canApproveImportedPO ? 'APPROVED' : 'PENDING_APPROVAL'

      await prisma.$transaction(async (tx) => {
        for (const prep of preparedPOs) {
          const contact_id = await resolveContactId(tx, prep.vendor_name, 'SUPPLIER')
          const createdPO = await tx.purchaseOrder.create({
            data: {
              po_number: prep.po_number,
              po_type: prep.po_type,
              contact_id,
              vendor_name: prep.vendor_name,
              order_date: prep.order_date,
              status: 'OPEN',
              approval_status: importApprovalStatus,
              approved_by: importApprovalStatus === 'APPROVED' ? guard.actor.full_name : null,
              approved_at: importApprovalStatus === 'APPROVED' ? new Date() : null,
              notes: prep.notes,
            },
          })
          for (const spDef of prep.sps) {
            const createdSP = await tx.purchaseOrderSP.create({
              data: {
                po_id: createdPO.id,
                sp_number: spDef.sp_number,
                sp_type: spDef.sp_type,
              },
            })
            await tx.purchaseOrderItem.createMany({
              data: spDef.lines.map((l) => ({
                po_id: createdPO.id,
                sp_id: createdSP.id,
                item_id: l.item_id,
                qty_ordered: l.qty_ordered,
                qty_received: 0,
                unit_price: l.unit_price,
              })),
            })
            if (importApprovalStatus === 'APPROVED') {
              for (const l of spDef.lines) {
                if (l.unit_price > 0) {
                  await tx.masterItem.update({
                    where: { id: l.item_id },
                    data: { sale_price: l.unit_price },
                  })
                }
              }
            }
          }
          createdCount++
        }
      })

      safeRevalidatePath('/purchase-orders')
      safeRevalidatePath('/goods-receipt')
      safeRevalidatePath('/reports')
      safeRevalidatePath('/master')
      safeRevalidatePath('/stock')
      safeRevalidatePath('/')
      await recordAuditLog({
        actor: guard.actor,
        action: 'BULK_IMPORT_PO',
        entity_type: 'PurchaseOrder',
        summary: `Import massal ${createdCount} Purchase Order / SP (${validation.quarantined.length} karantina)`,
        after_data: { createdCount, quarantinedCount: validation.quarantined.length },
      })
    }

    return {
      success: true,
      count: createdCount,
      processedRows: validation.validIndices.length,
      quarantinedCount: validation.quarantined.length,
      quarantined: validation.quarantined,
    }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

// --- MODULE 2: GOODS RECEIPT (GRN) & PUTAWAY ACTIONS ---

export interface GRNItemInput {
  item_id: number
  location_id: number
  batch_number: string
  expired_date: string // YYYY-MM-DD
  qty_received: number
}

export async function createGoodsReceipt(data: {
  po_id: number
  received_by: string
  vendor_sj_no?: string
  arrival_temp?: string
  packaging_ok?: boolean
  coa_attached?: boolean
  items: GRNItemInput[]
}) {
  try {
    const guard = await requireModuleAction('GOODS_RECEIPT', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const config = await getWarehouseConfig()
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const minReceiveED = addMonths(today, config.min_ed_months_receive)

    const grn_number = await nextGRNNumber()
    const result = await prisma.$transaction(async (tx) => {
      // 1. Verify PO & validate each item's remaining unreceived quantity
      const po = await tx.purchaseOrder.findUnique({
        where: { id: data.po_id },
        include: { items: { include: { item: true } } },
      })
      if (!po) throw new Error('Purchase Order tidak ditemukan')
      if (po.approval_status && po.approval_status !== 'APPROVED') {
        throw new Error(`PO ${po.po_number} berstatus ${po.approval_status} dan belum disetujui (Approve PO) sebelum penerimaan GRN`)
      }
      if (po.status === 'CLOSED' || po.status === 'COMPLETED') {
        throw new Error(`PO ${po.po_number} berstatus ${po.status} dan tidak dapat menerima barang lagi`)
      }

      const locIds = Array.from(new Set(data.items.map((x) => Number(x.location_id)).filter((id) => id > 0)))
      const targetLocs = await tx.storageLocation.findMany({
        where: { id: { in: locIds } },
        select: { id: true, bin_code: true, is_salable: true, is_dedicated_outbound: true },
      })
      const locMap = new Map(targetLocs.map((l) => [l.id, l]))

      for (const itemInput of data.items) {
        const qty = Number(itemInput.qty_received)
        if (qty <= 0) continue
        const expDate = parseImportDate(itemInput.expired_date) ?? new Date(itemInput.expired_date)
        if (isNaN(expDate.getTime())) {
          throw new Error(`Format Expired Date "${itemInput.expired_date}" tidak valid`)
        }
        const expDay = new Date(expDate)
        expDay.setHours(0, 0, 0, 0)
        const targetLoc = locMap.get(Number(itemInput.location_id))
        if (targetLoc?.is_salable || targetLoc?.is_dedicated_outbound) {
          if (expDay <= today) {
            throw new Error(
              `ED Guard: Barang untuk rak salable (${targetLoc.bin_code}) sudah kadaluarsa (${itemInput.expired_date}). Arahkan ke rak non-salable / karantina.`
            )
          }
          if (config.block_short_ed_receive && config.min_ed_months_receive > 0 && expDay < minReceiveED) {
            throw new Error(
              `ED Guard: Jarak ED (${itemInput.expired_date}) di rak salable (${targetLoc.bin_code}) kurang dari batas minimal ${config.min_ed_months_receive} bulan. Arahkan ke rak non-salable / karantina atau ubah aturan di Profil Gudang.`
            )
          }
        }
      }

      const qtyPerItem = new Map<number, number>()
      for (const itemInput of data.items) {
        const qty = Number(itemInput.qty_received)
        if (qty <= 0) continue
        qtyPerItem.set(itemInput.item_id, (qtyPerItem.get(itemInput.item_id) || 0) + qty)
      }

      for (const [itemId, totalQty] of qtyPerItem.entries()) {
        const poItem = po.items.find((p) => p.item_id === itemId)
        if (!poItem) {
          throw new Error(`Item ID ${itemId} tidak ada pada PO ${po.po_number}`)
        }
        const remaining = poItem.qty_ordered - poItem.qty_received
        if (remaining <= 0) {
          throw new Error(
            `Item "${poItem.item.item_name}" pada PO ${po.po_number} sudah diterima seluruhnya dan tidak dapat diterima lagi`
          )
        }
        if (totalQty > remaining) {
          throw new Error(
            `Jumlah terima untuk "${poItem.item.item_name}" (${totalQty}) melebihi sisa pesanan PO (${remaining})`
          )
        }
      }

      // 2. Create GoodsReceipt
      const grn = await tx.goodsReceipt.create({
        data: {
          grn_number,
          po_id: po.id,
          received_date: new Date(),
          received_by: data.received_by.trim(),
          vendor_sj_no: data.vendor_sj_no?.trim() || null,
          arrival_temp: data.arrival_temp?.trim() || null,
          packaging_ok: typeof data.packaging_ok === 'boolean' ? data.packaging_ok : true,
          coa_attached: typeof data.coa_attached === 'boolean' ? data.coa_attached : false,
        },
      })

      // 3. Process each receipt item
      for (const itemInput of data.items) {
        const expDate = parseImportDate(itemInput.expired_date) ?? new Date(itemInput.expired_date)
        const qty = Number(itemInput.qty_received)
        if (qty <= 0) continue

        // Create GoodsReceiptItem
        await tx.goodsReceiptItem.create({
          data: {
            grn_id: grn.id,
            item_id: itemInput.item_id,
            location_id: itemInput.location_id,
            batch_number: itemInput.batch_number.trim(),
            expired_date: expDate,
            qty_received: qty,
          },
        })

        // Merge ONLY if same item + location + batch_number + expired_date (day match)
        const currentBatch = await tx.inventoryBatch.findFirst({
          where: {
            item_id: itemInput.item_id,
            location_id: itemInput.location_id,
            batch_number: itemInput.batch_number.trim(),
            expired_date: getDayBounds(expDate),
          },
        })

        const newPhysical = (currentBatch?.qty_physical || 0) + qty
        const newAvailable = (currentBatch?.qty_available || 0) + qty

        if (currentBatch) {
          await tx.inventoryBatch.update({
            where: { id: currentBatch.id },
            data: {
              qty_physical: newPhysical,
              qty_available: newAvailable,
            },
          })
        } else {
          await tx.inventoryBatch.create({
            data: {
              item_id: itemInput.item_id,
              location_id: itemInput.location_id,
              batch_number: itemInput.batch_number.trim(),
              expired_date: expDate,
              qty_physical: qty,
              qty_reserved: 0,
              qty_available: qty,
            },
          })
        }

        // Update PO item received quantity
        const poItem = po.items.find((p) => p.item_id === itemInput.item_id)
        if (poItem) {
          await tx.purchaseOrderItem.update({
            where: { id: poItem.id },
            data: {
              qty_received: { increment: qty },
            },
          })
        }

        // Get location bin_code for audit log
        const loc = await tx.storageLocation.findUnique({
          where: { id: itemInput.location_id },
        })

        // Log StockMovement
        await tx.stockMovement.create({
          data: {
            item_id: itemInput.item_id,
            bin_code: loc?.bin_code || 'UNKNOWN',
            batch_number: itemInput.batch_number.trim(),
            expired_date: expDate,
            movement_type: 'INBOUND',
            reference_no: grn_number,
            qty_change: qty,
            balance_after: newPhysical,
            ...movementActorFields(guard.actor),
          },
        })
      }

      // 4. Update PO status (COMPLETED only when every item on the PO is fully received)
      const updatedPoItems = await tx.purchaseOrderItem.findMany({
        where: { po_id: po.id },
      })
      const allCompleted = updatedPoItems.every((i) => i.qty_received >= i.qty_ordered)
      const anyReceived = updatedPoItems.some((i) => i.qty_received > 0)

      let newStatus = 'OPEN'
      if (allCompleted) {
        newStatus = 'COMPLETED'
      } else if (anyReceived) {
        newStatus = 'PARTIAL'
      }

      await tx.purchaseOrder.update({
        where: { id: po.id },
        data: { status: newStatus },
      })

      return grn
    })

    safeRevalidatePath('/goods-receipt')
    safeRevalidatePath('/purchase-orders')
    safeRevalidatePath('/')
    safeRevalidatePath('/reports')
    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_GRN',
      entity_type: 'GoodsReceipt',
      entity_id: result.id,
      summary: `Menerima barang ${result.grn_number} (${data.items.length} baris batch)`,
      after_data: result,
    })
    return { success: true, data: result }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

// --- MODULE 3: BIN TRANSFER / MUTASI ANTAR RUANGAN ---

async function validateTransferDestinationED(
  toLoc: { bin_code: string; is_salable: boolean; is_dedicated_outbound?: boolean },
  expiredDate: Date
) {
  if (!toLoc.is_salable && !toLoc.is_dedicated_outbound) return
  const config = await getWarehouseConfig()
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const expDay = new Date(expiredDate)
  expDay.setHours(0, 0, 0, 0)

  if (expDay <= today) {
    throw new Error(
      `Batch sudah kadaluarsa (${expDay.toISOString().split('T')[0]}) dan tidak boleh dimutasi ke rak Salable (${toLoc.bin_code}).`
    )
  }
  const minReceiveED = addMonths(today, config.min_ed_months_receive)
  if (config.block_short_ed_receive && config.min_ed_months_receive > 0 && expDay < minReceiveED) {
    throw new Error(
      `Jarak ED (${expDay.toISOString().split('T')[0]}) ke rak Salable (${toLoc.bin_code}) kurang dari batas minimal ${config.min_ed_months_receive} bulan.`
    )
  }
}

export async function createStockTransfer(data: {
  item_id: number
  batch_number: string
  expired_date: string // YYYY-MM-DD
  from_location_id: number
  to_location_id: number
  qty: number
  reason: string
  transferred_by: string
}) {
  try {
    const guard = await requireModuleAction('TRANSFERS', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const qty = Number(data.qty)
    if (qty <= 0) throw new Error('Jumlah mutasi harus lebih besar dari 0')
    if (data.from_location_id === data.to_location_id) {
      throw new Error('Lokasi asal dan tujuan tidak boleh sama')
    }

    const expDate = parseImportDate(data.expired_date) ?? new Date(data.expired_date)
    if (isNaN(expDate.getTime())) {
      throw new Error(`Format Expired Date "${data.expired_date}" tidak valid`)
    }
    const expBounds = getDayBounds(expDate)
    const transfer_number = await nextTRFNumber()

    const result = await prisma.$transaction(async (tx) => {
      const sourceBatch =
        (await tx.inventoryBatch.findFirst({
          where: {
            item_id: data.item_id,
            location_id: data.from_location_id,
            batch_number: data.batch_number.trim(),
            expired_date: expBounds,
          },
        })) ||
        (await tx.inventoryBatch.findFirst({
          where: {
            item_id: data.item_id,
            location_id: data.from_location_id,
            batch_number: data.batch_number.trim(),
          },
        }))

      if (!sourceBatch) throw new Error('Batch sumber tidak ditemukan di lokasi asal')

      const pendingAgg = await tx.stockTransfer.aggregate({
        where: {
          item_id: data.item_id,
          from_location_id: data.from_location_id,
          batch_number: data.batch_number.trim(),
          expired_date: getDayBounds(sourceBatch.expired_date),
          status: 'PENDING_APPROVAL',
        },
        _sum: { qty: true },
      })
      const pendingQty = pendingAgg._sum.qty || 0
      const maxRequestable = Math.max(0, sourceBatch.qty_available - pendingQty)

      if (qty > maxRequestable) {
        throw new Error(
          `Stok tersedia tidak mencukupi (Tersedia: ${sourceBatch.qty_available}, Pending Approval: ${pendingQty}, Sisa bisa diajukan: ${maxRequestable}, Diminta: ${qty})`
        )
      }

      const fromLoc = await tx.storageLocation.findUnique({
        where: { id: data.from_location_id },
      })
      const toLoc = await tx.storageLocation.findUnique({
        where: { id: data.to_location_id },
      })
      if (!fromLoc || !toLoc) throw new Error('Data lokasi tidak valid')

      await validateTransferDestinationED(toLoc, sourceBatch.expired_date || expDate)

      return tx.stockTransfer.create({
        data: {
          transfer_number,
          item_id: data.item_id,
          batch_number: data.batch_number.trim(),
          expired_date: sourceBatch.expired_date || expDate,
          from_location_id: data.from_location_id,
          to_location_id: data.to_location_id,
          qty,
          reason: data.reason.trim(),
          transferred_by: data.transferred_by.trim(),
          status: 'PENDING_APPROVAL',
        },
      })
    })

    safeRevalidatePath('/transfers')
    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_TRANSFER_REQUEST',
      entity_type: 'StockTransfer',
      entity_id: result.id,
      summary: `Pengajuan mutasi ${result.transfer_number}: batch ${data.batch_number.trim()} qty ${qty} (${data.reason}) [PENDING_APPROVAL]`,
      after_data: result,
    })
    return { success: true, data: result }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function approveStockTransfer(transferId: number) {
  try {
    const guard = await requireModuleAction('TRANSFERS', 'APPROVE')
    if (!guard.ok) return { success: false, error: guard.error }

    const result = await prisma.$transaction(async (tx) => {
      const transfer = await tx.stockTransfer.findUnique({
        where: { id: transferId },
      })
      if (!transfer) throw new Error('Data mutasi tidak ditemukan')
      if (transfer.status !== 'PENDING_APPROVAL') {
        throw new Error(`Mutasi ${transfer.transfer_number} berstatus ${transfer.status} dan tidak bisa di-approve lagi`)
      }

      // Atomic status claim prevents concurrent double-approval race conditions
      const claimed = await tx.stockTransfer.updateMany({
        where: { id: transferId, status: 'PENDING_APPROVAL' },
        data: {
          status: 'APPROVED',
          approved_by: guard.actor.full_name,
          approved_by_role: guard.actor.role_label,
          approved_at: new Date(),
        },
      })
      if (claimed.count === 0) {
        throw new Error(`Mutasi ${transfer.transfer_number} sudah diproses sebelumnya dan tidak bisa di-approve lagi`)
      }

      const transferEdBounds = getDayBounds(transfer.expired_date)
      const sourceBatch =
        (await tx.inventoryBatch.findFirst({
          where: {
            item_id: transfer.item_id,
            location_id: transfer.from_location_id,
            batch_number: transfer.batch_number,
            expired_date: transferEdBounds,
          },
        })) ||
        (await tx.inventoryBatch.findFirst({
          where: {
            item_id: transfer.item_id,
            location_id: transfer.from_location_id,
            batch_number: transfer.batch_number,
          },
        }))
      if (!sourceBatch) throw new Error('Batch sumber tidak ditemukan di lokasi asal')
      if (sourceBatch.qty_available < transfer.qty) {
        throw new Error(
          `Stok tersedia tidak mencukupi untuk approval (Tersedia: ${sourceBatch.qty_available}, Diminta: ${transfer.qty})`
        )
      }

      const fromLoc = await tx.storageLocation.findUnique({ where: { id: transfer.from_location_id } })
      const toLoc = await tx.storageLocation.findUnique({ where: { id: transfer.to_location_id } })
      if (!fromLoc || !toLoc) throw new Error('Data lokasi tidak valid')

      const effectiveExpDate = sourceBatch.expired_date || transfer.expired_date
      await validateTransferDestinationED(toLoc, effectiveExpDate)

      const updatedSourcePhysical = sourceBatch.qty_physical - transfer.qty
      const updatedSourceAvailable = sourceBatch.qty_available - transfer.qty

      await tx.inventoryBatch.update({
        where: { id: sourceBatch.id },
        data: {
          qty_physical: updatedSourcePhysical,
          qty_available: updatedSourceAvailable,
        },
      })

      const targetBatch = await tx.inventoryBatch.findFirst({
        where: {
          item_id: transfer.item_id,
          location_id: transfer.to_location_id,
          batch_number: transfer.batch_number,
          expired_date: getDayBounds(effectiveExpDate),
        },
      })

      const targetPhysical = (targetBatch?.qty_physical || 0) + transfer.qty
      const targetAvailable = (targetBatch?.qty_available || 0) + transfer.qty

      if (targetBatch) {
        await tx.inventoryBatch.update({
          where: { id: targetBatch.id },
          data: {
            qty_physical: targetPhysical,
            qty_available: targetAvailable,
          },
        })
      } else {
        await tx.inventoryBatch.create({
          data: {
            item_id: transfer.item_id,
            location_id: transfer.to_location_id,
            batch_number: transfer.batch_number,
            expired_date: effectiveExpDate,
            qty_physical: transfer.qty,
            qty_reserved: 0,
            qty_available: transfer.qty,
          },
        })
      }

      const updated = await tx.stockTransfer.findUniqueOrThrow({ where: { id: transfer.id } })

      await tx.stockMovement.create({
        data: {
          item_id: transfer.item_id,
          bin_code: fromLoc.bin_code,
          batch_number: transfer.batch_number,
          expired_date: transfer.expired_date,
          movement_type: 'TRANSFER_OUT',
          reference_no: transfer.transfer_number,
          qty_change: -transfer.qty,
          balance_after: updatedSourcePhysical,
          ...movementActorFields(guard.actor),
        },
      })

      await tx.stockMovement.create({
        data: {
          item_id: transfer.item_id,
          bin_code: toLoc.bin_code,
          batch_number: transfer.batch_number,
          expired_date: transfer.expired_date,
          movement_type: 'TRANSFER_IN',
          reference_no: transfer.transfer_number,
          qty_change: transfer.qty,
          balance_after: targetPhysical,
          ...movementActorFields(guard.actor),
        },
      })

      return updated
    })

    safeRevalidatePath('/transfers')
    safeRevalidatePath('/stock')
    safeRevalidatePath('/reports')
    safeRevalidatePath('/')
    await recordAuditLog({
      actor: guard.actor,
      action: 'APPROVE_TRANSFER',
      entity_type: 'StockTransfer',
      entity_id: result.id,
      summary: `Approval mutasi ${result.transfer_number} oleh ${guard.actor.full_name} (${guard.actor.role_label})`,
      after_data: result,
    })
    return { success: true, data: result }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function rejectStockTransfer(transferId: number, reason: string) {
  try {
    const guard = await requireModuleAction('TRANSFERS', 'APPROVE')
    if (!guard.ok) return { success: false, error: guard.error }

    const cleanReason = (reason || '').trim()
    if (!cleanReason) {
      return { success: false, error: 'Alasan penolakan mutasi wajib diisi.' }
    }

    const existing = await prisma.stockTransfer.findUnique({ where: { id: transferId } })
    if (!existing) return { success: false, error: 'Data mutasi tidak ditemukan' }
    if (existing.status !== 'PENDING_APPROVAL') {
      return {
        success: false,
        error: `Mutasi ${existing.transfer_number} berstatus ${existing.status} dan tidak bisa ditolak lagi`,
      }
    }

    const updated = await prisma.stockTransfer.update({
      where: { id: transferId },
      data: {
        status: 'REJECTED',
        approved_by: guard.actor.full_name,
        approved_by_role: guard.actor.role_label,
        approved_at: new Date(),
        rejection_reason: cleanReason,
      },
    })

    safeRevalidatePath('/transfers')
    await recordAuditLog({
      actor: guard.actor,
      action: 'REJECT_TRANSFER',
      entity_type: 'StockTransfer',
      entity_id: updated.id,
      summary: `Penolakan mutasi ${updated.transfer_number} oleh ${guard.actor.full_name}: ${cleanReason}`,
      after_data: updated,
    })
    return { success: true, data: updated }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

// --- MODULE 4: OUTBOUND & AUTOMATED FEFO ENGINE ---

export interface OutboundItemRequest {
  item_id: number
  qty_requested: number
}

async function resolveDedicatedLocationFilter(rawCode: string): Promise<
  | { ok: true; filter: { bin_code: string; is_dedicated_outbound: true } | { zone_code: string; is_dedicated_outbound: true }; label: string }
  | { ok: false; error: string }
> {
  const code = rawCode.trim().toUpperCase()
  const exactBin = await prisma.storageLocation.findFirst({
    where: { bin_code: code, is_dedicated_outbound: true, is_active: true },
    select: { bin_code: true },
  })
  if (exactBin) {
    return {
      ok: true,
      filter: { bin_code: exactBin.bin_code, is_dedicated_outbound: true },
      label: `Bin ${exactBin.bin_code}`,
    }
  }
  const zoneCount = await prisma.storageLocation.count({
    where: { zone_code: code, is_dedicated_outbound: true, is_active: true },
  })
  if (zoneCount > 0) {
    return {
      ok: true,
      filter: { zone_code: code, is_dedicated_outbound: true },
      label: `Zona ${code}`,
    }
  }
  return {
    ok: false,
    error: `Lokasi "${code}" bukan bin/zona khusus (Dedicated/RAB) yang diizinkan untuk pengeluaran.`,
  }
}

export async function createOutboundOrderFEFO(data: {
  contact_id?: number
  customer_name: string
  destination: string
  source_zone_code?: string | null
  license_override?: { enabled?: boolean; reason?: string }
  items: OutboundItemRequest[]
}) {
  try {
    const guard = await requireAnyModuleAction([{ moduleKey: 'OUTBOUND', action: 'CREATE' }, { moduleKey: 'ITEM_REQUESTS', action: 'PROCESS' }])
    if (!guard.ok) return { success: false, error: guard.error }

    const sourceZoneCode = (data.source_zone_code || '').trim().toUpperCase() || null
    let locationFilter:
      | { is_salable: true }
      | { bin_code: string; is_dedicated_outbound: true }
      | { zone_code: string; is_dedicated_outbound: true } = { is_salable: true }
    let sourceLabel = 'rak salable'
    if (sourceZoneCode) {
      const resolved = await resolveDedicatedLocationFilter(sourceZoneCode)
      if (!resolved.ok) return { success: false, error: resolved.error }
      locationFilter = resolved.filter
      sourceLabel = resolved.label
    }

    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const config = await getWarehouseConfig()
    const minOutboundED =
      config.min_ed_months_outbound > 0 ? addMonths(today, config.min_ed_months_outbound) : today

    const preContactId =
      data.contact_id ?? (await resolveContactId(prisma, data.customer_name, 'CUSTOMER'))
    const licCheck = await assertPartnerLicensesValid(
      prisma,
      preContactId,
      `Customer "${data.customer_name.trim()}"`,
      config,
      { actor: guard.actor, override: data.license_override, contextLabel: 'Pengeluaran Barang (DO)' }
    )
    if (!licCheck.valid) {
      return { success: false, error: licCheck.error, blockedContactId: licCheck.blockedContactId }
    }

    const validInputs = data.items.filter((x) => Number(x.qty_requested) > 0)
    if (validInputs.length === 0) {
      return { success: false, error: 'Minimal 1 item dengan qty > 0 wajib diisi' }
    }

    const masterRows = await prisma.masterItem.findMany({
      where: { id: { in: Array.from(new Set(validInputs.map((x) => x.item_id))) } },
    })
    const masterMap = new Map(masterRows.map((m) => [m.id, m]))
    const groupedMap = new Map<string, OutboundItemRequest[]>()
    for (const reqItem of validInputs) {
      const m = masterMap.get(reqItem.item_id)
      if (!m) return { success: false, error: `Item ID ${reqItem.item_id} tidak ditemukan` }
      const gKey = getDOGroupKey(m)
      const list = groupedMap.get(gKey) || []
      list.push({ item_id: reqItem.item_id, qty_requested: Number(reqItem.qty_requested) })
      groupedMap.set(gKey, list)
    }
    const groups = Array.from(groupedMap.values())
    const preGeneratedDoNumbers: string[] = []
    for (let i = 0; i < groups.length; i++) {
      preGeneratedDoNumbers.push(await nextDONumber())
    }

    const createdOrders = await prisma.$transaction(
      async (tx) => {
        const contact_id =
          data.contact_id ?? (await resolveContactId(tx, data.customer_name, 'CUSTOMER'))
        const outboundsCreated = []

        for (let gIdx = 0; gIdx < groups.length; gIdx++) {
          const groupItems = groups[gIdx]
          const do_number = preGeneratedDoNumbers[gIdx]
          // 1. Create Outbound Order with status ALLOCATED
        const outbound = await tx.outboundOrder.create({
          data: {
            do_number,
            contact_id,
            customer_name: data.customer_name.trim(),
            destination: data.destination.trim(),
            order_date: new Date(),
            status: 'ALLOCATED',
            source_zone_code: sourceZoneCode,
          },
        })

        // 2. Run FEFO allocation for each requested item in this DO group
        for (const itemReq of groupItems) {
          const qtyNeeded = Number(itemReq.qty_requested)
          if (qtyNeeded <= 0) continue

          const item = masterMap.get(itemReq.item_id)
          if (!item) throw new Error(`Item ID ${itemReq.item_id} tidak ditemukan`)

          // Strict FEFO + ED Guard Query: either dedicated sourceZoneCode OR regular salable locations
          // Ordered by expired_date ASC, then bin_code ASC
          const availableBatches = await tx.inventoryBatch.findMany({
            where: {
              item_id: item.id,
              qty_available: { gt: 0 },
              expired_date: { gt: minOutboundED },
              location: locationFilter,
            },
            include: {
              location: true,
            },
            orderBy: [
              { expired_date: 'asc' },
              { location: { bin_code: 'asc' } },
            ],
          })

          const totalAvailable = availableBatches.reduce((acc, b) => acc + b.qty_available, 0)
          if (totalAvailable < qtyNeeded) {
            let guardNote = ''
            if (config.min_ed_months_outbound > 0) {
              const blockedBatches = await tx.inventoryBatch.findMany({
                where: {
                  item_id: item.id,
                  qty_available: { gt: 0 },
                  expired_date: { gt: today, lte: minOutboundED },
                  location: locationFilter,
                },
                select: { qty_available: true },
              })
              const blockedQty = blockedBatches.reduce((s, b) => s + b.qty_available, 0)
              if (blockedQty > 0) {
                guardNote = ` (Terdapat ${blockedQty} unit di ${sourceLabel} yang tertahan ED Guard minimal ${config.min_ed_months_outbound} bulan sebelum kadaluarsa)`
              }
            }
            throw new Error(
              `Stok FEFO ${sourceLabel} tidak mencukupi untuk item "${item.item_name}" (${item.item_code}). Diminta: ${qtyNeeded}, Tersedia FEFO: ${totalAvailable}${guardNote}`
            )
          }

          let remainingToAllocate = qtyNeeded

          for (const batch of availableBatches) {
            if (remainingToAllocate <= 0) break

            const takeQty = Math.min(batch.qty_available, remainingToAllocate)

            // Create OutboundAllocation
            await tx.outboundAllocation.create({
              data: {
                outbound_id: outbound.id,
                inventory_batch_id: batch.id,
                item_id: item.id,
                bin_code: batch.location.bin_code,
                batch_number: batch.batch_number,
                expired_date: batch.expired_date,
                qty_allocated: takeQty,
              },
            })

            // Update batch reservation
            await tx.inventoryBatch.update({
              where: { id: batch.id },
              data: {
                qty_reserved: { increment: takeQty },
                qty_available: { decrement: takeQty },
              },
            })

            // Audit log reservation
            await tx.stockMovement.create({
              data: {
                item_id: item.id,
                bin_code: batch.location.bin_code,
                batch_number: batch.batch_number,
                expired_date: batch.expired_date,
                movement_type: 'RESERVE',
                reference_no: do_number,
                qty_change: -takeQty,
                balance_after: batch.qty_physical, // physical not deducted yet
                ...movementActorFields(guard.actor),
              },
            })

            remainingToAllocate -= takeQty
          }
        }

        outboundsCreated.push(outbound)
      }

      return outboundsCreated
    },
    { maxWait: 10000, timeout: 30000 }
    )

    const primaryOrder = createdOrders[0]
    const doNumbers = createdOrders.map((o) => o.do_number)

    safeRevalidatePath('/outbound')
    safeRevalidatePath('/shipment')
    safeRevalidatePath('/reports')
    safeRevalidatePath('/')
    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_OUTBOUND_DO',
      entity_type: 'OutboundOrder',
      entity_id: primaryOrder.id,
      summary: `Membuat ${doNumbers.length} DO FEFO: ${doNumbers.join(', ')} (${data.customer_name.trim()})`,
      after_data: { do_numbers: doNumbers, orders: createdOrders },
    })
    return {
      success: true,
      data: primaryOrder,
      orders: createdOrders,
      do_numbers: doNumbers,
    }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

// --- MODULE 5: SHIPMENT & EXPEDITION HANDOVER ---

export async function startOutboundPicking(outboundId: number) {
  try {
    const guard = await requireModuleAction('OUTBOUND', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const ob = await prisma.outboundOrder.findUnique({ where: { id: outboundId } })
    if (!ob) return { success: false, error: 'Outbound Order tidak ditemukan' }
    if (ob.status !== 'ALLOCATED') {
      return { success: false, error: `DO ${ob.do_number} berstatus ${ob.status}` }
    }

    const updated = await prisma.outboundOrder.update({
      where: { id: outboundId },
      data: {
        status: 'PICKING',
        picked_by: guard.actor.full_name,
        picked_at: new Date(),
      },
    })
    safeRevalidatePath('/outbound')
    safeRevalidatePath('/shipment')
    await recordAuditLog({
      actor: guard.actor,
      action: 'START_OUTBOUND_PICKING',
      entity_type: 'OutboundOrder',
      entity_id: updated.id,
      summary: `Mulai picking DO ${updated.do_number}`,
      before_data: { status: ob.status },
      after_data: { status: updated.status, picked_by: updated.picked_by },
    })
    return { success: true, data: updated }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function startWavePicking(outboundIds: number[]) {
  try {
    const guard = await requireModuleAction('OUTBOUND', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const ids = Array.from(new Set(outboundIds.map((id) => Number(id)).filter((id) => id > 0)))
    if (ids.length === 0) {
      return { success: false, error: 'Pilih minimal 1 DO untuk Wave Picking' }
    }

    const orders = await prisma.outboundOrder.findMany({
      where: { id: { in: ids } },
      select: { id: true, do_number: true, status: true },
    })
    if (orders.length === 0) {
      return { success: false, error: 'Outbound Order tidak ditemukan' }
    }
    const nonAllocated = orders.filter((o) => o.status !== 'ALLOCATED')
    if (nonAllocated.length > 0) {
      return {
        success: false,
        error: `DO berikut bukan berstatus ALLOCATED: ${nonAllocated.map((o) => o.do_number).join(', ')}`,
      }
    }

    const now = new Date()
    await prisma.outboundOrder.updateMany({
      where: { id: { in: orders.map((o) => o.id) }, status: 'ALLOCATED' },
      data: {
        status: 'PICKING',
        picked_by: guard.actor.full_name,
        picked_at: now,
      },
    })

    safeRevalidatePath('/outbound')
    safeRevalidatePath('/shipment')
    await recordAuditLog({
      actor: guard.actor,
      action: 'START_WAVE_PICKING',
      entity_type: 'OutboundOrder',
      entity_id: orders[0].id,
      summary: `Mulai Wave Picking untuk ${orders.length} DO (${orders.map((o) => o.do_number).join(', ')})`,
      after_data: { outbound_ids: orders.map((o) => o.id), do_numbers: orders.map((o) => o.do_number) },
    })
    return { success: true, count: orders.length }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function completeOutboundPacking(outboundId: number) {
  try {
    const guard = await requireModuleAction('OUTBOUND', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const ob = await prisma.outboundOrder.findUnique({ where: { id: outboundId } })
    if (!ob) return { success: false, error: 'Outbound Order tidak ditemukan' }
    if (ob.status !== 'ALLOCATED' && ob.status !== 'PICKING') {
      return { success: false, error: `DO ${ob.do_number} berstatus ${ob.status}` }
    }

    const updated = await prisma.outboundOrder.update({
      where: { id: outboundId },
      data: {
        status: 'PACKED',
        picked_by: ob.picked_by || guard.actor.full_name,
        picked_at: ob.picked_at || new Date(),
        packed_by: guard.actor.full_name,
        packed_at: new Date(),
      },
    })
    safeRevalidatePath('/outbound')
    safeRevalidatePath('/shipment')
    await recordAuditLog({
      actor: guard.actor,
      action: 'COMPLETE_OUTBOUND_PACKING',
      entity_type: 'OutboundOrder',
      entity_id: updated.id,
      summary: `Selesai packing DO ${updated.do_number} (siap kirim)`,
      before_data: { status: ob.status },
      after_data: { status: updated.status, packed_by: updated.packed_by },
    })
    return { success: true, data: updated }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function completeWavePacking(outboundIds: number[]) {
  try {
    const guard = await requireModuleAction('OUTBOUND', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const ids = Array.from(new Set(outboundIds.map((id) => Number(id)).filter((id) => id > 0)))
    if (ids.length === 0) {
      return { success: false, error: 'Pilih minimal 1 DO untuk diselesaikan Packing' }
    }

    const orders = await prisma.outboundOrder.findMany({
      where: { id: { in: ids } },
      select: { id: true, do_number: true, status: true, picked_by: true, picked_at: true },
    })
    if (orders.length === 0) {
      return { success: false, error: 'Outbound Order tidak ditemukan' }
    }
    const invalid = orders.filter((o) => o.status !== 'PICKING' && o.status !== 'ALLOCATED')
    if (invalid.length > 0) {
      return {
        success: false,
        error: `DO berikut tidak dalam status PICKING: ${invalid.map((o) => `${o.do_number} (${o.status})`).join(', ')}`,
      }
    }

    const now = new Date()
    await prisma.$transaction(
      orders.map((o) =>
        prisma.outboundOrder.update({
          where: { id: o.id },
          data: {
            status: 'PACKED',
            picked_by: o.picked_by || guard.actor.full_name,
            picked_at: o.picked_at || now,
            packed_by: guard.actor.full_name,
            packed_at: now,
          },
        })
      )
    )

    safeRevalidatePath('/outbound')
    safeRevalidatePath('/shipment')
    await recordAuditLog({
      actor: guard.actor,
      action: 'COMPLETE_WAVE_PACKING',
      entity_type: 'OutboundOrder',
      entity_id: orders[0].id,
      summary: `Selesai Packing gabungan untuk ${orders.length} DO (${orders.map((o) => o.do_number).join(', ')})`,
      after_data: { outbound_ids: orders.map((o) => o.id), do_numbers: orders.map((o) => o.do_number) },
    })
    return { success: true, count: orders.length }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function createShipment(data: {
  outbound_id: number
  outbound_ids?: number[]
  courier_name: string
  tracking_number: string
  total_colli: number
  total_weight_kg: number
  dispatch_temp?: string
  shipping_cost?: number
  delivery_notes?: string
}) {
  try {
    const guard = await requireModuleAction('SHIPMENT', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const targetIds = Array.from(
      new Set([data.outbound_id, ...(data.outbound_ids ?? [])].map((id) => Number(id)).filter((id) => id > 0))
    )
    if (targetIds.length === 0) {
      return { success: false, error: 'Pilih minimal 1 Outbound Order (PACKED)' }
    }

    const shipment_number = await nextSHPNumber()

    const result = await prisma.$transaction(async (tx) => {
      // 1. Fetch all target OutboundOrders with allocations
      const outbounds = await tx.outboundOrder.findMany({
        where: { id: { in: targetIds } },
        include: {
          allocations: {
            include: { inventoryBatch: true },
          },
        },
      })

      if (outbounds.length !== targetIds.length) {
        throw new Error('Sebagian Outbound Order tidak ditemukan')
      }

      for (const ob of outbounds) {
        if (ob.status !== 'PACKED') {
          throw new Error(
            `DO ${ob.do_number} masih berstatus "${ob.status}". Selesaikan Picking & Packing di Outbound sebelum pengiriman.`
          )
        }
      }

      const uniqueCustomers = new Set(outbounds.map((o) => o.customer_name.trim().toLowerCase()))
      const uniqueContactIds = new Set(outbounds.map((o) => o.contact_id).filter((id) => id !== null))
      if (uniqueCustomers.size > 1 || uniqueContactIds.size > 1) {
        throw new Error('Gabung pengiriman hanya diperbolehkan untuk Customer/Klinik yang sama')
      }

      const primaryOutbound = outbounds.find((o) => o.id === Number(data.outbound_id)) ?? outbounds[0]

      // 2. Create 1 Shipment record & atomically claim all PACKED DOs to prevent double-shipment race
      const shipment = await tx.shipment.create({
        data: {
          shipment_number,
          outbound_id: primaryOutbound.id,
          courier_name: data.courier_name.trim(),
          tracking_number: data.tracking_number.trim(),
          total_colli: Number(data.total_colli),
          total_weight_kg: Number(data.total_weight_kg),
          status: 'SHIPPED',
          dispatch_temp: data.dispatch_temp?.trim() || null,
          shipping_cost: Number(data.shipping_cost || 0),
          delivery_notes: data.delivery_notes?.trim() || null,
          shipped_at: new Date(),
        },
      })

      const claimedDOs = await tx.outboundOrder.updateMany({
        where: { id: { in: outbounds.map((o) => o.id) }, status: 'PACKED' },
        data: { status: 'SHIPPED', shipment_id: shipment.id },
      })
      if (claimedDOs.count !== outbounds.length) {
        throw new Error('Sebagian DO sudah dikirim pada transaksi lain. Muat ulang halaman.')
      }

      // 3. For each DO's allocations, deduct qty_physical AND qty_reserved
      for (const ob of outbounds) {
        for (const alloc of ob.allocations) {
          const batch = await tx.inventoryBatch.findUnique({
            where: { id: alloc.inventory_batch_id },
          })
          if (!batch) continue

          const updatedPhysical = batch.qty_physical - alloc.qty_allocated
          const updatedReserved = batch.qty_reserved - alloc.qty_allocated

          await tx.inventoryBatch.update({
            where: { id: batch.id },
            data: {
              qty_physical: Math.max(0, updatedPhysical),
              qty_reserved: Math.max(0, updatedReserved),
            },
          })

          // Log StockMovement: OUTBOUND_SHIPPED
          await tx.stockMovement.create({
            data: {
              item_id: alloc.item_id,
              bin_code: alloc.bin_code,
              batch_number: alloc.batch_number,
              expired_date: alloc.expired_date,
              movement_type: 'OUTBOUND_SHIPPED',
              reference_no: shipment_number,
              qty_change: -alloc.qty_allocated,
              balance_after: Math.max(0, updatedPhysical),
              ...movementActorFields(guard.actor),
            },
          })
        }
      }

      return { shipment, doNumbers: outbounds.map((o) => o.do_number) }
    })

    safeRevalidatePath('/shipment')
    safeRevalidatePath('/outbound')
    safeRevalidatePath('/reports')
    safeRevalidatePath('/')
    const plainShipment = {
      ...result.shipment,
      total_weight_kg: Number(result.shipment.total_weight_kg),
    }

    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_SHIPMENT',
      entity_type: 'Shipment',
      entity_id: result.shipment.id,
      summary: `Mengirim resi ${result.shipment.shipment_number} (${result.doNumbers.join(', ')}) via ${data.courier_name.trim()} (${data.tracking_number.trim()})`,
      after_data: plainShipment,
    })
    return { success: true, data: plainShipment }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export interface PodDiscrepancyInput {
  outbound_id?: number | null
  item_id: number
  batch_number: string
  expired_date: string
  discrepancy_type: 'SHORTAGE' | 'OVERAGE' | 'DAMAGED'
  qty_shipped: number
  qty_received: number
  qty_discrepancy: number
  notes: string
}

const VALID_RESOLUTIONS_BY_TYPE: Record<string, string[]> = {
  SHORTAGE: ['RETURN_CLINIC_23A', 'CLAIM_AND_RESEND_REQ'],
  OVERAGE: ['OVERAGE_CREATE_REQ', 'OVERAGE_RETURNED'],
  DAMAGED: ['QUARANTINE_27B', 'DISPOSED_AT_OUTLET'],
}

export async function confirmShipmentDelivered(
  shipmentId: number,
  data: {
    received_by: string
    delivered_at?: string
    arrival_temp?: string
    delivery_notes?: string
    discrepancies?: PodDiscrepancyInput[]
  }
) {
  try {
    const guard = await requireModuleAction('SHIPMENT', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const receivedBy = (data.received_by || '').trim()
    if (!receivedBy) return { success: false, error: 'Nama penerima (POD) wajib diisi' }

    const existing = await prisma.shipment.findUnique({ where: { id: shipmentId } })
    if (!existing) return { success: false, error: 'Data pengiriman tidak ditemukan' }
    if (existing.status === 'DELIVERED' || existing.status === 'DELIVERED_WITH_ISSUE') {
      return { success: false, error: `Pengiriman ${existing.shipment_number} sudah dikonfirmasi POD sebelumnya` }
    }

    const rawDiscrepancies = Array.isArray(data.discrepancies) ? data.discrepancies : []
    for (const d of rawDiscrepancies) {
      if (!['SHORTAGE', 'OVERAGE', 'DAMAGED'].includes(d.discrepancy_type)) {
        return { success: false, error: `Jenis discrepancy tidak valid: ${d.discrepancy_type}` }
      }
      if (!Number.isInteger(Number(d.qty_discrepancy)) || Number(d.qty_discrepancy) <= 0) {
        return { success: false, error: 'Qty selisih discrepancy harus bilangan bulat > 0' }
      }
      if (!d.notes || !d.notes.trim()) {
        return { success: false, error: 'Catatan discrepancy wajib diisi untuk setiap item bermasalah' }
      }
    }

    // Pre-generate DSC numbers outside SQLite transaction to avoid nested-write lock
    const dscNumbers: string[] = []
    for (let i = 0; i < rawDiscrepancies.length; i++) {
      dscNumbers.push(await nextDSCNumber())
    }

    const deliveredAt = data.delivered_at ? new Date(data.delivered_at) : new Date()
    const nextStatus = rawDiscrepancies.length > 0 ? 'DELIVERED_WITH_ISSUE' : 'DELIVERED'

    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.shipment.update({
        where: { id: shipmentId },
        data: {
          status: nextStatus,
          delivered_at: Number.isNaN(deliveredAt.getTime()) ? new Date() : deliveredAt,
          received_by: receivedBy,
          arrival_temp: data.arrival_temp?.trim() || existing.arrival_temp,
          delivery_notes: data.delivery_notes?.trim() || existing.delivery_notes,
        },
      })

      const createdDiscrepancies = []
      for (let i = 0; i < rawDiscrepancies.length; i++) {
        const d = rawDiscrepancies[i]
        const disc = await tx.deliveryDiscrepancy.create({
          data: {
            discrepancy_number: dscNumbers[i],
            shipment_id: shipmentId,
            outbound_id: d.outbound_id ?? existing.outbound_id,
            item_id: Number(d.item_id),
            batch_number: String(d.batch_number || '').trim(),
            expired_date: new Date(d.expired_date),
            discrepancy_type: d.discrepancy_type,
            qty_shipped: Number(d.qty_shipped) || 0,
            qty_received: Number(d.qty_received) || 0,
            qty_discrepancy: Number(d.qty_discrepancy),
            notes: d.notes.trim(),
            status: 'OPEN',
            reported_by: guard.actor.full_name || guard.actor.username,
          },
        })
        createdDiscrepancies.push(disc)
      }

      return { updated, createdDiscrepancies }
    })

    safeRevalidatePath('/shipment')
    safeRevalidatePath('/tracking')
    safeRevalidatePath('/reports')
    safeRevalidatePath('/')
    await recordAuditLog({
      actor: guard.actor,
      action: 'CONFIRM_SHIPMENT_DELIVERED',
      entity_type: 'Shipment',
      entity_id: result.updated.id,
      summary:
        rawDiscrepancies.length > 0
          ? `Konfirmasi POD ${result.updated.shipment_number} diterima ${receivedBy} dengan ${rawDiscrepancies.length} tiket discrepancy (OPEN)`
          : `Konfirmasi POD pengiriman ${result.updated.shipment_number} diterima oleh ${receivedBy}`,
      before_data: { status: existing.status },
      after_data: {
        status: result.updated.status,
        received_by: result.updated.received_by,
        arrival_temp: result.updated.arrival_temp,
        discrepancy_numbers: dscNumbers,
      },
    })
    return {
      success: true,
      data: {
        ...result.updated,
        total_weight_kg: Number(result.updated.total_weight_kg),
        discrepancies: result.createdDiscrepancies,
      },
    }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function approveDiscrepancyStage1(
  discrepancyId: number,
  data: {
    resolution_type: string
    resolution_notes: string
    create_replacement?: boolean
  }
) {
  try {
    const guard = await requireModuleAction('SHIPMENT', 'VIEW')
    if (!guard.ok) return { success: false, error: guard.error }
    const canApproveStage1 =
      hasUserPermission(guard.actor, 'APPROVE_STOCK_ACTION') ||
      (['ADMIN', 'KEPALA_GUDANG'].includes(guard.actor.role) &&
        hasModuleAction(guard.actor, 'SHIPMENT', 'CREATE'))
    if (!canApproveStage1) {
      return {
        success: false,
        error: 'Approval Tahap 1 memerlukan peran Kepala Gudang / Admin (non View-Only) atau izin Persetujuan Stok',
      }
    }

    const existing = await prisma.deliveryDiscrepancy.findUnique({
      where: { id: discrepancyId },
      include: { shipment: true, item: true },
    })
    if (!existing) return { success: false, error: 'Tiket discrepancy tidak ditemukan' }
    if (existing.status !== 'OPEN') {
      return {
        success: false,
        error: `Tiket ${existing.discrepancy_number} berstatus ${existing.status}, tidak dapat diproses di Tahap 1`,
      }
    }

    const allowedResolutions = VALID_RESOLUTIONS_BY_TYPE[existing.discrepancy_type] || []
    if (!allowedResolutions.includes(data.resolution_type)) {
      return {
        success: false,
        error: `Resolusi ${data.resolution_type} tidak sesuai dengan jenis discrepancy ${existing.discrepancy_type}`,
      }
    }

    const notes = (data.resolution_notes || '').trim()
    if (!notes) {
      return { success: false, error: 'Catatan investigasi Kepala Gudang wajib diisi' }
    }

    const updated = await prisma.deliveryDiscrepancy.update({
      where: { id: discrepancyId },
      data: {
        status: 'PENDING_APJ',
        resolution_type: data.resolution_type,
        create_replacement: Boolean(data.create_replacement),
        resolution_notes: notes,
        kg_approved_by: guard.actor.full_name || guard.actor.username,
        kg_approved_at: new Date(),
      },
    })

    safeRevalidatePath('/tracking')
    safeRevalidatePath('/reports')
    safeRevalidatePath('/')
    await recordAuditLog({
      actor: guard.actor,
      action: 'DISCREPANCY_STAGE1_APPROVED',
      entity_type: 'DeliveryDiscrepancy',
      entity_id: updated.id,
      summary: `Approval Tahap 1 (Kepala Gudang) ${updated.discrepancy_number} -> PENDING_APJ (${data.resolution_type})`,
      before_data: { status: existing.status, resolution_type: existing.resolution_type },
      after_data: {
        status: updated.status,
        resolution_type: updated.resolution_type,
        create_replacement: updated.create_replacement,
        kg_approved_by: updated.kg_approved_by,
      },
    })
    return { success: true, data: updated }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function approveDiscrepancyStage2APJ(
  discrepancyId: number,
  data: {
    decision: 'APPROVE' | 'REJECT'
    apj_notes?: string
  }
) {
  try {
    const guard = await requireModuleAction('SHIPMENT', 'VIEW')
    if (!guard.ok) return { success: false, error: guard.error }
    if (!['ADMIN', 'APJ'].includes(guard.actor.role)) {
      return {
        success: false,
        error: 'Approval Tahap 2 (Final) hanya dapat dilakukan oleh APJ atau Admin',
      }
    }

    const existing = await prisma.deliveryDiscrepancy.findUnique({
      where: { id: discrepancyId },
      include: {
        item: true,
        shipment: {
          include: {
            outbound: {
              include: { contact: true },
            },
          },
        },
      },
    })
    if (!existing) return { success: false, error: 'Tiket discrepancy tidak ditemukan' }
    if (existing.status !== 'PENDING_APJ') {
      return {
        success: false,
        error: `Tiket ${existing.discrepancy_number} berstatus ${existing.status}, harus PENDING_APJ untuk verifikasi APJ`,
      }
    }

    const apjNotes = (data.apj_notes || '').trim()
    const actorName = guard.actor.full_name || guard.actor.username

    if (data.decision === 'REJECT') {
      if (!apjNotes) {
        return { success: false, error: 'Alasan penolakan / revisi APJ wajib diisi' }
      }
      const combinedNotes = [existing.resolution_notes, `[Revisi APJ (${actorName}): ${apjNotes}]`]
        .filter(Boolean)
        .join(' | ')

      const reverted = await prisma.deliveryDiscrepancy.update({
        where: { id: discrepancyId },
        data: {
          status: 'OPEN',
          resolution_notes: combinedNotes,
          kg_approved_by: null,
          kg_approved_at: null,
        },
      })

      safeRevalidatePath('/tracking')
      safeRevalidatePath('/reports')
      await recordAuditLog({
        actor: guard.actor,
        action: 'DISCREPANCY_STAGE2_REJECTED',
        entity_type: 'DeliveryDiscrepancy',
        entity_id: reverted.id,
        summary: `APJ mengembalikan ${reverted.discrepancy_number} ke OPEN untuk revisi: ${apjNotes}`,
        before_data: { status: existing.status, kg_approved_by: existing.kg_approved_by },
        after_data: { status: reverted.status, apj_notes: apjNotes },
      })
      return { success: true, data: reverted }
    }

    if (!existing.resolution_type) {
      return { success: false, error: 'Resolusi Kepala Gudang belum dipilih' }
    }

    // Pre-generate linked document numbers outside SQLite transaction
    const resType = existing.resolution_type
    const needsRet = resType === 'RETURN_CLINIC_23A'
    const needsReq =
      resType === 'CLAIM_AND_RESEND_REQ' ||
      resType === 'OVERAGE_CREATE_REQ' ||
      ((resType === 'QUARANTINE_27B' || resType === 'DISPOSED_AT_OUTLET') &&
        existing.create_replacement)

    const retNumber = needsRet ? await nextReturnNumber('CLINIC') : null
    const reqNumber = needsReq ? await nextREQNumber() : null

    const partnerName =
      existing.shipment.outbound?.contact?.name ||
      existing.shipment.outbound?.destination ||
      'Customer'
    const contactId = existing.shipment.outbound?.contact_id ?? null

    const resolved = await prisma.$transaction(async (tx) => {
      // Atomic claim prevents concurrent double-resolution (duplicate ReturnOrder / ItemRequest / StockMovement)
      const claimed = await tx.deliveryDiscrepancy.updateMany({
        where: { id: discrepancyId, status: 'PENDING_APJ' },
        data: { status: 'RESOLVED' },
      })
      if (claimed.count === 0) {
        throw new Error(`Tiket ${existing.discrepancy_number} sudah diselesaikan oleh transaksi lain`)
      }

      let linkedDocType: string | null = null
      let linkedDocNumber: string | null = null

      if (resType === 'RETURN_CLINIC_23A' && retNumber) {
        let bin23A = await tx.storageLocation.findUnique({ where: { bin_code: '23-A' } })
        if (!bin23A) {
          bin23A = await tx.storageLocation.create({
            data: {
              zone_code: '23',
              zone_name: 'Retur Customer (To WH)',
              bin_code: '23-A',
              is_salable: false,
              is_active: true,
            },
          })
        }

        const existingBatch = await tx.inventoryBatch.findUnique({
          where: {
            item_id_location_id_batch_number_expired_date: {
              item_id: existing.item_id,
              location_id: bin23A.id,
              batch_number: existing.batch_number,
              expired_date: existing.expired_date,
            },
          },
        })

        let balanceAfter = existing.qty_discrepancy
        if (existingBatch) {
          const updatedBatch = await tx.inventoryBatch.update({
            where: { id: existingBatch.id },
            data: {
              qty_physical: existingBatch.qty_physical + existing.qty_discrepancy,
              qty_available: existingBatch.qty_available + existing.qty_discrepancy,
            },
          })
          balanceAfter = updatedBatch.qty_physical
        } else {
          await tx.inventoryBatch.create({
            data: {
              item_id: existing.item_id,
              location_id: bin23A.id,
              batch_number: existing.batch_number,
              expired_date: existing.expired_date,
              qty_physical: existing.qty_discrepancy,
              qty_reserved: 0,
              qty_available: existing.qty_discrepancy,
            },
          })
        }

        await tx.returnOrder.create({
          data: {
            return_number: retNumber,
            return_type: 'CLINIC',
            contact_id: contactId,
            partner_name: partnerName,
            reference_doc: `${existing.shipment.shipment_number} / ${existing.discrepancy_number}`,
            item_id: existing.item_id,
            location_id: bin23A.id,
            batch_number: existing.batch_number,
            expired_date: existing.expired_date,
            qty: existing.qty_discrepancy,
            reason: `[Discrepancy Kurang] ${existing.notes}${existing.resolution_notes ? ` — ${existing.resolution_notes}` : ''}`,
            status: 'COMPLETED',
            processed_by: actorName,
          },
        })

        await tx.stockMovement.create({
          data: {
            item_id: existing.item_id,
            bin_code: bin23A.bin_code,
            batch_number: existing.batch_number,
            expired_date: existing.expired_date,
            movement_type: 'RETURN_IN',
            reference_no: retNumber,
            qty_change: existing.qty_discrepancy,
            balance_after: balanceAfter,
            actor_user_id: guard.actor.id,
            actor_username: guard.actor.username,
            actor_name: guard.actor.full_name,
            actor_role: guard.actor.role,
          },
        })

        linkedDocType = 'RETURN_CLINIC'
        linkedDocNumber = retNumber
      } else if (resType === 'CLAIM_AND_RESEND_REQ' && reqNumber) {
        await tx.itemRequest.create({
          data: {
            request_number: reqNumber,
            contact_id: contactId,
            requester_name: `Discrepancy ${existing.discrepancy_number} (${actorName})`,
            destination: partnerName,
            priority: 'URGENT',
            status: 'OPEN',
            notes: `[Kirim Pengganti — Klaim Ekspedisi] Ref ${existing.shipment.shipment_number} / ${existing.discrepancy_number}: ${existing.resolution_notes || existing.notes}`,
            items: {
              create: [
                {
                  item_id: existing.item_id,
                  qty_requested: existing.qty_discrepancy,
                },
              ],
            },
          },
        })
        linkedDocType = 'ITEM_REQUEST'
        linkedDocNumber = reqNumber
      } else if (resType === 'OVERAGE_CREATE_REQ' && reqNumber) {
        await tx.itemRequest.create({
          data: {
            request_number: reqNumber,
            contact_id: contactId,
            requester_name: `Discrepancy ${existing.discrepancy_number} (${actorName})`,
            destination: partnerName,
            priority: 'NORMAL',
            status: 'OPEN',
            notes: `[Permintaan Tambahan — Lebih Kirim] Ref ${existing.shipment.shipment_number} / ${existing.discrepancy_number}: ${existing.resolution_notes || existing.notes}`,
            items: {
              create: [
                {
                  item_id: existing.item_id,
                  qty_requested: existing.qty_discrepancy,
                },
              ],
            },
          },
        })
        linkedDocType = 'ITEM_REQUEST'
        linkedDocNumber = reqNumber
      } else if (resType === 'OVERAGE_RETURNED') {
        linkedDocType = 'OVERAGE_RETURNED'
        linkedDocNumber = existing.discrepancy_number
      } else if (resType === 'QUARANTINE_27B') {
        let bin27B = await tx.storageLocation.findUnique({ where: { bin_code: '27-B' } })
        if (!bin27B) {
          bin27B = await tx.storageLocation.create({
            data: {
              zone_code: '27',
              zone_name: 'Karantina Pengiriman (Rusak/Pecah)',
              bin_code: '27-B',
              is_salable: false,
              is_active: true,
            },
          })
        }

        const existingBatch = await tx.inventoryBatch.findUnique({
          where: {
            item_id_location_id_batch_number_expired_date: {
              item_id: existing.item_id,
              location_id: bin27B.id,
              batch_number: existing.batch_number,
              expired_date: existing.expired_date,
            },
          },
        })

        let balanceAfter = existing.qty_discrepancy
        if (existingBatch) {
          const updatedBatch = await tx.inventoryBatch.update({
            where: { id: existingBatch.id },
            data: {
              qty_physical: existingBatch.qty_physical + existing.qty_discrepancy,
              qty_available: existingBatch.qty_available + existing.qty_discrepancy,
            },
          })
          balanceAfter = updatedBatch.qty_physical
        } else {
          await tx.inventoryBatch.create({
            data: {
              item_id: existing.item_id,
              location_id: bin27B.id,
              batch_number: existing.batch_number,
              expired_date: existing.expired_date,
              qty_physical: existing.qty_discrepancy,
              qty_reserved: 0,
              qty_available: existing.qty_discrepancy,
            },
          })
        }

        await tx.stockMovement.create({
          data: {
            item_id: existing.item_id,
            bin_code: bin27B.bin_code,
            batch_number: existing.batch_number,
            expired_date: existing.expired_date,
            movement_type: 'DISCREPANCY_QUARANTINE',
            reference_no: existing.discrepancy_number,
            qty_change: existing.qty_discrepancy,
            balance_after: balanceAfter,
            actor_user_id: guard.actor.id,
            actor_username: guard.actor.username,
            actor_name: guard.actor.full_name,
            actor_role: guard.actor.role,
          },
        })

        if (reqNumber) {
          await tx.itemRequest.create({
            data: {
              request_number: reqNumber,
              contact_id: contactId,
              requester_name: `Discrepancy ${existing.discrepancy_number} (${actorName})`,
              destination: partnerName,
              priority: 'URGENT',
              status: 'OPEN',
              notes: `[Kirim Pengganti — Barang Pecah/Rusak di Pengiriman] Ref ${existing.shipment.shipment_number} / ${existing.discrepancy_number}`,
              items: {
                create: [
                  {
                    item_id: existing.item_id,
                    qty_requested: existing.qty_discrepancy,
                  },
                ],
              },
            },
          })
        }

        linkedDocType = 'QUARANTINE_BIN'
        linkedDocNumber = reqNumber ? `27-B / ${reqNumber}` : '27-B'
      } else if (resType === 'DISPOSED_AT_OUTLET') {
        if (reqNumber) {
          await tx.itemRequest.create({
            data: {
              request_number: reqNumber,
              contact_id: contactId,
              requester_name: `Discrepancy ${existing.discrepancy_number} (${actorName})`,
              destination: partnerName,
              priority: 'URGENT',
              status: 'OPEN',
              notes: `[Kirim Pengganti — Musnah di Outlet] Ref ${existing.shipment.shipment_number} / ${existing.discrepancy_number}`,
              items: {
                create: [
                  {
                    item_id: existing.item_id,
                    qty_requested: existing.qty_discrepancy,
                  },
                ],
              },
            },
          })
        }
        linkedDocType = 'DISPOSED_OUTLET'
        linkedDocNumber = reqNumber || existing.discrepancy_number
      }

      const finalNotes = apjNotes
        ? [existing.resolution_notes, `[APJ: ${apjNotes}]`].filter(Boolean).join(' | ')
        : existing.resolution_notes

      return tx.deliveryDiscrepancy.update({
        where: { id: discrepancyId },
        data: {
          status: 'RESOLVED',
          resolution_notes: finalNotes,
          linked_doc_type: linkedDocType,
          linked_doc_number: linkedDocNumber,
          apj_approved_by: actorName,
          apj_approved_at: new Date(),
        },
      })
    })

    safeRevalidatePath('/tracking')
    safeRevalidatePath('/shipment')
    safeRevalidatePath('/returns/clinic')
    safeRevalidatePath('/item-requests')
    safeRevalidatePath('/stock')
    safeRevalidatePath('/adjustment-stock')
    safeRevalidatePath('/reports')
    safeRevalidatePath('/')

    await recordAuditLog({
      actor: guard.actor,
      action: 'DISCREPANCY_STAGE2_APPROVED',
      entity_type: 'DeliveryDiscrepancy',
      entity_id: resolved.id,
      summary: `Approval Final (APJ) ${resolved.discrepancy_number} -> RESOLVED (${resolved.resolution_type}, dok: ${resolved.linked_doc_number || '-'})`,
      before_data: { status: existing.status, resolution_type: existing.resolution_type },
      after_data: {
        status: resolved.status,
        linked_doc_type: resolved.linked_doc_type,
        linked_doc_number: resolved.linked_doc_number,
        apj_approved_by: resolved.apj_approved_by,
      },
    })

    return { success: true, data: resolved }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function createAndApproveStockDisposal(data: {
  inventory_batch_id: number
  qty: number
  reason: string
}) {
  try {
    const guard = await requireModuleAction('EXPIRY', 'APPROVE')
    if (!guard.ok) return { success: false, error: guard.error }

    const qty = Number(data.qty)
    const reason = (data.reason || '').trim()
    if (!Number.isInteger(qty) || qty <= 0) {
      return { success: false, error: 'Qty pemusnahan harus > 0' }
    }
    if (!reason) return { success: false, error: 'Alasan pemusnahan wajib diisi' }

    const disposal_number = await nextDSPNumber()

    const result = await prisma.$transaction(async (tx) => {
      const batch = await tx.inventoryBatch.findUnique({
        where: { id: data.inventory_batch_id },
        include: { location: true, item: true },
      })
      if (!batch) throw new Error('Batch tidak ditemukan')
      if (batch.location.is_salable || batch.location.is_dedicated_outbound) {
        throw new Error(`Pemusnahan hanya boleh dari rak Non-Salable / Expired / Karantina (${batch.location.bin_code} bukan rak non-salable)`)
      }
      if (batch.qty_available < qty) {
        throw new Error(`Stok tersedia di ${batch.location.bin_code} tidak mencukupi (Tersedia: ${batch.qty_available})`)
      }

      const newPhysical = batch.qty_physical - qty
      const newAvailable = batch.qty_available - qty

      await tx.inventoryBatch.update({
        where: { id: batch.id },
        data: {
          qty_physical: newPhysical,
          qty_available: newAvailable,
        },
      })

      const disposal = await tx.stockDisposal.create({
        data: {
          disposal_number,
          item_id: batch.item_id,
          location_id: batch.location_id,
          batch_number: batch.batch_number,
          expired_date: batch.expired_date,
          qty,
          reason,
          status: 'APPROVED',
          requested_by: guard.actor.full_name,
          approved_by: guard.actor.full_name,
          approved_at: new Date(),
        },
      })

      await tx.stockMovement.create({
        data: {
          item_id: batch.item_id,
          bin_code: batch.location.bin_code,
          batch_number: batch.batch_number,
          expired_date: batch.expired_date,
          movement_type: 'STOCK_DISPOSAL',
          reference_no: disposal_number,
          qty_change: -qty,
          balance_after: newPhysical,
          ...movementActorFields(guard.actor),
        },
      })

      return disposal
    })

    for (const p of ['/adjustment-stock', '/expiry', '/stock', '/reports', '/']) {
      safeRevalidatePath(p)
    }
    await recordAuditLog({
      actor: guard.actor,
      action: 'STOCK_DISPOSAL',
      entity_type: 'StockDisposal',
      entity_id: result.id,
      summary: `Berita Acara Pemusnahan ${result.disposal_number} (qty ${qty})`,
      after_data: result,
    })
    return { success: true, data: result }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function adjustNonSalableStock(data: {
  inventory_batch_id: number
  adjustment_type: 'ADD' | 'SUBTRACT' | 'DISPOSAL'
  qty: number
  reason: string
}) {
  try {
    const guard = await requireModuleAction('EXPIRY', 'APPROVE')
    if (!guard.ok) return { success: false, error: guard.error }

    const qty = Number(data.qty)
    const reason = (data.reason || '').trim()
    const adjType = data.adjustment_type

    if (!['ADD', 'SUBTRACT', 'DISPOSAL'].includes(adjType)) {
      return { success: false, error: 'Tipe adjustment tidak valid' }
    }
    if (!Number.isInteger(qty) || qty <= 0) {
      return { success: false, error: 'Qty adjustment harus bilangan bulat > 0' }
    }
    if (!reason) {
      return { success: false, error: 'Alasan adjustment / No. Berita Acara wajib diisi' }
    }

    if (adjType === 'DISPOSAL') {
      return createAndApproveStockDisposal({
        inventory_batch_id: data.inventory_batch_id,
        qty,
        reason,
      })
    }

    const now = new Date()
    const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`
    const counter = await prisma.docCounter.upsert({
      where: { key: `ADJ-${ym}` },
      update: { value: { increment: 1 } },
      create: { key: `ADJ-${ym}`, value: 1 },
    })
    const adjNumber = `ADJ-${ym}-${String(counter.value).padStart(4, '0')}`

    const result = await prisma.$transaction(async (tx) => {
      const batch = await tx.inventoryBatch.findUnique({
        where: { id: data.inventory_batch_id },
        include: { location: true, item: true },
      })
      if (!batch) throw new Error('Batch tidak ditemukan')
      if (batch.location.is_salable || batch.location.is_dedicated_outbound) {
        throw new Error(
          `Adjustment Stock di menu ini hanya untuk zona Non-Salable seperti Zona 27 (Karantina), Zona 25 (Expired), atau Zona 23 (Retur). Lokasi ${batch.location.bin_code} bukan zona non-salable.`
        )
      }

      const delta = adjType === 'ADD' ? qty : -qty
      if (delta < 0 && batch.qty_available < qty) {
        throw new Error(
          `Stok tersedia di ${batch.location.bin_code} tidak mencukupi untuk dikurangi (Tersedia: ${batch.qty_available}, Diminta: ${qty})`
        )
      }

      const newPhysical = batch.qty_physical + delta
      const newAvailable = batch.qty_available + delta

      const updatedBatch = await tx.inventoryBatch.update({
        where: { id: batch.id },
        data: {
          qty_physical: newPhysical,
          qty_available: newAvailable,
        },
      })

      await tx.stockMovement.create({
        data: {
          item_id: batch.item_id,
          bin_code: batch.location.bin_code,
          batch_number: batch.batch_number,
          expired_date: batch.expired_date,
          movement_type: 'STOCK_ADJUSTMENT',
          reference_no: adjNumber,
          qty_change: delta,
          balance_after: newPhysical,
          ...movementActorFields(guard.actor),
        },
      })

      return {
        adjustment_number: adjNumber,
        adjustment_type: adjType,
        qty_change: delta,
        bin_code: batch.location.bin_code,
        zone_code: batch.location.zone_code,
        item_code: batch.item.item_code,
        item_name: batch.item.item_name,
        batch_number: batch.batch_number,
        before_physical: batch.qty_physical,
        after_physical: updatedBatch.qty_physical,
        reason,
      }
    })

    for (const p of ['/adjustment-stock', '/expiry', '/stock', '/reports', '/']) {
      safeRevalidatePath(p)
    }

    await recordAuditLog({
      actor: guard.actor,
      action: 'STOCK_ADJUSTMENT',
      entity_type: 'InventoryBatch',
      entity_id: data.inventory_batch_id,
      summary: `Adjustment Stock ${result.adjustment_number} (${result.qty_change > 0 ? '+' : ''}${result.qty_change}) pada ${result.bin_code} [Zona ${result.zone_code}] — ${result.item_code} (${result.batch_number}): ${reason}`,
      before_data: { qty_physical: result.before_physical, bin_code: result.bin_code },
      after_data: result,
    })

    return { success: true, data: result }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function correctBatchMetadata(data: {
  inventory_batch_id: number
  new_batch_number: string
  new_expired_date: string // YYYY-MM-DD
  qty: number
  reason: string
}) {
  try {
    const guard = await requireModuleAction('EXPIRY', 'APPROVE')
    if (!guard.ok) return { success: false, error: guard.error }

    const newBatchNo = (data.new_batch_number || '').trim().toUpperCase()
    const reason = (data.reason || '').trim()
    const qty = Number(data.qty)
    const parsedExp = parseImportDate((data.new_expired_date || '').trim()) ?? new Date(data.new_expired_date)

    if (!newBatchNo) {
      return { success: false, error: 'Nomor Batch baru wajib diisi' }
    }
    if (isNaN(parsedExp.getTime())) {
      return { success: false, error: 'Format Expired Date baru tidak valid' }
    }
    if (!Number.isInteger(qty) || qty <= 0) {
      return { success: false, error: 'Qty koreksi harus bilangan bulat > 0' }
    }
    if (!reason) {
      return { success: false, error: 'Alasan koreksi batch wajib diisi' }
    }

    const now = new Date()
    const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`
    const counter = await prisma.docCounter.upsert({
      where: { key: `BCR-${ym}` },
      update: { value: { increment: 1 } },
      create: { key: `BCR-${ym}`, value: 1 },
    })
    const corrNumber = `BCR-${ym}-${String(counter.value).padStart(4, '0')}`

    const result = await prisma.$transaction(async (tx) => {
      const source = await tx.inventoryBatch.findUnique({
        where: { id: data.inventory_batch_id },
        include: { location: true, item: true },
      })
      if (!source) throw new Error('Batch sumber tidak ditemukan')

      if (source.qty_available < qty) {
        throw new Error(
          `Qty koreksi (${qty}) melebihi stok tersedia (${source.qty_available}).` +
            (source.qty_reserved > 0
              ? ` Terdapat ${source.qty_reserved} unit sedang direservasi oleh DO aktif.`
              : '')
        )
      }

      const oldBatchNorm = source.batch_number.trim().toUpperCase()
      const oldExpIso = source.expired_date.toISOString().slice(0, 10)
      const newExpIso = parsedExp.toISOString().slice(0, 10)
      if (oldBatchNorm === newBatchNo && oldExpIso === newExpIso) {
        throw new Error('Nomor Batch dan Expired Date baru sama dengan data lama — tidak ada perubahan.')
      }

      const newSourcePhysical = source.qty_physical - qty
      const newSourceAvailable = source.qty_available - qty

      await tx.inventoryBatch.update({
        where: { id: source.id },
        data: {
          qty_physical: newSourcePhysical,
          qty_available: newSourceAvailable,
        },
      })

      const targetBatch = await tx.inventoryBatch.upsert({
        where: {
          item_id_location_id_batch_number_expired_date: {
            item_id: source.item_id,
            location_id: source.location_id,
            batch_number: newBatchNo,
            expired_date: parsedExp,
          },
        },
        update: {
          qty_physical: { increment: qty },
          qty_available: { increment: qty },
        },
        create: {
          item_id: source.item_id,
          location_id: source.location_id,
          batch_number: newBatchNo,
          expired_date: parsedExp,
          qty_physical: qty,
          qty_reserved: 0,
          qty_available: qty,
        },
      })

      await tx.stockMovement.create({
        data: {
          item_id: source.item_id,
          bin_code: source.location.bin_code,
          batch_number: source.batch_number,
          expired_date: source.expired_date,
          movement_type: 'BATCH_CORRECTION_OUT',
          reference_no: corrNumber,
          qty_change: -qty,
          balance_after: newSourcePhysical,
          ...movementActorFields(guard.actor),
        },
      })

      await tx.stockMovement.create({
        data: {
          item_id: source.item_id,
          bin_code: source.location.bin_code,
          batch_number: newBatchNo,
          expired_date: parsedExp,
          movement_type: 'BATCH_CORRECTION_IN',
          reference_no: corrNumber,
          qty_change: qty,
          balance_after: targetBatch.qty_physical,
          ...movementActorFields(guard.actor),
        },
      })

      return {
        correction_number: corrNumber,
        item_code: source.item.item_code,
        item_name: source.item.item_name,
        bin_code: source.location.bin_code,
        old_batch_number: source.batch_number,
        old_expired_date: oldExpIso,
        new_batch_number: newBatchNo,
        new_expired_date: newExpIso,
        qty,
        source_batch_id: source.id,
        target_batch_id: targetBatch.id,
        reason,
      }
    })

    for (const p of ['/adjustment-stock', '/expiry', '/stock', '/reports', '/item-requests', '/outbound', '/']) {
      safeRevalidatePath(p)
    }

    await recordAuditLog({
      actor: guard.actor,
      action: 'CORRECT_BATCH',
      entity_type: 'InventoryBatch',
      entity_id: result.target_batch_id,
      summary: `Koreksi Batch ${result.correction_number} di ${result.bin_code}: ${result.item_code} (${result.old_batch_number} ED ${result.old_expired_date} -> ${result.new_batch_number} ED ${result.new_expired_date}) qty ${qty} — ${reason}`,
      before_data: {
        batch_id: result.source_batch_id,
        batch_number: result.old_batch_number,
        expired_date: result.old_expired_date,
      },
      after_data: result,
    })

    return { success: true, data: result }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

// --- MODULE 6: AUTO-FLAG EXPIRED TO ZONE 25 ---

export async function autoFlagExpiredToZone25() {
  try {
    const guard = await requireModuleAction('EXPIRY', 'APPROVE')
    if (!guard.ok) return { success: false, error: guard.error }

    const today = new Date()
    let count = 0

    // Pre-generate safe, unique transfer numbers BEFORE opening the DB transaction
    const pendingCount = await prisma.inventoryBatch.count({
      where: {
        expired_date: { lte: today },
        qty_physical: { gt: 0 },
        qty_available: { gt: 0 },
        location: { is_salable: true },
      },
    })
    const transferNumbers: string[] = []
    for (let i = 0; i < pendingCount; i++) {
      transferNumbers.push(await nextTRFNumber())
    }

    await prisma.$transaction(async (tx) => {
      // Find destination expired bin (25-A)
      let destLoc = await tx.storageLocation.findFirst({
        where: { zone_code: '25' },
      })

      if (!destLoc) {
        destLoc = await tx.storageLocation.create({
          data: {
            zone_code: '25',
            zone_name: 'Expired / Barang Kedaluwarsa',
            bin_code: '25-A',
            is_salable: false,
            description: 'Area Karantina Barang Kedaluwarsa',
          },
        })
      }

      // Find all batches currently in salable zones where expired_date <= today and qty_physical > 0
      const expiredBatches = await tx.inventoryBatch.findMany({
        where: {
          expired_date: { lte: today },
          qty_physical: { gt: 0 },
          location: {
            is_salable: true,
          },
        },
        include: { location: true },
      })

      for (const batch of expiredBatches) {
        const moveQty = batch.qty_available
        if (moveQty <= 0) continue

        const transfer_number = transferNumbers[count]
        if (!transfer_number) throw new Error('Nomor mutasi tidak tersedia, silakan ulangi')

        // Deduct source
        await tx.inventoryBatch.update({
          where: { id: batch.id },
          data: {
            qty_physical: batch.qty_physical - moveQty,
            qty_available: batch.qty_available - moveQty,
          },
        })

        // Upsert target
        const targetBatch = await tx.inventoryBatch.findUnique({
          where: {
            item_id_location_id_batch_number_expired_date: {
              item_id: batch.item_id,
              location_id: destLoc.id,
              batch_number: batch.batch_number,
              expired_date: batch.expired_date,
            },
          },
        })

        const targetPhysical = (targetBatch?.qty_physical || 0) + moveQty
        const targetAvailable = (targetBatch?.qty_available || 0) + moveQty

        await tx.inventoryBatch.upsert({
          where: {
            item_id_location_id_batch_number_expired_date: {
              item_id: batch.item_id,
              location_id: destLoc.id,
              batch_number: batch.batch_number,
              expired_date: batch.expired_date,
            },
          },
          update: {
            qty_physical: targetPhysical,
            qty_available: targetAvailable,
          },
          create: {
            item_id: batch.item_id,
            location_id: destLoc.id,
            batch_number: batch.batch_number,
            expired_date: batch.expired_date,
            qty_physical: moveQty,
            qty_reserved: 0,
            qty_available: moveQty,
          },
        })

        // Create StockTransfer
        await tx.stockTransfer.create({
          data: {
            transfer_number,
            item_id: batch.item_id,
            batch_number: batch.batch_number,
            expired_date: batch.expired_date,
            from_location_id: batch.location_id,
            to_location_id: destLoc.id,
            qty: moveQty,
            reason: 'Auto-Flag Expired Segregation to Zone 25',
            transferred_by: 'SYSTEM / APOTEKER',
          },
        })

        // Movement audit
        await tx.stockMovement.create({
          data: {
            item_id: batch.item_id,
            bin_code: batch.location.bin_code,
            batch_number: batch.batch_number,
            expired_date: batch.expired_date,
            movement_type: 'TRANSFER_OUT',
            reference_no: transfer_number,
            qty_change: -moveQty,
            balance_after: batch.qty_physical - moveQty,
            ...movementActorFields(guard.actor),
          },
        })

        await tx.stockMovement.create({
          data: {
            item_id: batch.item_id,
            bin_code: destLoc.bin_code,
            batch_number: batch.batch_number,
            expired_date: batch.expired_date,
            movement_type: 'TRANSFER_IN',
            reference_no: transfer_number,
            qty_change: moveQty,
            balance_after: targetPhysical,
            ...movementActorFields(guard.actor),
          },
        })

        count++
      }
    })

    safeRevalidatePath('/reports')
    safeRevalidatePath('/transfers')
    safeRevalidatePath('/')
    await recordAuditLog({
      actor: guard.actor,
      action: 'AUTO_FLAG_EXPIRED',
      entity_type: 'InventoryBatch',
      summary: `Memindahkan ${count} batch kedaluwarsa dari rak salable ke Zona 25 (Expired)`,
      after_data: { movedBatchesCount: count },
    })
    return { success: true, count }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

// --- MODULE 7: RETURNS (VENDOR FROM WH & CLINIC TO WH) ---

// Return Vendor: From WH -> Vendor (Deducts from source warehouse batch)
export async function createVendorReturn(data: {
  partner_name: string
  reference_doc?: string
  item_id: number
  location_id: number
  batch_number: string
  expired_date: string
  qty: number
  reason: string
  processed_by: string
}) {
  try {
    const guard = await requireModuleAction('RETURNS_VENDOR', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const qty = Number(data.qty)
    if (qty <= 0) throw new Error('Jumlah retur harus lebih besar dari 0')
    const return_number = await nextReturnNumber('VENDOR')

    const parsedExp = data.expired_date ? parseImportDate(data.expired_date) ?? new Date(data.expired_date) : null
    const validExp = parsedExp && !isNaN(parsedExp.getTime()) ? parsedExp : null

    const result = await prisma.$transaction(async (tx) => {
      const sourceBatch =
        (validExp
          ? await tx.inventoryBatch.findFirst({
              where: {
                item_id: data.item_id,
                location_id: data.location_id,
                batch_number: data.batch_number.trim(),
                expired_date: getDayBounds(validExp),
              },
              include: { location: true },
            })
          : null) ||
        (await tx.inventoryBatch.findFirst({
          where: {
            item_id: data.item_id,
            location_id: data.location_id,
            batch_number: data.batch_number.trim(),
          },
          include: { location: true },
        }))

      if (!sourceBatch) throw new Error('Batch tidak ditemukan di lokasi rak tersebut')
      if (sourceBatch.location.zone_code !== '23') {
        throw new Error('Retur ke Vendor hanya dapat diambil dari Lokasi 23 (Ruang Retur)')
      }
      if (sourceBatch.qty_available < qty) {
        throw new Error(
          `Stok tersedia tidak mencukupi untuk retur ke vendor (Tersedia: ${sourceBatch.qty_available}, Diminta: ${qty})`
        )
      }

      const newPhysical = sourceBatch.qty_physical - qty
      const newAvailable = sourceBatch.qty_available - qty

      await tx.inventoryBatch.update({
        where: { id: sourceBatch.id },
        data: {
          qty_physical: newPhysical,
          qty_available: newAvailable,
        },
      })

      const contact_id = await resolveContactId(tx, data.partner_name, 'SUPPLIER')
      const ret = await tx.returnOrder.create({
        data: {
          return_number,
          return_type: 'VENDOR',
          contact_id,
          partner_name: data.partner_name.trim(),
          reference_doc: data.reference_doc?.trim() || null,
          item_id: data.item_id,
          location_id: data.location_id,
          batch_number: sourceBatch.batch_number,
          expired_date: sourceBatch.expired_date,
          qty,
          reason: data.reason.trim(),
          status: 'COMPLETED',
          processed_by: data.processed_by.trim() || guard.actor.full_name,
        },
      })

      await tx.stockMovement.create({
        data: {
          item_id: data.item_id,
          bin_code: sourceBatch.location.bin_code,
          batch_number: sourceBatch.batch_number,
          expired_date: sourceBatch.expired_date,
          movement_type: 'RETURN_OUT',
          reference_no: return_number,
          qty_change: -qty,
          balance_after: newPhysical,
          ...movementActorFields(guard.actor),
        },
      })

      return ret
    })

    safeRevalidatePath('/returns/vendor')
    safeRevalidatePath('/stock')
    safeRevalidatePath('/reports')
    safeRevalidatePath('/')
    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_VENDOR_RETURN',
      entity_type: 'ReturnOrder',
      entity_id: result.id,
      summary: `Retur vendor ${result.return_number} ke ${data.partner_name.trim()} (${data.batch_number.trim()} qty ${qty})`,
      after_data: result,
    })
    return { success: true, data: result }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

// Return Clinic: From Clinic/Faskes -> To WH (Increments target warehouse bin, e.g. 23-A Retur)
export async function createClinicReturn(data: {
  partner_name: string
  reference_doc?: string
  item_id: number
  location_id: number
  batch_number: string
  expired_date: string
  qty: number
  reason: string
  processed_by: string
}) {
  try {
    const guard = await requireModuleAction('RETURNS_CLINIC', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const qty = Number(data.qty)
    if (qty <= 0) throw new Error('Jumlah retur harus lebih besar dari 0')
    if (!data.batch_number.trim()) throw new Error('Nomor batch harus diisi')

    const expDate = parseImportDate(data.expired_date) ?? new Date(data.expired_date)
    if (isNaN(expDate.getTime())) {
      throw new Error(`Format Expired Date "${data.expired_date}" tidak valid`)
    }
    const return_number = await nextReturnNumber('CLINIC')

    const result = await prisma.$transaction(async (tx) => {
      const targetLoc = await tx.storageLocation.findUnique({
        where: { id: data.location_id },
      })
      if (!targetLoc) throw new Error('Lokasi rak tujuan tidak ditemukan')
      if (targetLoc.is_salable) {
        throw new Error(
          'Retur dari Customer wajib ditempatkan ke rak Non-Salable (misal: 23-A Retur atau 27-A Karantina) sebelum pemeriksaan QC'
        )
      }

      const existingBatch = await tx.inventoryBatch.findFirst({
        where: {
          item_id: data.item_id,
          location_id: data.location_id,
          batch_number: data.batch_number.trim().toUpperCase(),
          expired_date: getDayBounds(expDate),
        },
      })

      const newPhysical = (existingBatch?.qty_physical || 0) + qty
      const newAvailable = (existingBatch?.qty_available || 0) + qty

      if (existingBatch) {
        await tx.inventoryBatch.update({
          where: { id: existingBatch.id },
          data: {
            qty_physical: newPhysical,
            qty_available: newAvailable,
          },
        })
      } else {
        await tx.inventoryBatch.create({
          data: {
            item_id: data.item_id,
            location_id: data.location_id,
            batch_number: data.batch_number.trim().toUpperCase(),
            expired_date: expDate,
            qty_physical: qty,
            qty_reserved: 0,
            qty_available: qty,
          },
        })
      }

      const contact_id = await resolveContactId(tx, data.partner_name, 'CUSTOMER')
      const ret = await tx.returnOrder.create({
        data: {
          return_number,
          return_type: 'CLINIC',
          contact_id,
          partner_name: data.partner_name.trim(),
          reference_doc: data.reference_doc?.trim() || null,
          item_id: data.item_id,
          location_id: data.location_id,
          batch_number: data.batch_number.trim().toUpperCase(),
          expired_date: expDate,
          qty,
          reason: data.reason.trim(),
          status: 'COMPLETED',
          processed_by: data.processed_by.trim() || guard.actor.full_name,
        },
      })

      await tx.stockMovement.create({
        data: {
          item_id: data.item_id,
          bin_code: targetLoc.bin_code,
          batch_number: data.batch_number.trim().toUpperCase(),
          expired_date: expDate,
          movement_type: 'RETURN_IN',
          reference_no: return_number,
          qty_change: qty,
          balance_after: newPhysical,
          ...movementActorFields(guard.actor),
        },
      })

      return ret
    })

    safeRevalidatePath('/returns/clinic')
    safeRevalidatePath('/stock')
    safeRevalidatePath('/reports')
    safeRevalidatePath('/')
    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_CLINIC_RETURN',
      entity_type: 'ReturnOrder',
      entity_id: result.id,
      summary: `Retur klinik ${result.return_number} dari ${data.partner_name.trim()} (${data.batch_number.trim()} qty ${qty})`,
      after_data: result,
    })
    return { success: true, data: result }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

// --- MODULE 8: PERMINTAAN BARANG (ITEM REQUESTS) ---

export async function createItemRequest(data: {
  requester_name: string
  destination: string
  priority?: string
  source_zone_code?: string | null
  requested_delivery_date?: string
  notes?: string
  license_override?: { enabled?: boolean; reason?: string }
  items: { item_id: number; qty_requested: number }[]
}) {
  try {
    const guard = await requireModuleAction('ITEM_REQUESTS', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const sourceZoneCode = (data.source_zone_code || '').trim().toUpperCase() || null
    if (sourceZoneCode) {
      const resolved = await resolveDedicatedLocationFilter(sourceZoneCode)
      if (!resolved.ok) return { success: false, error: resolved.error }
    }

    const contact_id = await resolveContactId(prisma, data.requester_name, 'CUSTOMER')
    const config = await getWarehouseConfig()
    const licCheck = await assertPartnerLicensesValid(
      prisma,
      contact_id,
      `Customer "${data.requester_name.trim()}"`,
      config,
      { actor: guard.actor, override: data.license_override, contextLabel: 'Buat Permintaan Barang' }
    )
    if (!licCheck.valid) {
      return { success: false, error: licCheck.error, blockedContactId: licCheck.blockedContactId }
    }

    const reqDeliveryDate =
      data.requested_delivery_date && data.requested_delivery_date.trim()
        ? parseImportDate(data.requested_delivery_date.trim())
        : null
    if (data.requested_delivery_date && data.requested_delivery_date.trim() && !reqDeliveryDate) {
      return { success: false, error: 'Format Tanggal Kirim Diminta tidak valid' }
    }

    const request_number = await nextREQNumber()
    const req = await prisma.itemRequest.create({
      data: {
        request_number,
        contact_id,
        requester_name: data.requester_name.trim(),
        destination: data.destination.trim(),
        priority: data.priority || 'NORMAL',
        source_zone_code: sourceZoneCode,
        requested_delivery_date: reqDeliveryDate,
        status: 'OPEN',
        notes: data.notes?.trim() || null,
        items: {
          create: data.items.map((i) => ({
            item_id: Number(i.item_id),
            qty_requested: Number(i.qty_requested),
          })),
        },
      },
      include: { items: true },
    })
    safeRevalidatePath('/item-requests')
    safeRevalidatePath('/')
    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_ITEM_REQUEST',
      entity_type: 'ItemRequest',
      entity_id: req.id,
      summary: `Membuat permintaan barang ${req.request_number} (${req.requester_name})`,
      after_data: req,
    })
    return { success: true, data: req }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function updateItemRequest(data: {
  id: number
  requester_name: string
  destination: string
  priority?: string
  source_zone_code?: string | null
  requested_delivery_date?: string
  notes?: string
  license_override?: { enabled?: boolean; reason?: string }
  items: { item_id: number; qty_requested: number }[]
}) {
  try {
    const guard = await requireModuleAction('ITEM_REQUESTS', 'EDIT')
    if (!guard.ok) return { success: false, error: guard.error }

    const sourceZoneCode =
      data.source_zone_code !== undefined
        ? (data.source_zone_code || '').trim().toUpperCase() || null
        : undefined
    if (sourceZoneCode) {
      const resolved = await resolveDedicatedLocationFilter(sourceZoneCode)
      if (!resolved.ok) return { success: false, error: resolved.error }
    }

    const existing = await prisma.itemRequest.findUnique({
      where: { id: data.id },
      include: { items: true },
    })
    if (!existing) return { success: false, error: 'Permintaan Barang tidak ditemukan' }
    if (existing.status !== 'OPEN') {
      return {
        success: false,
        error: `Permintaan ${existing.request_number} berstatus ${existing.status} dan tidak dapat diedit lagi`,
      }
    }

    const cleanRequester = data.requester_name.trim()
    const cleanDest = data.destination.trim()
    const validItems = data.items
      .map((i) => ({ item_id: Number(i.item_id), qty_requested: Number(i.qty_requested) }))
      .filter((i) => i.item_id > 0 && i.qty_requested > 0)

    if (!cleanRequester || !cleanDest || validItems.length === 0) {
      return {
        success: false,
        error: 'Pemohon, tujuan, dan minimal 1 item dengan qty > 0 wajib diisi',
      }
    }

    const contact_id = await resolveContactId(prisma, cleanRequester, 'CUSTOMER')
    const config = await getWarehouseConfig()
    const licCheck = await assertPartnerLicensesValid(
      prisma,
      contact_id,
      `Customer "${cleanRequester}"`,
      config
    )
    if (!licCheck.valid) {
      return { success: false, error: licCheck.error }
    }

    const reqDeliveryDate =
      data.requested_delivery_date !== undefined
        ? data.requested_delivery_date.trim()
          ? parseImportDate(data.requested_delivery_date.trim())
          : null
        : existing.requested_delivery_date
    if (data.requested_delivery_date && data.requested_delivery_date.trim() && !reqDeliveryDate) {
      return { success: false, error: 'Format Tanggal Kirim Diminta tidak valid' }
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.itemRequestLine.deleteMany({ where: { request_id: existing.id } })
      return tx.itemRequest.update({
        where: { id: existing.id },
        data: {
          contact_id,
          requester_name: cleanRequester,
          destination: cleanDest,
          priority: data.priority || 'NORMAL',
          ...(sourceZoneCode !== undefined ? { source_zone_code: sourceZoneCode } : {}),
          requested_delivery_date: reqDeliveryDate,
          notes: data.notes?.trim() || null,
          items: {
            create: validItems.map((i) => ({
              item_id: i.item_id,
              qty_requested: i.qty_requested,
            })),
          },
        },
        include: { items: true },
      })
    })

    safeRevalidatePath('/item-requests')
    safeRevalidatePath('/')
    await recordAuditLog({
      actor: guard.actor,
      action: 'UPDATE_ITEM_REQUEST',
      entity_type: 'ItemRequest',
      entity_id: updated.id,
      summary: `Mengubah permintaan barang ${updated.request_number} (${updated.requester_name})`,
      before_data: existing,
      after_data: updated,
    })
    return { success: true, data: updated }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function processItemRequestToOutbound(
  request_id: number,
  options?: {
    shortageMode?: 'REJECT' | 'BACKORDER'
    license_override?: { enabled?: boolean; reason?: string }
  }
) {
  try {
    const guard = await requireModuleAction('ITEM_REQUESTS', 'PROCESS')
    if (!guard.ok) return { success: false, error: guard.error }

    const req = await prisma.itemRequest.findUnique({
      where: { id: request_id },
      include: { items: true },
    })
    if (!req) throw new Error('Permintaan Barang tidak ditemukan')
    if (req.status === 'PROCESSED') {
      throw new Error('Permintaan Barang ini sudah diproses')
    }

    const config = await getWarehouseConfig()
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const minOutboundED =
      config.min_ed_months_outbound > 0 ? addMonths(today, config.min_ed_months_outbound) : today

    const sourceZoneCode = (req.source_zone_code || '').trim().toUpperCase() || null
    let locationFilter:
      | { is_salable: true }
      | { bin_code: string; is_dedicated_outbound: true }
      | { zone_code: string; is_dedicated_outbound: true } = { is_salable: true }
    if (sourceZoneCode) {
      const resolved = await resolveDedicatedLocationFilter(sourceZoneCode)
      if (!resolved.ok) throw new Error(resolved.error)
      locationFilter = resolved.filter
    }

    const itemIds = req.items.map((i) => i.item_id)
    const salableBatches = await prisma.inventoryBatch.findMany({
      where: {
        item_id: { in: itemIds },
        qty_available: { gt: 0 },
        location: locationFilter,
        expired_date: { gt: minOutboundED },
      },
      select: { item_id: true, qty_available: true },
    })

    const availByItem = new Map<number, number>()
    for (const b of salableBatches) {
      availByItem.set(b.item_id, (availByItem.get(b.item_id) || 0) + b.qty_available)
    }

    const allocatableItems: OutboundItemRequest[] = []
    const fulfilledByLineId = new Map<number, number>()
    const backorderLines: { item_id: number; qty_requested: number }[] = []
    let hasShortage = false
    for (const line of req.items) {
      const avail = availByItem.get(line.item_id) || 0
      const allocQty = Math.min(line.qty_requested, avail)
      fulfilledByLineId.set(line.id, allocQty)
      if (allocQty < line.qty_requested) {
        hasShortage = true
        backorderLines.push({
          item_id: line.item_id,
          qty_requested: line.qty_requested - allocQty,
        })
      }
      if (allocQty > 0) {
        allocatableItems.push({ item_id: line.item_id, qty_requested: allocQty })
        availByItem.set(line.item_id, avail - allocQty)
      }
    }

    let doNumber: string | null = null
    let outboundData: Awaited<ReturnType<typeof createOutboundOrderFEFO>>['data'] | undefined =
      undefined

    if (allocatableItems.length > 0) {
      const outboundRes = await createOutboundOrderFEFO({
        contact_id: req.contact_id ?? undefined,
        customer_name: req.requester_name,
        destination: req.destination,
        source_zone_code: sourceZoneCode,
        license_override: options?.license_override,
        items: allocatableItems,
      })

      if (!outboundRes.success || !outboundRes.data) {
        return {
          success: false,
          error: outboundRes.error || 'Gagal mengalokasikan stok FEFO',
          blockedContactId: (outboundRes as { blockedContactId?: number }).blockedContactId,
        }
      }
      const doList =
        outboundRes.do_numbers && outboundRes.do_numbers.length > 0
          ? outboundRes.do_numbers
          : [outboundRes.data.do_number]
      doNumber = doList.join(', ')
      outboundData = outboundRes.data
    }

    for (const [lineId, qtyFulfilled] of fulfilledByLineId.entries()) {
      await prisma.itemRequestLine.update({
        where: { id: lineId },
        data: { qty_fulfilled: qtyFulfilled },
      })
    }

    await prisma.itemRequest.update({
      where: { id: req.id },
      data: {
        status: 'PROCESSED',
        do_number: doNumber,
      },
    })

    let backorderRequestNumber: string | null = null
    if (options?.shortageMode === 'BACKORDER' && backorderLines.length > 0) {
      const boNumber = await nextREQNumber()
      const boNote = `[BACKORDER dari ${req.request_number}]`
      const boCreated = await prisma.itemRequest.create({
        data: {
          request_number: boNumber,
          contact_id: req.contact_id,
          requester_name: req.requester_name,
          destination: req.destination,
          priority: req.priority,
          source_zone_code: sourceZoneCode,
          requested_delivery_date: req.requested_delivery_date,
          parent_request_id: req.id,
          status: 'OPEN',
          notes: req.notes ? `${boNote} ${req.notes}` : boNote,
          items: {
            create: backorderLines.map((b) => ({
              item_id: b.item_id,
              qty_requested: b.qty_requested,
            })),
          },
        },
      })
      backorderRequestNumber = boCreated.request_number
    }

    safeRevalidatePath('/item-requests')
    safeRevalidatePath('/planning')
    safeRevalidatePath('/outbound')
    safeRevalidatePath('/shipment')
    safeRevalidatePath('/')
    await recordAuditLog({
      actor: guard.actor,
      action: 'PROCESS_ITEM_REQUEST',
      entity_type: 'ItemRequest',
      entity_id: req.id,
      summary: doNumber
        ? `Memproses permintaan ${req.request_number} menjadi DO ${doNumber}${
            backorderRequestNumber
              ? ` (Backorder: ${backorderRequestNumber})`
              : hasShortage
                ? ' (parsial + surat penolakan)'
                : ''
          }`
        : `Memproses permintaan ${req.request_number}: seluruh item stok kosong${
            backorderRequestNumber ? ` (Backorder: ${backorderRequestNumber})` : ' (surat penolakan)'
          }`,
      before_data: { status: req.status, do_number: req.do_number },
      after_data: {
        status: 'PROCESSED',
        do_number: doNumber,
        hasShortage,
        backorderRequestNumber,
      },
    })
    return { success: true, data: outboundData, hasShortage, backorderRequestNumber }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function rejectItemRequest(request_id: number, reason: string) {
  try {
    const guard = await requireModuleAction('ITEM_REQUESTS', 'PROCESS')
    if (!guard.ok) return { success: false, error: guard.error }

    const cleanReason = (reason || '').trim()
    if (cleanReason.length < 3) {
      return { success: false, error: 'Alasan penolakan permintaan wajib diisi (minimal 3 karakter).' }
    }

    const req = await prisma.itemRequest.findUnique({
      where: { id: Number(request_id) },
    })
    if (!req) return { success: false, error: 'Permintaan Barang tidak ditemukan' }
    if (req.status !== 'OPEN') {
      return { success: false, error: `Permintaan ${req.request_number} sudah berstatus ${req.status}` }
    }

    const rejectTag = `[DITOLAK: ${cleanReason}]`
    const nextNotes = req.notes ? `${req.notes} | ${rejectTag}` : rejectTag

    const updated = await prisma.itemRequest.update({
      where: { id: req.id },
      data: {
        status: 'REJECTED',
        notes: nextNotes,
      },
    })

    for (const p of ['/item-requests', '/reports', '/']) {
      safeRevalidatePath(p)
    }
    await recordAuditLog({
      actor: guard.actor,
      action: 'REJECT_ITEM_REQUEST',
      entity_type: 'ItemRequest',
      entity_id: req.id,
      summary: `Menolak permintaan barang ${req.request_number} (${req.requester_name}): ${cleanReason}`,
      before_data: { status: req.status, notes: req.notes },
      after_data: { status: updated.status, notes: updated.notes },
    })
    return { success: true, data: updated }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export interface ItemRequestImportRow {
  requester_name?: string
  klinik?: string
  faskes?: string
  destination?: string
  tujuan?: string
  priority?: string
  notes?: string
  item_code?: string
  qty_requested?: number | string
  qty?: number | string
}

async function runItemRequestValidation(rows: Record<string, unknown>[]) {
  const [allItems, activeRequests] = await Promise.all([
    prisma.masterItem.findMany({ select: { id: true, item_code: true } }),
    prisma.itemRequest.findMany({
      where: { status: 'OPEN' },
      select: {
        id: true,
        request_number: true,
        requester_name: true,
        destination: true,
        priority: true,
        notes: true,
        items: { include: { item: { select: { id: true, item_code: true } } } },
      },
    }),
  ])

  const itemByCode = new Map(allItems.map((i) => [i.item_code.trim().toUpperCase(), i]))
  const openReqMap = new Map<
    string,
    {
      req: (typeof activeRequests)[number]
      line: (typeof activeRequests)[number]['items'][number]
    }
  >()
  for (const req of activeRequests) {
    const reqKey = req.requester_name.trim().toLowerCase()
    for (const line of req.items) {
      openReqMap.set(`${reqKey}||${line.item.item_code.trim().toUpperCase()}`, { req, line })
    }
  }

  const seenKeys = new Map<string, number>()
  const details: RowValidationDetail[] = []

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const requester = toStr(r.requester_name ?? r.klinik ?? r.faskes)
    const dest = toStr(r.destination ?? r.tujuan) || '-'
    const code = toStr(r.item_code).toUpperCase()
    const qty = Number(r.qty_requested ?? r.qty ?? 0)
    const rawPriority = toStr(r.priority)
    const incomingPriority = rawPriority.toUpperCase() === 'URGENT' ? 'URGENT' : 'NORMAL'
    const incomingNotes = toStr(r.notes)
    const issues: string[] = []

    if (!requester) issues.push('requester_name / klinik kosong')
    if (!code) issues.push('item_code kosong')
    else if (!itemByCode.has(code)) issues.push(`Kode item "${code}" tidak ditemukan di Master Item`)
    if (isNaN(qty) || qty <= 0 || !Number.isInteger(qty)) {
      issues.push('qty_requested harus bilangan bulat > 0')
    }

    if (issues.length > 0) {
      details.push(makeValidationDetail(i, 'INVALID', issues.join('; ')))
      continue
    }

    const seenKey = `${requester.toLowerCase()}||${dest.toLowerCase()}||${code}`
    if (seenKeys.has(seenKey)) {
      details.push(
        makeValidationDetail(
          i,
          'DUPLICATE_IN_FILE',
          `Duplikat item "${code}" untuk "${requester}" di file (baris #${seenKeys.get(seenKey)}) — dikarantina`
        )
      )
      continue
    }

    const openKey = `${requester.toLowerCase()}||${code}`
    const existingMatch = openReqMap.get(openKey)
    if (existingMatch) {
      const { req, line } = existingMatch
      const diffs: QuarantineFieldDiff[] = []
      collectFieldDiff(diffs, 'qty_requested', `Qty ${code}`, String(line.qty_requested), String(qty))
      if (dest !== '-') collectFieldDiff(diffs, 'destination', 'Tujuan', req.destination, dest)
      if (rawPriority) collectFieldDiff(diffs, 'priority', 'Prioritas', req.priority, incomingPriority)
      if (incomingNotes) collectFieldDiff(diffs, 'notes', 'Catatan', req.notes || '', incomingNotes)
      details.push(
        makeValidationDetail(
          i,
          'ALREADY_EXISTS',
          appendDiffSummary(
            `Permintaan aktif untuk "${requester}" & item "${code}" sudah ada (${req.request_number}) — dikarantina`,
            diffs
          ),
          { existingId: req.id, canUpdate: true, changes: diffs }
        )
      )
      continue
    }

    seenKeys.set(seenKey, i + 1)
    details.push(makeValidationDetail(i, null, null))
  }

  return {
    ...summarizeValidation(rows, details, (r, idx) => {
      const reqName = toStr(r.requester_name ?? r.klinik ?? r.faskes)
      const code = toStr(r.item_code)
      return reqName && code ? `${reqName} / ${code}` : reqName || code || `Baris ${idx + 1}`
    }),
    itemByCode,
  }
}

export async function validateItemRequestImportRows(
  rows: Record<string, unknown>[]
): Promise<ImportValidationSummary> {
  const guard = await requireModuleAction('ITEM_REQUESTS', 'CREATE')
  if (!guard.ok) throw new Error(guard.error)
  const { summary } = await runItemRequestValidation(rows)
  return summary
}

export async function bulkImportItemRequests(
  rows: ItemRequestImportRow[]
): Promise<BulkImportResult> {
  try {
    const guard = await requireModuleAction('ITEM_REQUESTS', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    if (!rows || rows.length === 0) {
      throw new Error('Tidak ada baris Permintaan Barang untuk diimpor.')
    }

    const rawRows = rows as unknown as Record<string, unknown>[]
    const validation = await runItemRequestValidation(rawRows)

    // Group valid rows by requester_name + destination
    const groups = new Map<
      string,
      {
        requester_name: string
        destination: string
        priority: string
        notes: string | null
        items: { item_id: number; qty_requested: number }[]
      }
    >()

    for (const i of validation.validIndices) {
      const row = rows[i]
      const requester = toStr(row.requester_name || row.klinik || row.faskes)
      const dest = toStr(row.destination || row.tujuan) || '-'
      const code = toStr(row.item_code).toUpperCase()
      const qty = Number(row.qty_requested ?? row.qty ?? 0)
      const item = validation.itemByCode.get(code)
      if (!item) continue

      const key = `${requester.toLowerCase()}||${dest.toLowerCase()}`
      const priority =
        toStr(row.priority || 'NORMAL').toUpperCase() === 'URGENT' ? 'URGENT' : 'NORMAL'
      const notes = toStr(row.notes) || null

      const cur = groups.get(key)
      if (cur) {
        const existingLine = cur.items.find((x) => x.item_id === item.id)
        if (existingLine) {
          existingLine.qty_requested += qty
        } else {
          cur.items.push({ item_id: item.id, qty_requested: qty })
        }
        if (priority === 'URGENT') cur.priority = 'URGENT'
      } else {
        groups.set(key, {
          requester_name: requester,
          destination: dest,
          priority,
          notes,
          items: [{ item_id: item.id, qty_requested: qty }],
        })
      }
    }

    let createdCount = 0
    if (groups.size > 0) {
      const config = await getWarehouseConfig()
      // Pre-generate safe, unique request numbers BEFORE opening the DB transaction
      const requestNumbers: string[] = []
      for (let i = 0; i < groups.size; i++) {
        requestNumbers.push(await nextREQNumber())
      }

      await prisma.$transaction(async (tx) => {
        let idx = 0
        for (const grp of groups.values()) {
          const request_number = requestNumbers[idx]
          idx++
          const contact_id = await resolveContactId(tx, grp.requester_name, 'CUSTOMER')
          const licCheck = await assertPartnerLicensesValid(
            tx,
            contact_id,
            `Customer "${grp.requester_name}"`,
            config
          )
          if (!licCheck.valid) {
            throw new Error(licCheck.error)
          }
          await tx.itemRequest.create({
            data: {
              request_number,
              contact_id,
              requester_name: grp.requester_name,
              destination: grp.destination,
              priority: grp.priority,
              status: 'OPEN',
              notes: grp.notes,
              items: {
                create: grp.items,
              },
            },
          })
          createdCount++
        }
      })

      safeRevalidatePath('/item-requests')
      safeRevalidatePath('/')
      await recordAuditLog({
        actor: guard.actor,
        action: 'BULK_IMPORT_REQUESTS',
        entity_type: 'ItemRequest',
        summary: `Import massal ${createdCount} permintaan barang (${validation.quarantined.length} karantina)`,
        after_data: { createdCount, quarantinedCount: validation.quarantined.length },
      })
    }

    return {
      success: true,
      count: createdCount,
      processedRows: validation.validIndices.length,
      quarantinedCount: validation.quarantined.length,
      quarantined: validation.quarantined,
    }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}


// --- CANCEL PENGELUARAN (RELEASE FEFO RESERVATION) ---

export async function cancelOutboundOrder(outbound_id: number, reason?: string) {
  try {
    const guard = await requireModuleAction('OUTBOUND', 'CANCEL')
    if (!guard.ok) return { success: false, error: guard.error }

    const preOutbound = await prisma.outboundOrder.findUnique({
      where: { id: outbound_id },
      select: { do_number: true, status: true },
    })
    if (!preOutbound) {
      return { success: false, error: 'Pengeluaran (DO) tidak ditemukan' }
    }
    if (preOutbound.status !== 'ALLOCATED') {
      return {
        success: false,
        error: `DO ${preOutbound.do_number} berstatus ${preOutbound.status} — hanya DO berstatus ALLOCATED yang dapat dibatalkan`,
      }
    }

    const candidateReqsBefore = await prisma.itemRequest.findMany({
      where: { do_number: { contains: preOutbound.do_number } },
      select: { id: true, request_number: true, do_number: true },
    })
    const exactSingleLinked = candidateReqsBefore.some((r) => {
      const tokens = (r.do_number || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      return tokens.length === 1 && tokens[0] === preOutbound.do_number
    })
    const fallbackRequestNumber = exactSingleLinked ? null : await nextREQNumber()

    const result = await prisma.$transaction(async (tx) => {
      const outbound = await tx.outboundOrder.findUnique({
        where: { id: outbound_id },
        include: { allocations: { include: { inventoryBatch: { include: { location: true } } } } },
      })
      if (!outbound) throw new Error('Pengeluaran (DO) tidak ditemukan')

      const claimedCancel = await tx.outboundOrder.updateMany({
        where: { id: outbound.id, status: 'ALLOCATED' },
        data: { status: 'CANCELLED' },
      })
      if (claimedCancel.count === 0) {
        throw new Error(
          `DO ${outbound.do_number} berstatus ${outbound.status} — hanya DO berstatus ALLOCATED yang dapat dibatalkan`
        )
      }

      // Release every reservation back to available stock
      for (const alloc of outbound.allocations) {
        const batch = alloc.inventoryBatch
        const newReserved = Math.max(0, batch.qty_reserved - alloc.qty_allocated)
        const newAvailable = batch.qty_physical - newReserved

        await tx.inventoryBatch.update({
          where: { id: batch.id },
          data: { qty_reserved: newReserved, qty_available: newAvailable },
        })

        await tx.stockMovement.create({
          data: {
            item_id: alloc.item_id,
            bin_code: alloc.bin_code,
            batch_number: alloc.batch_number,
            expired_date: alloc.expired_date,
            movement_type: 'RESERVE_RELEASE',
            reference_no: outbound.do_number,
            qty_change: alloc.qty_allocated,
            balance_after: batch.qty_physical,
            ...movementActorFields(guard.actor),
          },
        })
      }

      const cancelled = await tx.outboundOrder.findUniqueOrThrow({ where: { id: outbound.id } })

      // Support both single-DO and comma-separated multi-DO ItemRequest links
      const candidateReqs = await tx.itemRequest.findMany({
        where: { do_number: { contains: outbound.do_number } },
        select: { id: true, request_number: true, do_number: true },
      })
      const matchedReqs = candidateReqs.filter((r) =>
        (r.do_number || '')
          .split(',')
          .map((s) => s.trim())
          .includes(outbound.do_number)
      )

      let returnedRequestNumber: string | null = null
      let createdNewRequest = false
      let handledBySingleReopen = false

      for (const req of matchedReqs) {
        const tokens = (req.do_number || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
        const remaining = tokens.filter((t) => t !== outbound.do_number)
        if (remaining.length === 0) {
          await tx.itemRequest.update({
            where: { id: req.id },
            data: {
              status: 'OPEN',
              do_number: null,
              notes: reason ? `Dibatalkan (${outbound.do_number}): ${reason}` : undefined,
            },
          })
          returnedRequestNumber = req.request_number
          handledBySingleReopen = true
        } else {
          // Sibling DOs still active: strip only the cancelled DO from parent CSV; fallback below re-queues cancelled items
          await tx.itemRequest.update({
            where: { id: req.id },
            data: { do_number: remaining.join(', ') },
          })
        }
      }

      if (!handledBySingleReopen && fallbackRequestNumber && outbound.allocations.length > 0) {
        const qtyByItem = new Map<number, number>()
        for (const alloc of outbound.allocations) {
          qtyByItem.set(alloc.item_id, (qtyByItem.get(alloc.item_id) ?? 0) + alloc.qty_allocated)
        }
        const createdReq = await tx.itemRequest.create({
          data: {
            request_number: fallbackRequestNumber,
            contact_id: outbound.contact_id,
            requester_name: outbound.customer_name,
            destination: outbound.destination,
            priority: 'NORMAL',
            status: 'OPEN',
            do_number: null,
            notes: reason
              ? `Dikembalikan dari pembatalan ${outbound.do_number}: ${reason}`
              : `Dikembalikan otomatis dari pembatalan ${outbound.do_number}`,
            items: {
              create: Array.from(qtyByItem.entries()).map(([item_id, qty_requested]) => ({
                item_id,
                qty_requested,
              })),
            },
          },
        })
        returnedRequestNumber = createdReq.request_number
        createdNewRequest = true
      }

      return { cancelled, returnedRequestNumber, createdNewRequest }
    })

    safeRevalidatePath('/outbound')
    safeRevalidatePath('/item-requests')
    safeRevalidatePath('/shipment')
    safeRevalidatePath('/stock')
    safeRevalidatePath('/reports')
    safeRevalidatePath('/')
    await recordAuditLog({
      actor: guard.actor,
      action: 'CANCEL_OUTBOUND_DO',
      entity_type: 'OutboundOrder',
      entity_id: outbound_id,
      summary: `Membatalkan DO ${result.cancelled.do_number}${result.returnedRequestNumber ? ` -> dikembalikan ke ${result.returnedRequestNumber}` : ''} (${reason || 'Tanpa catatan'})`,
      before_data: { status: 'ALLOCATED', do_number: result.cancelled.do_number },
      after_data: {
        status: result.cancelled.status,
        reason: reason || null,
        returned_request_number: result.returnedRequestNumber,
        created_new_request: result.createdNewRequest,
      },
    })
    return {
      success: true,
      data: result.cancelled,
      request_number: result.returnedRequestNumber,
    }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

// --- IMPORT VALIDATION (ROW-BY-ROW) ---

// Excel stores dates as serial numbers; also accept YYYY-MM-DD / DD/MM/YYYY text
function parseImportDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') {
    if (value < 20000 || value > 80000) return null
    return new Date(Math.round((value - 25569) * 86400 * 1000))
  }
  const s = String(value).trim()
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (m) {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
    return isNaN(d.getTime()) ? null : d
  }
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/)
  if (m) {
    const d = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])))
    return isNaN(d.getTime()) ? null : d
  }
  return null
}

export interface ContactImportRow {
  contact_code?: string
  kode?: string
  AccountNumber?: string
  name?: string
  nama?: string
  ContactName?: string
  type?: string
  tipe?: string
  ContactGroup?: string
  email?: string
  EmailAddress?: string
  phone?: string
  telepon?: string
  PhoneNumber?: string
  address?: string
  alamat?: string
  POAddressLine1?: string
  pic_name?: string
  pic?: string
  FirstName?: string
  is_active?: boolean | string | number
  Status?: string
  [key: string]: unknown
}

function nextAutoContactCode(type: ContactType, usedCodes: Set<string>): string {
  const prefix = type === 'SUPPLIER' ? 'SUP' : type === 'EXPEDITION' ? 'EXP' : 'CUS'
  let n = 1
  while (usedCodes.has(`${prefix}-${String(n).padStart(4, '0')}`)) {
    n++
  }
  const code = `${prefix}-${String(n).padStart(4, '0')}`
  usedCodes.add(code)
  return code
}

function hasContactStatusField(row: Record<string, unknown>): boolean {
  for (const k of Object.keys(row || {})) {
    const nk = k
      .replace(/^\uFEFF/, '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
    if (nk === 'is_active' || nk === 'status' || nk === 'status_operasional') {
      return hasProvidedValue(row[k])
    }
  }
  return false
}

async function runContactsValidation(
  rows: Record<string, unknown>[],
  defaultType?: ContactType
) {
  const existingContacts = await prisma.contact.findMany({
    select: {
      id: true,
      contact_code: true,
      name: true,
      type: true,
      email: true,
      phone: true,
      address: true,
      pic_name: true,
      is_active: true,
    },
  })
  const dbByCode = new Map(
    existingContacts.map((c) => [c.contact_code.trim().toUpperCase(), c])
  )
  const dbByTypeName = new Map(
    existingContacts.map((c) => [`${c.type.trim().toUpperCase()}||${c.name.trim().toLowerCase()}`, c])
  )
  const seenCodes = new Map<string, number>()
  const seenTypeNames = new Map<string, number>()
  const details: RowValidationDetail[] = []

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const parsed = parseContactImportRow(r, defaultType)
    const { code, name, rawType, type } = parsed
    const issues: string[] = []
    if (!name) issues.push('name / nama organisasi kosong')
    if (!rawType && !type) {
      issues.push('type kosong (gunakan SUPPLIER / CUSTOMER / EXPEDITION)')
    } else if (rawType && !type) {
      issues.push(`type "${rawType}" tidak valid (gunakan SUPPLIER / CUSTOMER / EXPEDITION)`)
    }

    if (issues.length > 0 || !type) {
      details.push(makeValidationDetail(i, 'INVALID', issues.join('; ')))
      continue
    }

    const typeNameKey = `${type}||${name.toLowerCase()}`
    if (code && seenCodes.has(code)) {
      details.push(
        makeValidationDetail(
          i,
          'DUPLICATE_IN_FILE',
          `contact_code "${code}" duplikat di file (baris #${seenCodes.get(code)}) — dikarantina`
        )
      )
    } else if (seenTypeNames.has(typeNameKey)) {
      details.push(
        makeValidationDetail(
          i,
          'DUPLICATE_IN_FILE',
          `Kontak "${name}" (${type}) duplikat di file (baris #${seenTypeNames.get(typeNameKey)}) — dikarantina`
        )
      )
    } else if ((code && dbByCode.has(code)) || dbByTypeName.has(typeNameKey)) {
      const existing = (code ? dbByCode.get(code) : undefined) || dbByTypeName.get(typeNameKey)!
      const diffs: QuarantineFieldDiff[] = []
      collectFieldDiff(diffs, 'name', 'Nama', existing.name, parsed.name)
      collectFieldDiff(diffs, 'type', 'Tipe', existing.type, type)
      collectFieldDiff(diffs, 'pic_name', 'PIC', existing.pic_name || '', parsed.pic_name)
      collectFieldDiff(diffs, 'phone', 'Telepon', existing.phone || '', parsed.phone)
      collectFieldDiff(diffs, 'email', 'Email', existing.email || '', parsed.email)
      collectFieldDiff(diffs, 'address', 'Alamat', existing.address || '', parsed.address)
      if (hasContactStatusField(r)) {
        collectFieldDiff(
          diffs,
          'is_active',
          'Status',
          existing.is_active ? 'ACTIVE' : 'INACTIVE',
          parsed.is_active ? 'ACTIVE' : 'INACTIVE'
        )
      }
      const matchedBy = code && dbByCode.has(code) ? `contact_code "${code}"` : `Kontak "${name}" (${type})`
      details.push(
        makeValidationDetail(
          i,
          'ALREADY_EXISTS',
          appendDiffSummary(`${matchedBy} sudah ada di Master Kontak — dikarantina`, diffs),
          { existingId: existing.id, canUpdate: true, changes: diffs }
        )
      )
    } else {
      if (code) seenCodes.set(code, i + 1)
      seenTypeNames.set(typeNameKey, i + 1)
      details.push(makeValidationDetail(i, null, null))
    }
  }

  return summarizeValidation(rows, details, (r, idx) => {
    const { code, name } = parseContactImportRow(r, defaultType)
    return code && name ? `${code} / ${name}` : code || name || `Baris ${idx + 1}`
  })
}

export async function validateContactImportRows(
  rows: Record<string, unknown>[],
  defaultType?: ContactType
): Promise<ImportValidationSummary> {
  const guard = await requireAnyModuleAction([
    { moduleKey: 'CONTACTS', action: 'CREATE' },
    { moduleKey: 'IMPORT', action: 'CREATE' },
  ])
  if (!guard.ok) throw new Error(guard.error)
  const { summary } = await runContactsValidation(rows, defaultType)
  return summary
}

export async function bulkImportContacts(
  rows: ContactImportRow[],
  defaultType?: ContactType
): Promise<BulkImportResult> {
  try {
    const guard = await requireAnyModuleAction([{ moduleKey: 'CONTACTS', action: 'CREATE' }, { moduleKey: 'IMPORT', action: 'CREATE' }])
    if (!guard.ok) return { success: false, error: guard.error }

    if (!rows || rows.length === 0) {
      throw new Error('Tidak ada baris Kontak untuk diimpor')
    }
    const rawRows = rows as unknown as Record<string, unknown>[]
    const { validIndices, quarantined } = await runContactsValidation(rawRows, defaultType)

    let imported = 0
    if (validIndices.length > 0) {
      await prisma.$transaction(async (tx) => {
        const existingCodes = await tx.contact.findMany({ select: { contact_code: true } })
        const usedCodes = new Set(existingCodes.map((c) => c.contact_code.trim().toUpperCase()))

        for (const i of validIndices) {
          const parsed = parseContactImportRow(rawRows[i], defaultType)
          if (!parsed.type) continue
          const finalCode = parsed.code || nextAutoContactCode(parsed.type, usedCodes)
          usedCodes.add(finalCode)
          await tx.contact.create({
            data: {
              contact_code: finalCode,
              name: parsed.name,
              type: parsed.type,
              email: parsed.email || null,
              phone: parsed.phone || null,
              address: parsed.address || null,
              pic_name: parsed.pic_name || null,
              is_active: parsed.is_active,
            },
          })
          imported++
        }
      })

      safeRevalidatePath('/contacts')
      safeRevalidatePath('/import')
      safeRevalidatePath('/purchase-orders')
      safeRevalidatePath('/outbound')
      safeRevalidatePath('/shipment')
      safeRevalidatePath('/item-requests')
      safeRevalidatePath('/returns/vendor')
      safeRevalidatePath('/returns/clinic')
      safeRevalidatePath('/')
      await recordAuditLog({
        actor: guard.actor,
        action: 'BULK_IMPORT_CONTACTS',
        entity_type: 'Contact',
        summary: `Import massal ${imported} kontak (${quarantined.length} karantina)`,
        after_data: { imported, quarantinedCount: quarantined.length },
      })
    }

    return {
      success: true,
      count: imported,
      processedRows: imported,
      quarantinedCount: quarantined.length,
      quarantined,
    }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function applyQuarantinedUpdates(
  entity: QuarantineEntityType,
  rows: QuarantinedRow[],
  options?: { defaultContactType?: ContactType }
): Promise<QuarantineUpdateResult> {
  try {
    const guard =
      entity === 'contacts'
        ? await requireAnyModuleAction([
            { moduleKey: 'CONTACTS', action: 'CREATE' },
            { moduleKey: 'IMPORT', action: 'CREATE' },
          ])
        : entity === 'purchase_orders'
          ? await requireModuleAction('PURCHASE_ORDERS', 'CREATE')
          : entity === 'item_requests'
            ? await requireModuleAction('ITEM_REQUESTS', 'CREATE')
            : await requireModuleAction('IMPORT', 'CREATE')
    if (!guard.ok) {
      return { success: false, updatedCount: 0, failed: [], error: guard.error }
    }

    if (!rows || rows.length === 0) {
      return { success: true, updatedCount: 0, failed: [] }
    }

    let updatedCount = 0
    const failed: { rowNumber: number; identifier: string; error: string }[] = []

    for (const q of rows) {
      const r = q.raw || {}
      try {
        if (entity === 'contacts') {
          const parsed = parseContactImportRow(r, options?.defaultContactType)
          const existing =
            (q.existingId
              ? await prisma.contact.findUnique({ where: { id: q.existingId } })
              : null) ??
            (parsed.code
              ? await prisma.contact.findUnique({ where: { contact_code: parsed.code } })
              : null) ??
            (parsed.type && parsed.name
              ? (await prisma.contact.findMany({ where: { type: parsed.type } })).find(
                  (c) => c.name.trim().toLowerCase() === parsed.name.toLowerCase()
                ) || null
              : null)
          if (!existing) throw new Error('Kontak lama tidak ditemukan')

          const upd = await updateContact(existing.id, {
            contact_code: parsed.code || existing.contact_code,
            name: parsed.name || existing.name,
            type: parsed.type || (existing.type as ContactType),
            email: parsed.email || existing.email || undefined,
            phone: parsed.phone || existing.phone || undefined,
            address: parsed.address || existing.address || undefined,
            pic_name: parsed.pic_name || existing.pic_name || undefined,
            is_active: hasContactStatusField(r) ? parsed.is_active : existing.is_active,
          })
          if (!upd.success) throw new Error(upd.error || 'Gagal memperbarui kontak')
          updatedCount++
        } else if (entity === 'items') {
          const code = toStr(r.item_code || r['*ItemCode'] || r.ItemCode)
          const existing =
            (q.existingId
              ? await prisma.masterItem.findUnique({ where: { id: q.existingId } })
              : null) ??
            (code
              ? (await prisma.masterItem.findMany()).find(
                  (i) => i.item_code.trim().toUpperCase() === code.toUpperCase()
                ) || null
              : null)
          if (!existing) throw new Error('Master Item lama tidak ditemukan')

          const zone = toStr(r.default_zone_code).toUpperCase()
          if (zone && !/^[A-Z0-9]{1,10}$/.test(zone)) {
            throw new Error(`default_zone_code "${zone}" harus huruf/angka 1-10 karakter`)
          }
          const rawCat = toStr(r.category ?? r.kategori)
          const parsedCat = rawCat ? normalizeItemCategory(rawCat) : null
          if (rawCat && !parsedCat) {
            throw new Error(`category "${rawCat}" harus OBAT/ALKES/KOSMETIKA/LAINNYA`)
          }
          const nextCategory = parsedCat || existing.category
          const rawDC = toStr(r.drug_class ?? r.golongan_obat ?? r.golongan)
          const parsedDC = rawDC ? normalizeDrugClass(rawDC) : null
          if (rawDC && !parsedDC) {
            throw new Error(`drug_class "${rawDC}" tidak valid`)
          }
          const nextDrugClass =
            nextCategory === 'OBAT'
              ? parsedDC || existing.drug_class
              : 'REGULER'
          const rawRetWin = r.return_window_days ?? r.batas_retur
          const nextRetWin = hasProvidedValue(rawRetWin)
            ? Number(rawRetWin)
            : existing.return_window_days
          const rawPrice = r.harga ?? r.price ?? r.sale_price ?? r.SalesUnitPrice
          const nextSalePrice = hasProvidedValue(rawPrice) ? Number(rawPrice) : existing.sale_price
          const rawCost = r.cost_price ?? r.PurchasesUnitPrice
          const nextCostPrice = hasProvidedValue(rawCost)
            ? Number(rawCost)
            : hasProvidedValue(rawPrice)
              ? Number(rawPrice)
              : existing.cost_price
          const rawActive = r.is_active ?? r.status
          const parsedActive = hasProvidedValue(rawActive) ? parseOptionalBoolean(rawActive) : null
          await prisma.masterItem.update({
            where: { id: existing.id },
            data: {
              item_name: toStr(r.item_name || r.ItemName) || existing.item_name,
              category: nextCategory,
              drug_class: nextDrugClass,
              uom: toStr(r.uom) || existing.uom,
              default_zone_code: zone || existing.default_zone_code,
              min_stock: hasProvidedValue(r.min_stock) ? Number(r.min_stock) : existing.min_stock,
              return_window_days: nextRetWin,
              cost_price: nextCostPrice,
              sale_price: nextSalePrice,
              ...(parsedActive !== null ? { is_active: parsedActive } : {}),
            },
          })
          updatedCount++
        } else if (entity === 'locations') {
          const bin = toStr(r.bin_code).toUpperCase()
          const existing =
            (q.existingId
              ? await prisma.storageLocation.findUnique({ where: { id: q.existingId } })
              : null) ??
            (bin
              ? await prisma.storageLocation.findUnique({ where: { bin_code: bin } })
              : null)
          if (!existing) throw new Error('Lokasi rak lama tidak ditemukan')

          const zone = toStr(r.zone_code).toUpperCase() || existing.zone_code
          if (!/^[A-Z0-9]{1,10}$/.test(zone)) {
            throw new Error(`zone_code "${zone}" harus huruf/angka 1-10 karakter`)
          }
          const rawSalable = r.is_salable ?? r.salable
          const parsedSalable = hasProvidedValue(rawSalable) ? parseOptionalBoolean(rawSalable) : null
          await prisma.storageLocation.update({
            where: { id: existing.id },
            data: {
              zone_code: zone,
              zone_name: toStr(r.zone_name) || existing.zone_name,
              is_salable: parsedSalable !== null ? parsedSalable : existing.is_salable,
              description: hasProvidedValue(r.description)
                ? toStr(r.description) || null
                : existing.description,
            },
          })
          updatedCount++
        } else if (entity === 'stock') {
          if (!q.existingId) throw new Error('Batch stok lama tidak teridentifikasi')
          const expDate = parseImportDate(r.expired_date)
          const qty = Number(r.qty_physical)
          if (!expDate) throw new Error('expired_date tidak valid')
          if (isNaN(qty) || qty <= 0 || !Number.isInteger(qty)) {
            throw new Error('qty_physical harus bilangan bulat > 0')
          }

          await prisma.$transaction(async (tx) => {
            const batch = await tx.inventoryBatch.findUnique({
              where: { id: q.existingId },
              include: { location: true },
            })
            if (!batch) throw new Error('Batch stok tidak ditemukan')
            if (qty < batch.qty_reserved) {
              throw new Error(
                `Qty baru (${qty}) lebih kecil dari qty reserved (${batch.qty_reserved})`
              )
            }
            const delta = qty - batch.qty_physical
            await tx.inventoryBatch.update({
              where: { id: batch.id },
              data: {
                expired_date: expDate,
                qty_physical: qty,
                qty_available: qty - batch.qty_reserved,
              },
            })
            if (delta !== 0) {
              await tx.stockMovement.create({
                data: {
                  item_id: batch.item_id,
                  bin_code: batch.location.bin_code,
                  batch_number: batch.batch_number,
                  expired_date: expDate,
                  movement_type: 'STOCK_ADJUSTMENT',
                  reference_no: 'QUARANTINE-UPDATE',
                  qty_change: delta,
                  balance_after: qty,
                  ...movementActorFields(guard.actor),
                },
              })
            }
          })
          updatedCount++
        } else if (entity === 'purchase_orders') {
          const { poNo, vendor, notes, code, qty, hasPrice, unitPrice } = normalizePOImportRow(r)
          const existing =
            (q.existingId
              ? await prisma.purchaseOrder.findUnique({
                  where: { id: q.existingId },
                  include: { items: true },
                })
              : null) ??
            (poNo
              ? await prisma.purchaseOrder.findUnique({
                  where: { po_number: poNo },
                  include: { items: true },
                })
              : null)
          if (!existing) throw new Error('PO lama tidak ditemukan')
          if (existing.status !== 'OPEN') {
            throw new Error(`PO ${existing.po_number} berstatus ${existing.status}, tidak dapat di-update`)
          }

          const allItems = await prisma.masterItem.findMany({ select: { id: true, item_code: true, sale_price: true } })
          const item = allItems.find((i) => i.item_code.trim().toUpperCase() === code)
          if (!item) throw new Error(`item_code "${code}" tidak ditemukan`)
          if (isNaN(qty) || qty <= 0 || !Number.isInteger(qty)) {
            throw new Error('qty_ordered harus bilangan bulat > 0')
          }
          if (hasPrice && (!Number.isFinite(unitPrice) || unitPrice <= 0)) {
            throw new Error('unit_price harus angka > 0')
          }
          const effectivePrice = hasPrice && Number.isFinite(unitPrice) && unitPrice > 0 ? unitPrice : item.sale_price

          const canApproveQuarantinePO = hasModuleAction(guard.actor, 'PURCHASE_ORDERS', 'APPROVE')
          const nextQuarantineApproval =
            existing.approval_status === 'REJECTED' ||
            (existing.approval_status === 'APPROVED' && !canApproveQuarantinePO)
              ? 'PENDING_APPROVAL'
              : existing.approval_status || 'PENDING_APPROVAL'

          await prisma.$transaction(async (tx) => {
            const nextVendor = vendor || existing.vendor_name
            const contact_id = await resolveContactId(tx, nextVendor, 'SUPPLIER')
            await tx.purchaseOrder.update({
              where: { id: existing.id },
              data: {
                vendor_name: nextVendor,
                contact_id: contact_id ?? existing.contact_id,
                approval_status: nextQuarantineApproval,
                approved_by: nextQuarantineApproval === 'APPROVED' ? existing.approved_by : null,
                approved_at: nextQuarantineApproval === 'APPROVED' ? existing.approved_at : null,
                ...(notes ? { notes } : {}),
              },
            })
            const existingLine = existing.items.find((pi) => pi.item_id === item.id)
            if (existingLine) {
              await tx.purchaseOrderItem.update({
                where: { id: existingLine.id },
                data: { qty_ordered: qty, unit_price: effectivePrice },
              })
            } else {
              await tx.purchaseOrderItem.create({
                data: {
                  po_id: existing.id,
                  item_id: item.id,
                  qty_ordered: qty,
                  qty_received: 0,
                  unit_price: effectivePrice,
                },
              })
            }
            if (nextQuarantineApproval === 'APPROVED' && effectivePrice > 0) {
              await tx.masterItem.update({
                where: { id: item.id },
                data: { sale_price: effectivePrice },
              })
            }
          })
          updatedCount++
        } else if (entity === 'item_requests') {
          if (!q.existingId) throw new Error('Permintaan Barang lama tidak teridentifikasi')
          const requester = toStr(r.requester_name ?? r.klinik ?? r.faskes)
          const dest = toStr(r.destination ?? r.tujuan)
          const code = toStr(r.item_code).toUpperCase()
          const qty = Number(r.qty_requested ?? r.qty ?? 0)
          const rawPriority = toStr(r.priority).toUpperCase()
          const incomingNotes = toStr(r.notes)

          const allItems = await prisma.masterItem.findMany({ select: { id: true, item_code: true } })
          const item = allItems.find((i) => i.item_code.trim().toUpperCase() === code)
          if (!item) throw new Error(`item_code "${code}" tidak ditemukan`)
          if (isNaN(qty) || qty <= 0 || !Number.isInteger(qty)) {
            throw new Error('qty_requested harus bilangan bulat > 0')
          }

          await prisma.$transaction(async (tx) => {
            const req = await tx.itemRequest.findUnique({
              where: { id: q.existingId },
              include: { items: true },
            })
            if (!req) throw new Error('Permintaan Barang tidak ditemukan')
            if (req.status !== 'OPEN') {
              throw new Error(`Permintaan ${req.request_number} berstatus ${req.status}`)
            }
            const nextRequester = requester || req.requester_name
            const contact_id = await resolveContactId(tx, nextRequester, 'CUSTOMER')
            await tx.itemRequest.update({
              where: { id: req.id },
              data: {
                requester_name: nextRequester,
                contact_id: contact_id ?? req.contact_id,
                ...(dest ? { destination: dest } : {}),
                ...(rawPriority ? { priority: rawPriority === 'URGENT' ? 'URGENT' : 'NORMAL' } : {}),
                ...(incomingNotes ? { notes: incomingNotes } : {}),
              },
            })
            const existingLine = req.items.find((l) => l.item_id === item.id)
            if (existingLine) {
              await tx.itemRequestLine.update({
                where: { id: existingLine.id },
                data: { qty_requested: qty },
              })
            } else {
              await tx.itemRequestLine.create({
                data: { request_id: req.id, item_id: item.id, qty_requested: qty },
              })
            }
          })
          updatedCount++
        }
      } catch (err: unknown) {
        failed.push({
          rowNumber: q.rowNumber,
          identifier: q.identifier,
          error: (err as Error).message,
        })
      }
    }

    if (updatedCount > 0) {
      for (const p of [
        '/import',
        '/contacts',
        '/master',
        '/stock',
        '/purchase-orders',
        '/goods-receipt',
        '/item-requests',
        '/outbound',
        '/shipment',
        '/reports',
        '/',
      ]) {
        safeRevalidatePath(p)
      }
      await recordAuditLog({
        actor: guard.actor,
        action: 'APPLY_QUARANTINE_UPDATES',
        entity_type: entity,
        summary: `Memperbarui ${updatedCount} baris karantina (${entity})`,
        after_data: { entity, updatedCount, failedCount: failed.length },
      })
    }

    return {
      success: failed.length === 0,
      updatedCount,
      failed,
      ...(failed.length > 0 && updatedCount === 0 ? { error: failed[0].error } : {}),
    }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export type ImportType = 'locations' | 'items' | 'stock' | 'contacts'

export async function validateImportRows(
  type: ImportType,
  rows: Record<string, unknown>[]
): Promise<ImportValidationSummary> {
  const guard = await requireModuleAction('IMPORT', 'CREATE')
  if (!guard.ok) throw new Error(guard.error)
  if (type === 'locations') {
    const { summary } = await runLocationsValidation(rows)
    return summary
  }
  if (type === 'items') {
    const { summary } = await runItemsValidation(rows)
    return summary
  }
  if (type === 'contacts') {
    const { summary } = await runContactsValidation(rows)
    return summary
  }
  const { summary } = await runStockValidation(rows)
  return summary
}

// --- STOK OPNAME 2 TAHAP & DAILY CYCLE COUNT ---

export interface CycleCountSlotStatus {
  slot: '09:00' | '18:00'
  status: 'COMPLETED' | 'IN_PROGRESS' | 'DUE_NOW' | 'OVERDUE' | 'UPCOMING'
  opname_id: number | null
  opname_number: string | null
  session_status: string | null
}

export interface OpnameScheduleStatusDTO {
  today_date: string
  opname_interval_days: number
  last_periodic_opname_at: string | null
  last_periodic_opname_number: string | null
  active_periodic_opname_id: number | null
  active_periodic_opname_number: string | null
  days_until_due: number | null
  is_periodic_overdue: boolean
  is_periodic_due_soon: boolean
  never_posted_periodic: boolean
  cycle_count_enabled: boolean
  cycle_count_schedule: CycleCountSchedule
  cycle_count_blind: boolean
  today_slots: CycleCountSlotStatus[]
}

async function selectAutoCycleCountItemIds(
  slot: '09:00' | '18:00',
  refNow: Date = new Date()
): Promise<{
  itemIds: number[]
  summaryText: string
}> {
  const y = refNow.getFullYear()
  const m = refNow.getMonth()
  const d = refNow.getDate()

  const activeBatches = await prisma.inventoryBatch.findMany({
    where: {
      qty_physical: { gt: 0 },
      item: { is_active: true },
      location: { is_salable: true },
    },
    include: {
      item: {
        select: { id: true, cost_price: true, sale_price: true },
      },
    },
  })

  if (activeBatches.length === 0) {
    return { itemIds: [], summaryText: 'Tidak ada batch stok aktif' }
  }

  const itemTotals = new Map<number, { qty: number; unitPrice: number; totalValue: number }>()
  for (const b of activeBatches) {
    const unitPrice = b.item.cost_price > 0 ? b.item.cost_price : b.item.sale_price
    const prev = itemTotals.get(b.item_id) || { qty: 0, unitPrice, totalValue: 0 }
    const nextQty = prev.qty + b.qty_physical
    itemTotals.set(b.item_id, {
      qty: nextQty,
      unitPrice,
      totalValue: nextQty * unitPrice,
    })
  }
  const activeItemIds = Array.from(itemTotals.keys())

  const thirtyDaysAgo = new Date(y, m, d - 30, 0, 0, 0, 0)
  const thirtyDaysEnd = new Date(y, m, d, 23, 59, 59, 999)

  if (slot === '09:00') {
    // Morning 09:00 -> Top 15 items with most outbound yesterday
    const yesterdayStart = new Date(y, m, d - 1, 0, 0, 0, 0)
    const yesterdayEnd = new Date(y, m, d - 1, 23, 59, 59, 999)

    const [yesterdayMovs, recentMovs] = await Promise.all([
      prisma.stockMovement.findMany({
        where: {
          movement_type: 'OUTBOUND_SHIPPED',
          item_id: { in: activeItemIds },
          createdAt: { gte: yesterdayStart, lte: yesterdayEnd },
        },
        select: { item_id: true, qty_change: true },
      }),
      prisma.stockMovement.findMany({
        where: {
          movement_type: 'OUTBOUND_SHIPPED',
          item_id: { in: activeItemIds },
          createdAt: { gte: thirtyDaysAgo, lte: thirtyDaysEnd },
        },
        select: { item_id: true, qty_change: true },
      }),
    ])

    const yesterdayOutMap = new Map<number, number>()
    for (const mv of yesterdayMovs) {
      yesterdayOutMap.set(mv.item_id, (yesterdayOutMap.get(mv.item_id) || 0) + Math.abs(mv.qty_change))
    }

    const recentOutMap = new Map<number, number>()
    for (const mv of recentMovs) {
      recentOutMap.set(mv.item_id, (recentOutMap.get(mv.item_id) || 0) + Math.abs(mv.qty_change))
    }

    const yesterdaySorted = Array.from(yesterdayOutMap.entries())
      .filter(([, qty]) => qty > 0)
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .map(([id]) => id)

    const picked = yesterdaySorted.slice(0, 15)
    const fromYesterdayCount = picked.length

    if (picked.length < 15) {
      const pickedSet = new Set(picked)
      const fallback = activeItemIds
        .filter((id) => !pickedSet.has(id))
        .sort((a, b) => {
          const outDiff = (recentOutMap.get(b) || 0) - (recentOutMap.get(a) || 0)
          if (outDiff !== 0) return outDiff
          return (itemTotals.get(b)?.qty || 0) - (itemTotals.get(a)?.qty || 0)
        })
      for (const id of fallback) {
        if (picked.length >= 15) break
        picked.push(id)
      }
    }

    const fallbackCount = picked.length - fromYesterdayCount
    return {
      itemIds: picked,
      summaryText: `Auto Pagi 09:00 (${picked.length} item: ${fromYesterdayCount} keluar terbanyak kemarin${
        fallbackCount > 0 ? `, ${fallbackCount} cadangan fast-moving/aktif` : ''
      })`,
    }
  }

  // Afternoon 18:00 -> Top 10 slow-moving items with highest total inventory value
  const recentMovs = await prisma.stockMovement.findMany({
    where: {
      movement_type: 'OUTBOUND_SHIPPED',
      item_id: { in: activeItemIds },
      createdAt: { gte: thirtyDaysAgo, lte: thirtyDaysEnd },
    },
    select: { item_id: true, qty_change: true },
  })

  const out30dMap = new Map<number, number>()
  for (const mv of recentMovs) {
    out30dMap.set(mv.item_id, (out30dMap.get(mv.item_id) || 0) + Math.abs(mv.qty_change))
  }

  const zeroMove = activeItemIds.filter((id) => (out30dMap.get(id) || 0) === 0)
  let slowPool: number[]
  if (zeroMove.length >= 10) {
    slowPool = zeroMove
  } else {
    const poolSize = Math.min(activeItemIds.length, Math.max(10, Math.ceil(activeItemIds.length / 2)))
    slowPool = [...activeItemIds]
      .sort((a, b) => {
        const outDiff = (out30dMap.get(a) || 0) - (out30dMap.get(b) || 0)
        if (outDiff !== 0) return outDiff
        return (itemTotals.get(b)?.totalValue || 0) - (itemTotals.get(a)?.totalValue || 0)
      })
      .slice(0, poolSize)
  }

  const pickedAfternoon = slowPool
    .sort((a, b) => {
      const valDiff = (itemTotals.get(b)?.totalValue || 0) - (itemTotals.get(a)?.totalValue || 0)
      if (valDiff !== 0) return valDiff
      return (out30dMap.get(a) || 0) - (out30dMap.get(b) || 0)
    })
    .slice(0, 10)

  return {
    itemIds: pickedAfternoon,
    summaryText: `Auto Sore 18:00 (${pickedAfternoon.length} item slow-moving nilai stok total tertinggi)`,
  }
}

async function runAutoDailyCycleCounts(refNow: Date = new Date()): Promise<number> {
  const config = await readWarehouseConfigInternal()
  if (!config.cycle_count_enabled) return 0

  const y = refNow.getFullYear()
  const m = refNow.getMonth()
  const d = refNow.getDate()
  const todayStart = new Date(y, m, d, 0, 0, 0, 0)
  const todayEnd = new Date(y, m, d, 23, 59, 59, 999)
  const nowMinutes = refNow.getHours() * 60 + refNow.getMinutes()
  const configuredSlots = getCycleCountSlotsForSchedule(config.cycle_count_schedule)

  let createdCount = 0
  for (const slot of configuredSlots) {
    const slotHour = slot === '09:00' ? 9 : 18
    if (nowMinutes < slotHour * 60) continue

    // Check ANY session for today + slot (including CANCELLED) so a user-cancelled slot is not auto-recreated
    const existing = await prisma.stockOpname.findFirst({
      where: {
        count_mode: 'CYCLE_COUNT',
        schedule_slot: slot,
        scheduled_date: { gte: todayStart, lte: todayEnd },
      },
      select: { id: true },
    })
    if (existing) continue

    const { itemIds, summaryText } = await selectAutoCycleCountItemIds(slot, refNow)
    if (itemIds.length === 0) continue

    const batches = await prisma.inventoryBatch.findMany({
      where: {
        qty_physical: { gt: 0 },
        item_id: { in: itemIds },
        location: { is_salable: true },
      },
      include: { location: true },
      orderBy: [{ location: { bin_code: 'asc' } }, { item: { item_name: 'asc' } }, { expired_date: 'asc' }],
    })
    if (batches.length === 0) continue

    const opnameNumber = await nextCCNumber()
    const created = await prisma.stockOpname.create({
      data: {
        opname_number: opnameNumber,
        count_mode: 'CYCLE_COUNT',
        schedule_slot: slot,
        scheduled_date: refNow,
        scope_type: 'ITEMS',
        scope_zone_code: null,
        is_blind_count: config.cycle_count_blind,
        status: 'COUNTING',
        notes: summaryText,
        created_by: 'Sistem Otomatis',
        items: {
          create: batches.map((b) => ({
            inventory_batch_id: b.id,
            item_id: b.item_id,
            location_id: b.location_id,
            bin_code: b.location.bin_code,
            batch_number: b.batch_number,
            expired_date: b.expired_date,
            qty_system: b.qty_physical,
            qty_reserved: b.qty_reserved,
            qty_counted: null,
            variance: 0,
          })),
        },
      },
    })

    await recordAuditLog({
      actor: null,
      action: 'AUTO_CREATE_CYCLE_COUNT',
      entity_type: 'StockOpname',
      entity_id: created.id,
      summary: `Sistem otomatis membuat Daily Cycle Count ${created.opname_number} (${slot}) — ${summaryText}`,
      after_data: {
        opname_number: created.opname_number,
        schedule_slot: slot,
        item_count: itemIds.length,
        batch_count: batches.length,
      },
    })
    createdCount++
  }

  return createdCount
}

export async function ensureAutoDailyCycleCounts(cronSecret?: string): Promise<number> {
  const configured = (process.env.WMS_CRON_SECRET || '').trim()
  let authorizedBySecret = false
  if (configured && typeof cronSecret === 'string' && cronSecret.length === configured.length) {
    try {
      authorizedBySecret = crypto.timingSafeEqual(Buffer.from(cronSecret), Buffer.from(configured))
    } catch {
      authorizedBySecret = false
    }
  }
  if (!authorizedBySecret) {
    const guard = await requireModuleAction('STOCK_OPNAME', 'CONFIG')
    if (!guard.ok) throw new Error(guard.error)
  }
  return runAutoDailyCycleCounts(new Date())
}

export async function getOpnameScheduleStatus(): Promise<OpnameScheduleStatusDTO> {
  const actor = await getActionActor()
  if (!actor) throw new Error('Sesi login tidak valid')
  const now = new Date()
  await runAutoDailyCycleCounts(now)
  const config = await readWarehouseConfigInternal()
  const y = now.getFullYear()
  const m = now.getMonth()
  const d = now.getDate()
  const todayStart = new Date(y, m, d, 0, 0, 0, 0)
  const todayEnd = new Date(y, m, d, 23, 59, 59, 999)
  const todayDateStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  const nowMinutes = now.getHours() * 60 + now.getMinutes()

  const [todayCycles, lastPeriodic, activePeriodic] = await Promise.all([
    prisma.stockOpname.findMany({
      where: {
        count_mode: 'CYCLE_COUNT',
        scheduled_date: { gte: todayStart, lte: todayEnd },
        status: { not: 'CANCELLED' },
      },
      orderBy: { id: 'desc' },
    }),
    prisma.stockOpname.findFirst({
      where: { count_mode: 'PERIODIC', status: 'POSTED' },
      orderBy: { posted_at: 'desc' },
    }),
    prisma.stockOpname.findFirst({
      where: { count_mode: 'PERIODIC', status: { in: ['COUNTING', 'COUNTED'] } },
      orderBy: { id: 'desc' },
    }),
  ])

  const configuredSlots = getCycleCountSlotsForSchedule(config.cycle_count_schedule)
  const today_slots: CycleCountSlotStatus[] = config.cycle_count_enabled
    ? configuredSlots.map((slot) => {
        const match = todayCycles.find((c) => c.schedule_slot === slot)
        const slotHour = slot === '09:00' ? 9 : 18
        const slotMinutes = slotHour * 60
        let status: CycleCountSlotStatus['status'] = 'UPCOMING'
        if (match?.status === 'POSTED') {
          status = 'COMPLETED'
        } else if (match) {
          status = 'IN_PROGRESS'
        } else if (nowMinutes >= slotMinutes + 60) {
          status = 'OVERDUE'
        } else if (nowMinutes >= slotMinutes) {
          status = 'DUE_NOW'
        }
        return {
          slot,
          status,
          opname_id: match?.id ?? null,
          opname_number: match?.opname_number ?? null,
          session_status: match?.status ?? null,
        }
      })
    : []

  const intervalDays = Math.max(1, config.opname_interval_days || 14)
  let days_until_due: number | null = null
  let is_periodic_overdue = false
  let is_periodic_due_soon = false
  const never_posted_periodic = !lastPeriodic?.posted_at

  if (lastPeriodic?.posted_at) {
    const due = new Date(lastPeriodic.posted_at)
    due.setHours(0, 0, 0, 0)
    due.setDate(due.getDate() + intervalDays)
    days_until_due = Math.ceil((due.getTime() - todayStart.getTime()) / (24 * 60 * 60 * 1000))
    is_periodic_overdue = days_until_due < 0
    is_periodic_due_soon = days_until_due >= 0 && days_until_due <= 3
  } else {
    is_periodic_due_soon = true
  }

  return {
    today_date: todayDateStr,
    opname_interval_days: intervalDays,
    last_periodic_opname_at: lastPeriodic?.posted_at ? lastPeriodic.posted_at.toISOString() : null,
    last_periodic_opname_number: lastPeriodic?.opname_number ?? null,
    active_periodic_opname_id: activePeriodic?.id ?? null,
    active_periodic_opname_number: activePeriodic?.opname_number ?? null,
    days_until_due,
    is_periodic_overdue,
    is_periodic_due_soon,
    never_posted_periodic,
    cycle_count_enabled: config.cycle_count_enabled,
    cycle_count_schedule: config.cycle_count_schedule,
    cycle_count_blind: config.cycle_count_blind,
    today_slots,
  }
}

export async function updateOpnameScheduleConfig(input: {
  opname_interval_days: number
  cycle_count_enabled: boolean
  cycle_count_schedule: CycleCountSchedule
  cycle_count_blind: boolean
}) {
  try {
    const guard = await requireModuleAction('STOCK_OPNAME', 'CONFIG')
    if (!guard.ok) return { success: false, error: guard.error }

    const current = await getWarehouseConfig()
    const interval = Number(input.opname_interval_days)
    if (isNaN(interval) || !Number.isInteger(interval) || interval < 1 || interval > 365) {
      return { success: false, error: 'Interval stok opname berkala harus bilangan bulat 1 - 365 hari' }
    }
    const scheduleVal = CYCLE_COUNT_SCHEDULE_OPTIONS.some((o) => o.value === input.cycle_count_schedule)
      ? input.cycle_count_schedule
      : 'TWICE_09_18'

    await prisma.warehouseConfig.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        opname_interval_days: interval,
        cycle_count_enabled: Boolean(input.cycle_count_enabled),
        cycle_count_schedule: scheduleVal,
        cycle_count_blind: Boolean(input.cycle_count_blind),
      },
      update: {
        opname_interval_days: interval,
        cycle_count_enabled: Boolean(input.cycle_count_enabled),
        cycle_count_schedule: scheduleVal,
        cycle_count_blind: Boolean(input.cycle_count_blind),
      },
    })

    for (const p of ['/stock-opname', '/settings', '/']) {
      safeRevalidatePath(p)
    }

    await recordAuditLog({
      actor: guard.actor,
      action: 'UPDATE_OPNAME_SCHEDULE',
      entity_type: 'WarehouseConfig',
      entity_id: 1,
      summary: `Mengubah jadwal Stok Opname (${interval} hari) & Daily Cycle Count (${input.cycle_count_enabled ? scheduleVal : 'OFF'})`,
      before_data: {
        opname_interval_days: current.opname_interval_days,
        cycle_count_enabled: current.cycle_count_enabled,
        cycle_count_schedule: current.cycle_count_schedule,
        cycle_count_blind: current.cycle_count_blind,
      },
      after_data: {
        opname_interval_days: interval,
        cycle_count_enabled: Boolean(input.cycle_count_enabled),
        cycle_count_schedule: scheduleVal,
        cycle_count_blind: Boolean(input.cycle_count_blind),
      },
    })

    return { success: true }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function getStockOpnameList() {
  const guard = await requireModuleAction('STOCK_OPNAME', 'VIEW')
  if (!guard.ok) throw new Error(guard.error)
  return prisma.stockOpname.findMany({
    include: {
      _count: { select: { items: true } },
      items: {
        select: {
          id: true,
          item_id: true,
          qty_counted: true,
          variance: true,
        },
      },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
}

export async function getStockOpnameDetail(id: number) {
  const guard = await requireModuleAction('STOCK_OPNAME', 'VIEW')
  if (!guard.ok) throw new Error(guard.error)
  const detail = await prisma.stockOpname.findUnique({
    where: { id },
    include: {
      items: {
        include: {
          item: true,
          location: true,
        },
        orderBy: [{ bin_code: 'asc' }, { item: { item_name: 'asc' } }, { expired_date: 'asc' }],
      },
    },
  })
  if (!detail) return null
  // CDOB Blind Count protection: mask system quantities on the server during COUNTING for non-approvers
  const shouldMaskBlind =
    detail.is_blind_count &&
    detail.status === 'COUNTING' &&
    !hasModuleAction(guard.actor, 'STOCK_OPNAME', 'APPROVE')
  if (!shouldMaskBlind) return detail
  return {
    ...detail,
    items: detail.items.map((line) => ({
      ...line,
      qty_system: 0,
      qty_reserved: 0,
      variance: 0,
    })),
  }
}

export async function createStockOpname(input: {
  count_mode: 'PERIODIC' | 'CYCLE_COUNT'
  schedule_slot?: '09:00' | '18:00' | null
  scope_type?: 'ALL' | 'ZONE' | 'ITEMS' | 'AUTO'
  scope_zone_code?: string | null
  item_ids?: number[]
  is_blind_count?: boolean
  notes?: string
}) {
  try {
    const guard = await requireModuleAction('STOCK_OPNAME', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const countMode = input.count_mode === 'CYCLE_COUNT' ? 'CYCLE_COUNT' : 'PERIODIC'
    const scheduleSlot =
      countMode === 'CYCLE_COUNT' && (input.schedule_slot === '09:00' || input.schedule_slot === '18:00')
        ? input.schedule_slot
        : null
    let scopeType: 'ALL' | 'ZONE' | 'ITEMS' =
      input.scope_type === 'ZONE' || input.scope_type === 'ITEMS' ? input.scope_type : 'ALL'
    const scopeZone = scopeType === 'ZONE' ? (input.scope_zone_code || '').trim() || null : null
    let selectedItemIds =
      scopeType === 'ITEMS' && Array.isArray(input.item_ids)
        ? Array.from(new Set(input.item_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0)))
        : []
    let autoNote = ''

    const now = new Date()
    if (
      countMode === 'CYCLE_COUNT' &&
      scheduleSlot &&
      (input.scope_type === 'AUTO' || !input.scope_type)
    ) {
      const autoSel = await selectAutoCycleCountItemIds(scheduleSlot, now)
      if (autoSel.itemIds.length === 0) {
        return { success: false, error: 'Tidak ada batch stok aktif untuk seleksi otomatis cycle count' }
      }
      scopeType = 'ITEMS'
      selectedItemIds = autoSel.itemIds
      autoNote = autoSel.summaryText
    }

    if (scopeType === 'ZONE' && !scopeZone) {
      return { success: false, error: 'Pilih zona gudang untuk cakupan opname per zona' }
    }
    if (scopeType === 'ITEMS' && selectedItemIds.length === 0) {
      return { success: false, error: 'Pilih minimal 1 item untuk cakupan opname item terpilih' }
    }

    if (countMode === 'CYCLE_COUNT' && scheduleSlot) {
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
      const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999)
      const existing = await prisma.stockOpname.findFirst({
        where: {
          count_mode: 'CYCLE_COUNT',
          schedule_slot: scheduleSlot,
          scheduled_date: { gte: todayStart, lte: todayEnd },
          status: { not: 'CANCELLED' },
        },
      })
      if (existing) {
        return {
          success: false,
          error: `Daily Cycle Count slot ${scheduleSlot} hari ini sudah dibuat (${existing.opname_number})`,
        }
      }
    }

    const batches = await prisma.inventoryBatch.findMany({
      where: {
        qty_physical: { gt: 0 },
        ...(countMode === 'CYCLE_COUNT' ? { location: { is_salable: true } } : {}),
        ...(scopeZone ? { location: { zone_code: scopeZone } } : {}),
        ...(scopeType === 'ITEMS' ? { item_id: { in: selectedItemIds } } : {}),
      },
      include: {
        location: true,
        item: true,
      },
      orderBy: [{ location: { bin_code: 'asc' } }, { item: { item_name: 'asc' } }, { expired_date: 'asc' }],
    })

    if (batches.length === 0) {
      return {
        success: false,
        error: 'Tidak ada batch stok aktif (qty > 0) yang sesuai dengan cakupan opname yang dipilih',
      }
    }

    // Pre-allocate number outside $transaction to avoid SQLite write-lock deadlock
    const opnameNumber =
      countMode === 'CYCLE_COUNT' ? await nextCCNumber() : await nextOPNNumber()

    const config = await getWarehouseConfig()
    const isBlind =
      typeof input.is_blind_count === 'boolean' ? input.is_blind_count : config.cycle_count_blind

    const created = await prisma.$transaction(async (tx) => {
      return tx.stockOpname.create({
        data: {
          opname_number: opnameNumber,
          count_mode: countMode,
          schedule_slot: scheduleSlot,
          scheduled_date: now,
          scope_type: scopeType,
          scope_zone_code: scopeZone,
          is_blind_count: isBlind,
          status: 'COUNTING',
          notes: autoNote || input.notes?.trim() || null,
          created_by: guard.actor.full_name,
          items: {
            create: batches.map((b) => ({
              inventory_batch_id: b.id,
              item_id: b.item_id,
              location_id: b.location_id,
              bin_code: b.location.bin_code,
              batch_number: b.batch_number,
              expired_date: b.expired_date,
              qty_system: b.qty_physical,
              qty_reserved: b.qty_reserved,
              qty_counted: null,
              variance: 0,
            })),
          },
        },
        include: { items: true },
      })
    })

    for (const p of ['/stock-opname', '/']) {
      safeRevalidatePath(p)
    }

    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_STOCK_OPNAME',
      entity_type: 'StockOpname',
      entity_id: created.id,
      summary: `Membuat ${countMode === 'CYCLE_COUNT' ? `Cycle Count (${scheduleSlot || 'Harian'})` : 'Stok Opname Berkala'} ${created.opname_number} (${created.items.length} batch, Blind=${isBlind ? 'Ya' : 'Tidak'})`,
      after_data: {
        opname_number: created.opname_number,
        count_mode: created.count_mode,
        schedule_slot: created.schedule_slot,
        scope_type: created.scope_type,
        scope_zone_code: created.scope_zone_code,
        is_blind_count: created.is_blind_count,
        batch_count: created.items.length,
      },
    })

    return { success: true, data: created }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function saveOpnameCounts(input: {
  opname_id: number
  submit_for_approval?: boolean
  notes?: string
  lines: {
    id: number
    qty_counted: number | null
    variance_reason?: string | null
    audit_notes?: string | null
  }[]
}) {
  try {
    const guard = await requireModuleAction('STOCK_OPNAME', 'CREATE')
    if (!guard.ok) return { success: false, error: guard.error }

    const session = await prisma.stockOpname.findUnique({
      where: { id: input.opname_id },
      include: { items: true },
    })
    if (!session) return { success: false, error: 'Sesi stok opname tidak ditemukan' }
    if (session.status === 'POSTED' || session.status === 'CANCELLED') {
      return { success: false, error: `Sesi ${session.opname_number} berstatus ${session.status} dan tidak dapat diubah` }
    }

    const validReasonSet = new Set(OPNAME_VARIANCE_REASONS.map((r) => r.value))
    const lineMap = new Map(session.items.map((l) => [l.id, l]))

    const preparedUpdates: {
      id: number
      qty_counted: number | null
      variance: number
      variance_reason: string | null
      audit_notes: string | null
    }[] = []

    for (const row of input.lines) {
      const existingLine = lineMap.get(row.id)
      if (!existingLine) continue

      let qtyCounted: number | null = null
      if (row.qty_counted !== null && row.qty_counted !== undefined) {
        const parsed = Number(row.qty_counted)
        if (isNaN(parsed) || !Number.isInteger(parsed) || parsed < 0) {
          return {
            success: false,
            error: `Qty fisik untuk batch ${existingLine.batch_number} (${existingLine.bin_code}) harus bilangan bulat >= 0`,
          }
        }
        qtyCounted = parsed
      }

      const variance = qtyCounted !== null ? qtyCounted - existingLine.qty_system : 0
      const reason = row.variance_reason?.trim() || null
      const auditNotes = row.audit_notes?.trim() || null
      if (reason && !validReasonSet.has(reason)) {
        return { success: false, error: `Penyebab selisih "${reason}" tidak valid` }
      }

      preparedUpdates.push({
        id: existingLine.id,
        qty_counted: qtyCounted,
        variance,
        variance_reason: reason,
        audit_notes: auditNotes,
      })
    }

    const updateMap = new Map(preparedUpdates.map((u) => [u.id, u]))
    if (input.submit_for_approval) {
      for (const existingLine of session.items) {
        const u = updateMap.get(existingLine.id)
        const qtyCounted = u ? u.qty_counted : existingLine.qty_counted
        const variance = u ? u.variance : existingLine.variance
        const reason = u ? u.variance_reason : existingLine.variance_reason
        const auditNotes = u ? u.audit_notes : existingLine.audit_notes

        if (qtyCounted === null) {
          return {
            success: false,
            error: `Batch ${existingLine.batch_number} (${existingLine.bin_code}) belum diisi hasil hitung fisiknya`,
          }
        }
        if (variance !== 0 && (!reason || !auditNotes)) {
          return {
            success: false,
            error: `Batch ${existingLine.batch_number} (${existingLine.bin_code}) memiliki selisih ${variance > 0 ? '+' : ''}${variance}. Wajib isi Penyebab Selisih dan Catatan Audit!`,
          }
        }
      }
    }

    await prisma.$transaction(async (tx) => {
      for (const u of preparedUpdates) {
        await tx.stockOpnameItem.update({
          where: { id: u.id },
          data: {
            qty_counted: u.qty_counted,
            variance: u.variance,
            variance_reason: u.variance_reason,
            audit_notes: u.audit_notes,
          },
        })
      }

      await tx.stockOpname.update({
        where: { id: session.id },
        data: {
          ...(typeof input.notes === 'string' ? { notes: input.notes.trim() || null } : {}),
          ...(input.submit_for_approval
            ? {
                status: 'COUNTED',
                counted_by: guard.actor.full_name,
                counted_at: new Date(),
              }
            : {}),
        },
      })
    })

    for (const p of ['/stock-opname', '/']) {
      safeRevalidatePath(p)
    }

    if (input.submit_for_approval) {
      const varianceCount = session.items.filter((l) => {
        const u = updateMap.get(l.id)
        return (u ? u.variance : l.variance) !== 0
      }).length
      await recordAuditLog({
        actor: guard.actor,
        action: 'SUBMIT_STOCK_OPNAME_COUNT',
        entity_type: 'StockOpname',
        entity_id: session.id,
        summary: `Menyelesaikan Tahap 1 Hitung Fisik ${session.opname_number} (${session.items.length} batch, ${varianceCount} batch berselisih)`,
        after_data: {
          opname_number: session.opname_number,
          status: 'COUNTED',
          variance_batches: varianceCount,
        },
      })
    }

    return { success: true }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function postStockOpnameAdjustment(opnameId: number, notes?: string) {
  try {
    const guard = await requireModuleAction('STOCK_OPNAME', 'APPROVE')
    if (!guard.ok) return { success: false, error: guard.error }

    const session = await prisma.stockOpname.findUnique({
      where: { id: opnameId },
      include: {
        items: {
          include: {
            item: true,
            location: true,
          },
        },
      },
    })
    if (!session) return { success: false, error: 'Sesi stok opname tidak ditemukan' }
    if (session.status === 'POSTED') {
      return { success: false, error: `Sesi ${session.opname_number} sudah di-posting sebelumnya` }
    }
    if (session.status === 'CANCELLED') {
      return { success: false, error: `Sesi ${session.opname_number} sudah dibatalkan` }
    }

    for (const line of session.items) {
      if (line.qty_counted === null) {
        return {
          success: false,
          error: `Batch ${line.batch_number} (${line.bin_code}) belum memiliki hasil hitung fisik`,
        }
      }
      if (line.variance !== 0 && (!line.variance_reason?.trim() || !line.audit_notes?.trim())) {
        return {
          success: false,
          error: `Batch ${line.batch_number} (${line.bin_code}) berselisih ${line.variance > 0 ? '+' : ''}${line.variance} namun Penyebab Selisih / Catatan Audit belum lengkap`,
        }
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      // Atomic status claim prevents duplicate OPNAME_PLUS / OPNAME_MINUS movements on double-click
      const claimed = await tx.stockOpname.updateMany({
        where: { id: session.id, status: { notIn: ['POSTED', 'CANCELLED'] } },
        data: {
          status: 'POSTED',
          counted_by: session.counted_by || guard.actor.full_name,
          counted_at: session.counted_at || new Date(),
          posted_by: guard.actor.full_name,
          posted_at: new Date(),
          notes: typeof notes === 'string' && notes.trim() ? notes.trim() : session.notes,
        },
      })
      if (claimed.count === 0) {
        throw new Error(`Sesi ${session.opname_number} sudah di-posting atau dibatalkan sebelumnya`)
      }

      let adjustedLines = 0
      const movementSummaries: {
        bin_code: string
        item_code: string
        batch_number: string
        delta: number
        reason: string | null
      }[] = []

      for (const line of session.items) {
        const qtyCounted = line.qty_counted as number
        const batch = await tx.inventoryBatch.findUnique({
          where: { id: line.inventory_batch_id },
          include: { location: true },
        })
        if (!batch) {
          throw new Error(`Batch ${line.batch_number} (${line.bin_code}) sudah tidak ditemukan di stok`)
        }
        if (qtyCounted < batch.qty_reserved) {
          throw new Error(
            `Qty fisik ${line.item.item_name} batch ${line.batch_number} (${qtyCounted}) lebih kecil dari qty reserved DO (${batch.qty_reserved})`
          )
        }

        const delta = qtyCounted - batch.qty_physical
        if (delta !== 0) {
          await tx.inventoryBatch.update({
            where: { id: batch.id },
            data: {
              qty_physical: qtyCounted,
              qty_available: qtyCounted - batch.qty_reserved,
            },
          })

          await tx.stockMovement.create({
            data: {
              item_id: batch.item_id,
              bin_code: batch.location.bin_code,
              batch_number: batch.batch_number,
              expired_date: batch.expired_date,
              movement_type: delta > 0 ? 'OPNAME_PLUS' : 'OPNAME_MINUS',
              reference_no: session.opname_number,
              qty_change: delta,
              balance_after: qtyCounted,
              ...movementActorFields(guard.actor),
            },
          })

          adjustedLines++
          movementSummaries.push({
            bin_code: batch.location.bin_code,
            item_code: line.item.item_code,
            batch_number: batch.batch_number,
            delta,
            reason: line.variance_reason,
          })
        }
      }

      const updated = await tx.stockOpname.findUniqueOrThrow({ where: { id: session.id } })

      return { updated, adjustedLines, movementSummaries }
    })

    for (const p of ['/stock-opname', '/stock', '/reports', '/audit-logs', '/']) {
      safeRevalidatePath(p)
    }

    await recordAuditLog({
      actor: guard.actor,
      action: 'POST_STOCK_OPNAME',
      entity_type: 'StockOpname',
      entity_id: session.id,
      summary: `Posting Tahap 2 Penyesuaian Stok ${session.opname_number} (${result.adjustedLines} batch disesuaikan ke Kartu Stok)`,
      before_data: { status: session.status },
      after_data: {
        opname_number: session.opname_number,
        status: 'POSTED',
        adjusted_batches: result.adjustedLines,
        adjustments: result.movementSummaries,
      },
    })

    return { success: true, adjustedLines: result.adjustedLines }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function cancelStockOpname(opnameId: number, reason: string) {
  try {
    const guard = await requireModuleAction('STOCK_OPNAME', 'APPROVE')
    if (!guard.ok) return { success: false, error: guard.error }

    const session = await prisma.stockOpname.findUnique({ where: { id: opnameId } })
    if (!session) return { success: false, error: 'Sesi stok opname tidak ditemukan' }
    if (session.status === 'POSTED') {
      return { success: false, error: 'Sesi yang sudah di-posting ke Kartu Stok tidak dapat dibatalkan' }
    }
    if (session.status === 'CANCELLED') {
      return { success: false, error: 'Sesi sudah berstatus CANCELLED' }
    }

    const cancelNote = reason.trim()
    if (!cancelNote) {
      return { success: false, error: 'Alasan pembatalan sesi opname wajib diisi' }
    }

    await prisma.stockOpname.update({
      where: { id: session.id },
      data: {
        status: 'CANCELLED',
        notes: session.notes ? `${session.notes} | BATAL: ${cancelNote}` : `BATAL: ${cancelNote}`,
      },
    })

    for (const p of ['/stock-opname', '/']) {
      safeRevalidatePath(p)
    }

    await recordAuditLog({
      actor: guard.actor,
      action: 'CANCEL_STOCK_OPNAME',
      entity_type: 'StockOpname',
      entity_id: session.id,
      summary: `Membatalkan sesi stok opname ${session.opname_number}: ${cancelNote}`,
      before_data: { status: session.status },
      after_data: { status: 'CANCELLED', reason: cancelNote },
    })

    return { success: true }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function getStockFlowSummary(fromDateStr: string, toDateStr: string) {
  try {
    const guard = await requireAnyModuleAction([
      { moduleKey: 'DASHBOARD', action: 'VIEW' },
      { moduleKey: 'REPORTS', action: 'VIEW' },
    ])
    if (!guard.ok) {
      return {
        success: false,
        inboundQty: 0,
        outboundQty: 0,
        requestedQty: 0,
        fulfilledQty: 0,
        rejectedQty: 0,
        fulfillmentPct: 100,
        error: guard.error,
      }
    }
    const start = new Date(`${fromDateStr}T00:00:00`)
    const end = new Date(`${toDateStr}T23:59:59.999`)
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      return {
        success: false,
        inboundQty: 0,
        outboundQty: 0,
        requestedQty: 0,
        fulfilledQty: 0,
        rejectedQty: 0,
        fulfillmentPct: 100,
        error: 'Format tanggal tidak valid',
      }
    }
    if (start > end) {
      return {
        success: false,
        inboundQty: 0,
        outboundQty: 0,
        requestedQty: 0,
        fulfilledQty: 0,
        rejectedQty: 0,
        fulfillmentPct: 100,
        error: 'Tanggal mulai harus <= tanggal akhir',
      }
    }

    const [inboundAgg, outboundAgg, processedReqs] = await Promise.all([
      prisma.stockMovement.aggregate({
        where: {
          movement_type: { in: ['INITIAL_IMPORT', 'INBOUND'] },
          createdAt: { gte: start, lte: end },
        },
        _sum: { qty_change: true },
      }),
      prisma.stockMovement.aggregate({
        where: {
          movement_type: 'OUTBOUND_SHIPPED',
          createdAt: { gte: start, lte: end },
        },
        _sum: { qty_change: true },
      }),
      prisma.itemRequest.findMany({
        where: {
          status: 'PROCESSED',
          request_date: { gte: start, lte: end },
        },
        select: {
          do_number: true,
          items: { select: { qty_requested: true } },
        },
      }),
    ])

    const doNumbers = Array.from(
      new Set(
        processedReqs
          .flatMap((r) => (r.do_number ? r.do_number.split(',').map((s) => s.trim()) : []))
          .filter(Boolean)
      )
    )
    const linkedDOs =
      doNumbers.length > 0
        ? await prisma.outboundOrder.findMany({
            where: { do_number: { in: doNumbers } },
            select: {
              do_number: true,
              allocations: { select: { qty_allocated: true } },
            },
          })
        : []

    const requestedQty = processedReqs.reduce(
      (sum, r) => sum + r.items.reduce((s, it) => s + it.qty_requested, 0),
      0
    )
    const fulfilledQty = linkedDOs.reduce(
      (sum, o) => sum + o.allocations.reduce((s, a) => s + a.qty_allocated, 0),
      0
    )
    const rejectedQty = Math.max(0, requestedQty - fulfilledQty)
    const fulfillmentPct =
      requestedQty > 0 ? Math.round((fulfilledQty / requestedQty) * 1000) / 10 : 100

    return {
      success: true,
      inboundQty: inboundAgg._sum.qty_change ?? 0,
      outboundQty: Math.abs(outboundAgg._sum.qty_change ?? 0),
      requestedQty,
      fulfilledQty,
      rejectedQty,
      fulfillmentPct,
    }
  } catch (error: unknown) {
    return {
      success: false,
      inboundQty: 0,
      outboundQty: 0,
      requestedQty: 0,
      fulfilledQty: 0,
      rejectedQty: 0,
      fulfillmentPct: 100,
      error: (error as Error).message,
    }
  }
}
