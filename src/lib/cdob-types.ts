export type DrugClass = 'REGULER' | 'PREKURSOR' | 'PSIKOTROPIKA' | 'OOT' | 'NARKOTIKA'

export type POType = 'REGULER' | 'PREKURSOR' | 'PSIKOTROPIKA' | 'OOT' | 'NARKOTIKA' | 'ALKES'

export const DRUG_CLASS_OPTIONS: { value: DrugClass; label: string; shortLabel: string }[] = [
  { value: 'REGULER', label: 'Obat Biasa (Reguler)', shortLabel: 'Reguler' },
  { value: 'PREKURSOR', label: 'Prekursor Farmasi', shortLabel: 'Prekursor' },
  { value: 'PSIKOTROPIKA', label: 'Psikotropika', shortLabel: 'Psikotropika' },
  { value: 'OOT', label: 'Obat-Obat Tertentu (OOT)', shortLabel: 'OOT' },
  { value: 'NARKOTIKA', label: 'Narkotika', shortLabel: 'Narkotika' },
]

export const PO_TYPE_OPTIONS: {
  value: POType
  label: string
  shortLabel: string
  prefix: string
  spPrefix: string
  printTitle: string
}[] = [
  {
    value: 'REGULER',
    label: 'SP Reguler (Obat Biasa / Kosmetika / Lainnya)',
    shortLabel: 'SP Reguler',
    prefix: 'PO',
    spPrefix: 'SPR',
    printTitle: 'SURAT PESANAN REGULER',
  },
  {
    value: 'PREKURSOR',
    label: 'SP Prekursor Farmasi',
    shortLabel: 'SP Prekursor',
    prefix: 'SPK',
    spPrefix: 'SPK',
    printTitle: 'SURAT PESANAN PREKURSOR FARMASI',
  },
  {
    value: 'PSIKOTROPIKA',
    label: 'SP Psikotropika',
    shortLabel: 'SP Psikotropika',
    prefix: 'SPP',
    spPrefix: 'SPP',
    printTitle: 'SURAT PESANAN PSIKOTROPIKA',
  },
  {
    value: 'OOT',
    label: 'SP Obat-Obat Tertentu (OOT)',
    shortLabel: 'SP OOT',
    prefix: 'SPO',
    spPrefix: 'SPO',
    printTitle: 'SURAT PESANAN OBAT-OBAT TERTENTU (OOT)',
  },
  {
    value: 'NARKOTIKA',
    label: 'SP Narkotika',
    shortLabel: 'SP Narkotika',
    prefix: 'SPN',
    spPrefix: 'SPN',
    printTitle: 'SURAT PESANAN NARKOTIKA',
  },
  {
    value: 'ALKES',
    label: 'SP Alat Kesehatan (Alkes)',
    shortLabel: 'SP Alkes',
    prefix: 'SPA',
    spPrefix: 'SPA',
    printTitle: 'SURAT PESANAN ALAT KESEHATAN (ALKES)',
  },
]

export function getDrugClassLabel(dc: string | null | undefined): string {
  const key = (dc || '').trim().toUpperCase()
  const found = DRUG_CLASS_OPTIONS.find((o) => o.value === key)
  return found ? found.shortLabel : 'Reguler'
}

export function normalizeDrugClass(raw: string | null | undefined): DrugClass | null {
  const key = (raw || '').replace(/\s+/g, ' ').trim().toUpperCase()
  if (!key) return null
  if (key.includes('PREKURSOR') || key === 'PRK') return 'PREKURSOR'
  if (key.includes('PSIKOTROP') || key === 'PSI') return 'PSIKOTROPIKA'
  if (key === 'OOT' || key.includes('OBAT-OBAT TERTENTU') || key.includes('OBAT TERTENTU')) return 'OOT'
  if (key.includes('NARKOTIK') || key === 'NRK') return 'NARKOTIKA'
  if (key.includes('REGUL') || key.includes('BIASA') || key.includes('BEBAS') || key.includes('KERAS')) {
    return 'REGULER'
  }
  return null
}

export function getPOTypeMeta(poType: string | null | undefined) {
  const key = (poType || '').trim().toUpperCase()
  return PO_TYPE_OPTIONS.find((o) => o.value === key) || PO_TYPE_OPTIONS[0]
}

export function isAutoNumberOnlyPOType(poType: POType | string | null | undefined): boolean {
  const key = (poType || '').trim().toUpperCase()
  return key !== 'REGULER' && key !== 'ALKES'
}

export function normalizePOType(raw: string | null | undefined): POType | null {
  const key = (raw || '').replace(/\s+/g, ' ').trim().toUpperCase()
  if (!key) return null
  if (key.includes('ALKES') || key.includes('ALAT KESEHATAN') || key === 'SP-ALK') return 'ALKES'
  if (key.includes('PREKURSOR') || key === 'PRK' || key === 'SP-PRK') return 'PREKURSOR'
  if (key.includes('PSIKOTROP') || key === 'PSI' || key === 'SP-PSI') return 'PSIKOTROPIKA'
  if (key === 'OOT' || key === 'SP-OOT' || key.includes('OBAT-OBAT TERTENTU') || key.includes('OBAT TERTENTU')) {
    return 'OOT'
  }
  if (key.includes('NARKOTIK') || key === 'NRK' || key === 'SP-NRK') return 'NARKOTIKA'
  if (key.includes('REGUL') || key.includes('BIASA') || key === 'PO') return 'REGULER'
  return null
}

export function getItemPOType(
  category: string | null | undefined,
  drugClass: string | null | undefined
): POType {
  const cat = (category || '').trim().toUpperCase()
  const dc = (drugClass || '').trim().toUpperCase()
  if (cat === 'ALKES') return 'ALKES'
  if (cat === 'OBAT') {
    if (dc === 'PREKURSOR' || dc === 'PSIKOTROPIKA' || dc === 'OOT' || dc === 'NARKOTIKA') {
      return dc
    }
    return 'REGULER'
  }
  return 'REGULER'
}

/**
 * Permenkes No. 3 Tahun 2015:
 * - SP Narkotika wajib 1 Surat Pesanan = 1 jenis obat (1 SKU).
 * - SP Psikotropika, Prekursor, OOT, Alkes, Reguler dapat memuat >1 SKU segolongan.
 */
export function getPOGroupKey(item: {
  id: number
  category?: string | null
  drug_class?: string | null
}): { groupKey: string; spType: POType } {
  const spType = getItemPOType(item.category, item.drug_class)
  if (spType === 'NARKOTIKA') {
    return { groupKey: `NARKOTIKA:${item.id}`, spType }
  }
  return { groupKey: spType, spType }
}

export function deriveSummaryPOType(spTypes: POType[]): string {
  const unique = Array.from(new Set(spTypes))
  if (unique.length === 0) return 'REGULER'
  if (unique.length === 1) return unique[0]
  return 'MIXED'
}

export type EffectivePOStatus =
  | 'PENDING_APPROVAL'
  | 'REJECTED'
  | 'OPEN'
  | 'PARTIAL'
  | 'COMPLETED'
  | 'CLOSED'

export function getEffectivePOStatus(po: {
  status: string
  approval_status?: string | null
}): EffectivePOStatus {
  if (po.approval_status === 'PENDING_APPROVAL') return 'PENDING_APPROVAL'
  if (po.approval_status === 'REJECTED') return 'REJECTED'
  const s = (po.status || 'OPEN').toUpperCase()
  if (s === 'PARTIAL' || s === 'COMPLETED' || s === 'CLOSED') return s
  return 'OPEN'
}

export function getEffectivePOStatusLabel(status: EffectivePOStatus): string {
  switch (status) {
    case 'PENDING_APPROVAL':
      return 'Menunggu Approval'
    case 'REJECTED':
      return 'REJECTED'
    default:
      return status
  }
}

export function getDOGroupKey(item: {
  id: number
  drug_class?: string | null
  category?: string | null
}): string {
  const dc = normalizeDrugClass(item.drug_class) ?? 'REGULER'
  if (dc === 'PSIKOTROPIKA' || dc === 'NARKOTIKA') {
    return `${dc}:${item.id}`
  }
  if (dc === 'OOT') return 'OOT'
  if (dc === 'PREKURSOR') return 'PREKURSOR'
  const cat = (item.category || 'LAINNYA').trim().toUpperCase() || 'LAINNYA'
  return `CAT:${cat}`
}

export function isCCPItem(
  binCode?: string | null,
  defaultZoneCode?: string | null
): boolean {
  const b = (binCode || '').trim().toUpperCase()
  const z = (defaultZoneCode || '').trim().toUpperCase()
  return b.startsWith('01-') || z === '01'
}

export const VENDOR_LICENSE_TYPES: { value: string; label: string }[] = [
  { value: 'IZIN_PBF', label: 'Izin PBF (Pedagang Besar Farmasi)' },
  { value: 'SERTIFIKAT_CDOB', label: 'Sertifikat CDOB' },
  { value: 'IZIN_PAK', label: 'Izin PAK / Penyalur Alat Kesehatan' },
  { value: 'SIPA_APJ', label: 'SIPA APJ Vendor' },
  { value: 'LAINNYA', label: 'Izin Lainnya' },
]

export const CUSTOMER_LICENSE_TYPES: { value: string; label: string }[] = [
  { value: 'IZIN_OP_KLINIK', label: 'Izin Operasional Klinik / Faskes' },
  { value: 'SIA', label: 'SIA (Surat Izin Apotek)' },
  { value: 'SIPA', label: 'SIPA (Surat Izin Praktik Apoteker)' },
  { value: 'SIP', label: 'SIP (Surat Izin Praktik Dokter)' },
  { value: 'LAINNYA', label: 'Izin Lainnya' },
]

export function getLicenseTypeLabel(type: string | null | undefined): string {
  const key = (type || '').trim().toUpperCase()
  const all = [...VENDOR_LICENSE_TYPES, ...CUSTOMER_LICENSE_TYPES]
  return all.find((x) => x.value === key)?.label || type || 'Izin'
}

export type LicenseStatus = 'EXPIRED' | 'EXPIRING_SOON' | 'VALID' | 'IN_RENEWAL'

export function evaluateLicenseStatus(
  expiryDate: Date | string,
  alertDays = 60,
  todayRef?: Date,
  renewal?: { renewal_status?: string | null; grace_until?: Date | string | null }
): { status: LicenseStatus; daysLeft: number; graceDaysLeft?: number } {
  const exp = new Date(expiryDate)
  exp.setHours(0, 0, 0, 0)
  const today = todayRef ? new Date(todayRef) : new Date()
  today.setHours(0, 0, 0, 0)
  const daysLeft = Math.ceil((exp.getTime() - today.getTime()) / (24 * 60 * 60 * 1000))
  if (daysLeft < 0) {
    if (renewal?.renewal_status === 'IN_RENEWAL' && renewal.grace_until) {
      const grace = new Date(renewal.grace_until)
      grace.setHours(0, 0, 0, 0)
      if (!isNaN(grace.getTime()) && grace >= today) {
        const graceDaysLeft = Math.ceil((grace.getTime() - today.getTime()) / (24 * 60 * 60 * 1000))
        return { status: 'IN_RENEWAL', daysLeft, graceDaysLeft }
      }
    }
    return { status: 'EXPIRED', daysLeft }
  }
  if (daysLeft <= alertDays) return { status: 'EXPIRING_SOON', daysLeft }
  return { status: 'VALID', daysLeft }
}

export function addMonths(baseDate: Date, months: number): Date {
  const d = new Date(baseDate)
  d.setMonth(d.getMonth() + months)
  return d
}

export type BatchExpiryStatus =
  | 'EXPIRED'
  | 'BELOW_OUTBOUND_ED'
  | 'NEAR_RETURN_DEADLINE'
  | 'SAFE'

export function evaluateBatchExpiry(
  expiredDate: Date | string,
  minOutboundMonths: number,
  returnWindowDays: number,
  todayRef?: Date
): {
  daysToED: number
  returnDeadline: Date
  daysToReturnDeadline: number
  status: BatchExpiryStatus
} {
  const exp = new Date(expiredDate)
  exp.setHours(0, 0, 0, 0)
  const today = todayRef ? new Date(todayRef) : new Date()
  today.setHours(0, 0, 0, 0)
  const dayMs = 24 * 60 * 60 * 1000
  const daysToED = Math.ceil((exp.getTime() - today.getTime()) / dayMs)

  const winDays = Math.max(0, returnWindowDays)
  const returnDeadline = new Date(exp.getTime() - winDays * dayMs)
  const daysToReturnDeadline = Math.ceil((returnDeadline.getTime() - today.getTime()) / dayMs)

  const outboundLimit = minOutboundMonths > 0 ? addMonths(today, minOutboundMonths) : today
  let status: BatchExpiryStatus = 'SAFE'
  if (exp <= today) {
    status = 'EXPIRED'
  } else if (exp <= outboundLimit) {
    status = 'BELOW_OUTBOUND_ED'
  } else if (daysToReturnDeadline <= 30) {
    status = 'NEAR_RETURN_DEADLINE'
  }

  return { daysToED, returnDeadline, daysToReturnDeadline, status }
}

export type CycleCountSchedule = 'ONCE_09' | 'ONCE_18' | 'TWICE_09_18'

export const CYCLE_COUNT_SCHEDULE_OPTIONS: {
  value: CycleCountSchedule
  label: string
  slots: ('09:00' | '18:00')[]
  description: string
}[] = [
  {
    value: 'ONCE_09',
    label: '1x Sehari — Pukul 09:00',
    slots: ['09:00'],
    description: 'Cycle count harian pagi sebelum puncak picking.',
  },
  {
    value: 'ONCE_18',
    label: '1x Sehari — Pukul 18:00',
    slots: ['18:00'],
    description: 'Cycle count harian sore menjelang tutup operasional.',
  },
  {
    value: 'TWICE_09_18',
    label: '2x Sehari — Pukul 09:00 & 18:00',
    slots: ['09:00', '18:00'],
    description: 'Cycle count dua kali sehari (pagi 09:00 dan sore 18:00).',
  },
]

export function getCycleCountSlotsForSchedule(
  schedule: string | null | undefined
): ('09:00' | '18:00')[] {
  const found = CYCLE_COUNT_SCHEDULE_OPTIONS.find((o) => o.value === schedule)
  return found ? found.slots : ['09:00', '18:00']
}

export const OPNAME_VARIANCE_REASONS: { value: string; label: string }[] = [
  { value: 'SALAH_INPUT', label: 'Salah Input / Administrasi Sebelumnya' },
  { value: 'RUSAK_PECAH', label: 'Barang Rusak / Pecah / Bocor' },
  { value: 'HILANG_SUSUT', label: 'Barang Hilang / Selisih Susut' },
  { value: 'SALAH_LOKASI', label: 'Salah Penempatan Rak / Bin' },
  { value: 'EXPIRED_KARANTINA', label: 'Barang Kadaluarsa / Perlu Karantina' },
  { value: 'KELEBIHAN_TERIMA', label: 'Kelebihan Penerimaan / Retur Belum Tercatat' },
  { value: 'LAINNYA', label: 'Lainnya (Jelaskan di Catatan Audit)' },
]

export interface WarehouseConfigDTO {
  id: number
  company_name: string
  address: string
  city: string
  izin_pbf: string
  izin_pbf_expiry: string | null
  izin_pak: string
  izin_pak_expiry: string | null
  cdob_ccp: string
  cdob_ccp_expiry: string | null
  cdob_ccp_active: boolean
  cdob_lainnya: string
  cdob_lainnya_expiry: string | null
  cdakb_number: string
  cdakb_expiry: string | null
  cdakb_active: boolean
  apj_name: string
  apj_stra: string
  apj_stra_expiry: string | null
  apj_sipa: string
  apj_sipa_expiry: string | null
  pjt_alkes_name: string
  pjt_alkes_sip: string
  pjt_alkes_sipa_expiry: string | null
  pjt_alkes_stra: string
  pjt_alkes_stra_expiry: string | null
  license_alert_days: number
  block_expired_license_tx: boolean
  min_ed_months_receive: number
  block_short_ed_receive: boolean
  min_ed_months_outbound: number
  default_return_window_days: number
  opname_interval_days: number
  cycle_count_enabled: boolean
  cycle_count_schedule: CycleCountSchedule
  cycle_count_blind: boolean
}

export const DEFAULT_WAREHOUSE_CONFIG: WarehouseConfigDTO = {
  id: 1,
  company_name: 'WAREHOUSE MONITORING — PHARMACEUTICAL DISTRIBUTION',
  address: 'Jl. Industri Kesehatan No. 88, Kawasan Pergudangan, Kota Contoh 15000',
  city: 'Tangerang',
  izin_pbf: '',
  izin_pbf_expiry: null,
  izin_pak: '',
  izin_pak_expiry: null,
  cdob_ccp: '',
  cdob_ccp_expiry: null,
  cdob_ccp_active: true,
  cdob_lainnya: '',
  cdob_lainnya_expiry: null,
  cdakb_number: '',
  cdakb_expiry: null,
  cdakb_active: true,
  apj_name: 'apt. Budi Santoso, S.Farm',
  apj_stra: '',
  apj_stra_expiry: null,
  apj_sipa: '188/SIPA/DPMPTSP/04/VIII/2024',
  apj_sipa_expiry: null,
  pjt_alkes_name: '',
  pjt_alkes_sip: '',
  pjt_alkes_sipa_expiry: null,
  pjt_alkes_stra: '',
  pjt_alkes_stra_expiry: null,
  license_alert_days: 60,
  block_expired_license_tx: true,
  min_ed_months_receive: 6,
  block_short_ed_receive: true,
  min_ed_months_outbound: 3,
  default_return_window_days: 90,
  opname_interval_days: 14,
  cycle_count_enabled: true,
  cycle_count_schedule: 'TWICE_09_18',
  cycle_count_blind: true,
}

export interface ContactLicenseDTO {
  id: number
  contact_id: number
  license_type: string
  license_number: string
  issued_date: string | null
  expiry_date: string
  renewal_status?: string
  renewal_ref_no?: string | null
  grace_until?: string | null
  attachment_name: string | null
  attachment_data: string | null
  notes: string | null
}
