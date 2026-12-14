import * as XLSX from 'xlsx'

export type ContactType = 'SUPPLIER' | 'CUSTOMER' | 'EXPEDITION'

export type QuarantineCategory = 'ALREADY_EXISTS' | 'DUPLICATE_IN_FILE' | 'INVALID'

export type QuarantineEntityType =
  | 'locations'
  | 'items'
  | 'stock'
  | 'contacts'
  | 'purchase_orders'
  | 'item_requests'

export interface QuarantineFieldDiff {
  field: string
  label: string
  currentValue: string
  incomingValue: string
}

export interface QuarantinedRow {
  rowNumber: number
  identifier: string
  category: QuarantineCategory
  reason: string
  raw: Record<string, unknown>
  existingId?: number
  canUpdate?: boolean
  changes?: QuarantineFieldDiff[]
}

export interface RowValidationDetail {
  index: number
  status: 'VALID' | 'QUARANTINE'
  category: QuarantineCategory | null
  reason: string | null
  existingId?: number
  canUpdate?: boolean
  changes?: QuarantineFieldDiff[]
}

export interface QuarantineUpdateResult {
  success: boolean
  updatedCount?: number
  failed?: { rowNumber: number; identifier: string; error: string }[]
  error?: string
}

export interface ImportValidationSummary {
  errors: (string | null)[]
  details: RowValidationDetail[]
  validCount: number
  quarantinedCount: number
  duplicateCount: number
  existingCount: number
  invalidCount: number
  errorCount: number
}

export interface BulkImportResult {
  success: boolean
  count?: number
  processedRows?: number
  quarantinedCount?: number
  quarantined?: QuarantinedRow[]
  error?: string
}

export function getQuarantineCategoryLabel(cat: QuarantineCategory | null): string {
  if (cat === 'ALREADY_EXISTS') return 'Sudah Ada di DB'
  if (cat === 'DUPLICATE_IN_FILE') return 'Duplikat di File'
  return 'Tidak Valid'
}

export function buildQuarantinedRowsFromValidation(
  rows: Record<string, unknown>[],
  details: RowValidationDetail[],
  pickIdentifier: (row: Record<string, unknown>, idx: number) => string
): QuarantinedRow[] {
  const out: QuarantinedRow[] = []
  for (let i = 0; i < rows.length; i++) {
    const d = details[i]
    if (!d || d.status !== 'QUARANTINE') continue
    out.push({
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
  return out
}

export function downloadQuarantinedExcel(
  quarantined: QuarantinedRow[],
  filenamePrefix: string
) {
  if (!quarantined || quarantined.length === 0) return
  const exportRows = quarantined.map((q) => ({
    Baris_Excel: q.rowNumber,
    Identitas: q.identifier,
    Kategori_Karantina: getQuarantineCategoryLabel(q.category),
    Alasan_Karantina: q.reason,
    ...q.raw,
  }))
  const ws = XLSX.utils.json_to_sheet(exportRows)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Data_Karantina')
  XLSX.writeFile(wb, `${filenamePrefix}_karantina.xlsx`)
}

export function stripEmptyExcelRows<T extends Record<string, unknown>>(rows: T[]): T[] {
  const nonEmpty = (rows || []).filter((row) =>
    Object.values(row || {}).some(
      (v) => v !== null && v !== undefined && String(v).trim() !== ''
    )
  )
  return JSON.parse(JSON.stringify(nonEmpty)) as T[]
}

export function normalizeContactTypeValue(raw: string): ContactType | null {
  const key = raw.replace(/\s+/g, ' ').trim().toUpperCase()
  if (!key) return null

  if (
    key.includes('SUPPLIER') ||
    key.includes('VENDOR') ||
    key.includes('PBF') ||
    key.includes('DISTRIBUTOR') ||
    key.includes('PEMASOK') ||
    key.includes('PRINCIPAL')
  ) {
    return 'SUPPLIER'
  }

  if (
    key.includes('EXPED') ||
    key.includes('EKSPED') ||
    key.includes('KURIR') ||
    key.includes('COURIER') ||
    key.includes('LOGIST') ||
    key.includes('ARMADA') ||
    key.includes('SHIPPING') ||
    key.includes('DELIVERY') ||
    key.includes('CARGO') ||
    key.includes('KARGO') ||
    key.includes('JASA KIRIM') ||
    key.includes('3PL')
  ) {
    return 'EXPEDITION'
  }

  if (
    key.includes('CUSTOMER') ||
    key.includes('KLINIK') ||
    key.includes('CLINIC') ||
    key.includes('FASKES') ||
    key.includes('APOTEK') ||
    key.includes('APOTIK') ||
    key.includes('RUMAH SAKIT') ||
    key.includes('HOSPITAL') ||
    key.includes('OUTLET') ||
    key.includes('CABANG') ||
    key.includes('BRANCH') ||
    key.includes('PELANGGAN') ||
    /\b(RS|RSU|RSUD|RSUP)\b/.test(key)
  ) {
    return 'CUSTOMER'
  }

  return null
}

export interface ParsedContactRow {
  code: string
  name: string
  rawType: string
  type: ContactType | null
  email: string
  phone: string
  address: string
  pic_name: string
  is_active: boolean
}

export function parseContactImportRow(
  row: Record<string, unknown>,
  defaultType?: ContactType
): ParsedContactRow {
  const norm: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row || {})) {
    const nk = k
      .replace(/^\uFEFF/, '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
    if (!nk) continue
    if (norm[nk] === undefined || String(norm[nk] ?? '').trim() === '') {
      norm[nk] = v
    }
  }

  const pick = (...keys: string[]): string => {
    for (const k of keys) {
      const val = norm[k]
      if (val !== null && val !== undefined) {
        const s = String(val).trim()
        if (s !== '') return s
      }
    }
    return ''
  }

  const code = pick(
    'contact_code',
    'kode_kontak',
    'kode_unik',
    'kode',
    'code',
    'accountnumber',
    'account_number',
    'id_kontak'
  ).toUpperCase()
  const name = pick(
    'name',
    'nama',
    'nama_organisasi',
    'nama_perusahaan',
    'nama_kontak',
    'perusahaan',
    'klinik',
    'clinic',
    'vendor',
    'supplier',
    'ekspedisi',
    'expedisi',
    'kurir',
    'contactname',
    'contact_name',
    'organization'
  )
  const rawType = pick(
    'type',
    'tipe',
    'tipe_kontak',
    'jenis',
    'kategori',
    'contactgroup',
    'contact_group',
    'group',
    'role'
  )
  const type = rawType ? normalizeContactTypeValue(rawType) : defaultType ?? null
  const email = pick('email', 'emailaddress', 'email_address', 'e_mail', 'surel')
  const phone = pick(
    'phone',
    'telepon',
    'telp',
    'no_telp',
    'no_hp',
    'hp',
    'wa',
    'phonenumber',
    'phone_number',
    'kontak'
  )
  const address = pick(
    'address',
    'alamat',
    'alamat_lengkap',
    'kota_tujuan',
    'tujuan',
    'destination',
    'poaddressline1',
    'po_address_line1',
    'street'
  )
  const pic_name = pick(
    'pic_name',
    'nama_pic_apoteker',
    'nama_pic',
    'pic',
    'apoteker',
    'penanggung_jawab',
    'firstname',
    'first_name',
    'contact_person'
  )

  const rawStatus = norm['is_active'] ?? norm['status'] ?? norm['status_operasional']
  const statusStr =
    rawStatus !== null && rawStatus !== undefined ? String(rawStatus).trim().toUpperCase() : ''
  const is_active =
    rawStatus === false ||
    rawStatus === 0 ||
    statusStr === 'FALSE' ||
    statusStr === 'INACTIVE' ||
    statusStr === 'NONAKTIF' ||
    statusStr === 'NON-AKTIF' ||
    statusStr === 'TIDAK AKTIF' ||
    statusStr === '0'
      ? false
      : true

  return { code, name, rawType, type, email, phone, address, pic_name, is_active }
}

export type ItemCategory = 'OBAT' | 'ALKES' | 'KOSMETIKA' | 'LAINNYA'

export const ITEM_CATEGORY_OPTIONS: { value: ItemCategory; label: string }[] = [
  { value: 'OBAT', label: 'Obat' },
  { value: 'ALKES', label: 'Alkes' },
  { value: 'KOSMETIKA', label: 'Kosmetika' },
  { value: 'LAINNYA', label: 'Lainnya' },
]

export function getItemCategoryLabel(category: string | null | undefined): string {
  const key = (category || '').trim().toUpperCase()
  if (key === 'OBAT') return 'Obat'
  if (key === 'ALKES') return 'Alkes'
  if (key === 'KOSMETIKA') return 'Kosmetika'
  return 'Lainnya'
}

export function normalizeItemCategory(raw: string | null | undefined): ItemCategory | null {
  const key = (raw || '').replace(/\s+/g, ' ').trim().toUpperCase()
  if (!key) return null
  if (key === 'OBAT' || key.includes('OBAT') || key.includes('FARMASI') || key.includes('DRUG') || key.includes('MEDICATION')) {
    return 'OBAT'
  }
  if (
    key === 'ALKES' ||
    key.includes('ALKES') ||
    key.includes('ALAT KESEHATAN') ||
    key.includes('MEDICAL DEVICE') ||
    key.includes('DISPOSABLE') ||
    key.includes('INSTRUMEN')
  ) {
    return 'ALKES'
  }
  if (
    key === 'KOSMETIKA' ||
    key.includes('KOSMETIK') ||
    key.includes('COSMETIC') ||
    key.includes('SKINCARE') ||
    key.includes('SKIN CARE') ||
    key.includes('AESTHETIC')
  ) {
    return 'KOSMETIKA'
  }
  if (key === 'LAINNYA' || key.includes('LAIN') || key.includes('OTHER') || key.includes('UMUM') || key.includes('GENERAL')) {
    return 'LAINNYA'
  }
  return null
}

export function parseOptionalBoolean(raw: unknown): boolean | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'boolean') return raw
  if (typeof raw === 'number') {
    if (raw === 1) return true
    if (raw === 0) return false
    return null
  }
  const s = String(raw).trim().toUpperCase()
  if (!s) return null
  if (['1', 'TRUE', 'YA', 'YES', 'Y', 'SALABLE', 'PICKABLE', 'ACTIVE', 'AKTIF'].includes(s)) {
    return true
  }
  if (['0', 'FALSE', 'TIDAK', 'NO', 'N', 'NON-SALABLE', 'NON SALABLE', 'NONSALABLE', 'BLOCKED', 'INACTIVE', 'NONAKTIF', 'NON-AKTIF', 'TIDAK AKTIF'].includes(s)) {
    return false
  }
  return null
}
