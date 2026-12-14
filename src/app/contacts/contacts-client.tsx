'use client'

import React, { useState } from 'react'
import { useRouter } from 'next/navigation'
import * as XLSX from 'xlsx'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { format } from 'date-fns'
import {
  createContact,
  updateContact,
  toggleContactActive,
  validateContactImportRows,
  bulkImportContacts,
  createContactLicense,
  updateContactLicense,
  deleteContactLicense,
  getContactLicenseAttachment,
  type ContactImportRow,
} from '@/lib/actions'
import {
  VENDOR_LICENSE_TYPES,
  CUSTOMER_LICENSE_TYPES,
  getLicenseTypeLabel,
  evaluateLicenseStatus,
  type ContactLicenseDTO,
} from '@/lib/cdob-types'
import {
  type ContactType,
  type ImportValidationSummary,
  type QuarantinedRow,
  parseContactImportRow,
  stripEmptyExcelRows,
} from '@/lib/import-types'
import {
  ImportPreviewQuarantineBanner,
  ImportQuarantineResultPanel,
} from '@/components/import-quarantine-panel'
import { TablePaginationFooter } from '@/components/table-pagination'
import {
  Plus,
  Search,
  Download,
  Upload,
  FileSpreadsheet,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Pencil,
  Power,
  ChevronLeft,
  ChevronRight,
  FileText,
  ShieldAlert,
  Trash2,
} from 'lucide-react'

const PAGE_SIZE_OPTIONS = [10, 25, 50] as const
type PageSizeOption = (typeof PAGE_SIZE_OPTIONS)[number]

function getPaginationPages(current: number, total: number): (number | 'ellipsis')[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1)
  }
  const pages: (number | 'ellipsis')[] = [1]
  const start = Math.max(2, current - 1)
  const end = Math.min(total - 1, current + 1)
  if (start > 2) pages.push('ellipsis')
  for (let p = start; p <= end; p++) pages.push(p)
  if (end < total - 1) pages.push('ellipsis')
  pages.push(total)
  return pages
}

interface ContactRecord {
  id: number
  contact_code: string
  name: string
  type: string
  email: string | null
  phone: string | null
  address: string | null
  pic_name: string | null
  is_active: boolean
  licenses?: ContactLicenseDTO[]
}

export default function ContactsClient({
  initialContacts,
  licenseAlertDays = 60,
  canEditContacts = true,
  canToggleStatus = true,
  canManageLicenses = true,
}: {
  initialContacts: ContactRecord[]
  licenseAlertDays?: number
  canEditContacts?: boolean
  canToggleStatus?: boolean
  canManageLicenses?: boolean
}) {
  const router = useRouter()
  const contacts = initialContacts
  const [tab, setTab] = useState<'ALL' | ContactType>('ALL')
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL')
  const [licenseIssueOnly, setLicenseIssueOnly] = useState(false)
  const [search, setSearch] = useState('')
  const [pageSize, setPageSize] = useState<PageSizeOption>(10)
  const [currentPage, setCurrentPage] = useState(1)
  const [openModal, setOpenModal] = useState(false)
  const [openUploadModal, setOpenUploadModal] = useState(false)
  const [editingContact, setEditingContact] = useState<ContactRecord | null>(null)
  const [togglingId, setTogglingId] = useState<number | null>(null)

  // License management modal state
  const [licenseContactId, setLicenseContactId] = useState<number | null>(null)
  const [editingLicenseId, setEditingLicenseId] = useState<number | null>(null)
  const [licForm, setLicForm] = useState({
    license_type: 'IZIN_PBF',
    license_number: '',
    issued_date: '',
    expiry_date: '',
    renewal_status: 'NONE',
    renewal_ref_no: '',
    grace_until: '',
    attachment_name: '',
    attachment_data: '',
    notes: '',
  })
  const [savingLicense, setSavingLicense] = useState(false)
  const [downloadingLicenseId, setDownloadingLicenseId] = useState<number | null>(null)

  // Deep-link: /contacts?openLicense=<contact_id> langsung buka modal perizinan kontak tsb
  React.useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const rawId = Number(params.get('openLicense'))
    if (Number.isInteger(rawId) && rawId > 0) {
      const target = contacts.find((c) => c.id === rawId)
      if (target) {
        setLicenseContactId(target.id)
        setEditingLicenseId(null)
        setLicForm({
          license_type: target.type === 'SUPPLIER' ? 'IZIN_PBF' : 'IZIN_OP_KLINIK',
          license_number: '',
          issued_date: '',
          expiry_date: '',
          renewal_status: 'NONE',
          renewal_ref_no: '',
          grace_until: '',
          attachment_name: '',
          attachment_data: '',
          notes: '',
        })
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const triggerSafeBlobDownload = (dataUri: string, fileName: string): boolean => {
    const m = /^data:(application\/pdf|image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(
      (dataUri || '').trim()
    )
    if (!m) return false
    try {
      const mime = m[1] === 'image/jpg' ? 'image/jpeg' : m[1]
      const binary = atob(m[2].replace(/\s+/g, ''))
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
      const blob = new Blob([bytes], { type: mime })
      const blobUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = fileName
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1500)
      return true
    } catch {
      return false
    }
  }

  const handleDownloadLicenseAttachment = async (l: ContactLicenseDTO) => {
    const safeName = l.attachment_name || `${l.license_type}.pdf`
    if (l.attachment_data) {
      if (!triggerSafeBlobDownload(l.attachment_data, safeName)) {
        setErrorMsg('Format lampiran tidak valid atau tidak diizinkan untuk diunduh.')
      }
      return
    }
    setDownloadingLicenseId(l.id)
    setErrorMsg(null)
    const res = await getContactLicenseAttachment(l.id)
    setDownloadingLicenseId(null)
    if (!res.success || !res.data?.attachment_data) {
      setErrorMsg(res.error || 'Gagal mengunduh lampiran perizinan')
      return
    }
    const ok = triggerSafeBlobDownload(
      res.data.attachment_data,
      res.data.attachment_name || safeName
    )
    if (!ok) {
      setErrorMsg('Format lampiran tidak valid atau tidak diizinkan untuk diunduh.')
    }
  }

  const [form, setForm] = useState<{
    contact_code: string
    name: string
    type: ContactType
    email: string
    phone: string
    address: string
    pic_name: string
    is_active: boolean
  }>({
    contact_code: '',
    name: '',
    type: 'SUPPLIER',
    email: '',
    phone: '',
    address: '',
    pic_name: '',
    is_active: true,
  })

  // Upload Excel state
  const activeDefaultType: ContactType | undefined = tab === 'ALL' ? undefined : tab
  const [uploadRows, setUploadRows] = useState<ContactImportRow[]>([])
  const [uploadFileName, setUploadFileName] = useState('')
  const [uploadValidation, setUploadValidation] = useState<ImportValidationSummary | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [isValidatingUpload, setIsValidatingUpload] = useState(false)
  const [quarantinedResult, setQuarantinedResult] = useState<{
    processedCount: number
    rows: QuarantinedRow[]
  } | null>(null)

  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const getContactLicenseSummary = (c: ContactRecord) => {
    const lics = c.licenses || []
    // Cek status berdasarkan izin terbaru per license_type
    const latestByType = new Map<string, ContactLicenseDTO>()
    for (const l of lics) {
      const k = (l.license_type || 'LAINNYA').toUpperCase()
      const prev = latestByType.get(k)
      if (!prev || new Date(l.expiry_date) > new Date(prev.expiry_date)) {
        latestByType.set(k, l)
      }
    }
    let expiredCount = 0
    let soonCount = 0
    let nearestDays: number | null = null
    for (const l of latestByType.values()) {
      const ev = evaluateLicenseStatus(l.expiry_date, licenseAlertDays, undefined, {
        renewal_status: l.renewal_status,
        grace_until: l.grace_until,
      })
      if (ev.status === 'EXPIRED') expiredCount++
      else if (ev.status === 'EXPIRING_SOON' || ev.status === 'IN_RENEWAL') soonCount++
      if (nearestDays === null || ev.daysLeft < nearestDays) nearestDays = ev.daysLeft
    }
    return { total: lics.length, expiredCount, soonCount, nearestDays }
  }

  const issueContacts = contacts.filter((c) => {
    const s = getContactLicenseSummary(c)
    return s.expiredCount > 0 || s.soonCount > 0
  })

  const activeLicenseContact =
    licenseContactId !== null ? contacts.find((c) => c.id === licenseContactId) || null : null

  const openLicenseModal = (c: ContactRecord) => {
    setLicenseContactId(c.id)
    setEditingLicenseId(null)
    setErrorMsg(null)
    setLicForm({
      license_type: c.type === 'SUPPLIER' ? 'IZIN_PBF' : 'IZIN_OP_KLINIK',
      license_number: '',
      issued_date: '',
      expiry_date: '',
      renewal_status: 'NONE',
      renewal_ref_no: '',
      grace_until: '',
      attachment_name: '',
      attachment_data: '',
      notes: '',
    })
  }

  const startEditLicense = (l: ContactLicenseDTO) => {
    setEditingLicenseId(l.id)
    setLicForm({
      license_type: l.license_type,
      license_number: l.license_number,
      issued_date: l.issued_date ? l.issued_date.slice(0, 10) : '',
      expiry_date: l.expiry_date.slice(0, 10),
      renewal_status: l.renewal_status || 'NONE',
      renewal_ref_no: l.renewal_ref_no || '',
      grace_until: l.grace_until ? l.grace_until.slice(0, 10) : '',
      attachment_name: l.attachment_name || '',
      attachment_data: l.attachment_data || '',
      notes: l.notes || '',
    })
  }

  const handleLicenseFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 2.5 * 1024 * 1024) {
      setErrorMsg('Ukuran lampiran izin maksimal 2.5 MB')
      e.target.value = ''
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      setLicForm((prev) => ({
        ...prev,
        attachment_name: file.name,
        attachment_data: typeof reader.result === 'string' ? reader.result : '',
      }))
    }
    reader.readAsDataURL(file)
    e.target.value = ''
  }

  const handleSaveLicense = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeLicenseContact) return
    setSavingLicense(true)
    setErrorMsg(null)
    setSuccessMsg(null)

    const res = editingLicenseId
      ? await updateContactLicense(editingLicenseId, {
          license_type: licForm.license_type,
          license_number: licForm.license_number,
          issued_date: licForm.issued_date || null,
          expiry_date: licForm.expiry_date,
          renewal_status: licForm.renewal_status,
          renewal_ref_no: licForm.renewal_ref_no || null,
          grace_until: licForm.grace_until || null,
          attachment_name: licForm.attachment_name || null,
          attachment_data: licForm.attachment_data || null,
          notes: licForm.notes || null,
        })
      : await createContactLicense({
          contact_id: activeLicenseContact.id,
          license_type: licForm.license_type,
          license_number: licForm.license_number,
          issued_date: licForm.issued_date || null,
          expiry_date: licForm.expiry_date,
          renewal_status: licForm.renewal_status,
          renewal_ref_no: licForm.renewal_ref_no || null,
          grace_until: licForm.grace_until || null,
          attachment_name: licForm.attachment_name || null,
          attachment_data: licForm.attachment_data || null,
          notes: licForm.notes || null,
        })

    if (res.success) {
      setSuccessMsg(
        `Data perizinan untuk "${activeLicenseContact.name}" berhasil ${
          editingLicenseId ? 'diperbarui' : 'ditambahkan'
        }!`
      )
      setEditingLicenseId(null)
      setLicForm({
        license_type: activeLicenseContact.type === 'SUPPLIER' ? 'IZIN_PBF' : 'IZIN_OP_KLINIK',
        license_number: '',
        issued_date: '',
        expiry_date: '',
        renewal_status: 'NONE',
        renewal_ref_no: '',
        grace_until: '',
        attachment_name: '',
        attachment_data: '',
        notes: '',
      })
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal menyimpan perizinan')
    }
    setSavingLicense(false)
  }

  const handleDeleteLicense = async (id: number) => {
    setSavingLicense(true)
    setErrorMsg(null)
    const res = await deleteContactLicense(id)
    if (res.success) {
      setSuccessMsg('Data izin kontak dihapus.')
      if (editingLicenseId === id) setEditingLicenseId(null)
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal menghapus izin')
    }
    setSavingLicense(false)
  }

  const filtered = contacts.filter((c) => {
    if (tab !== 'ALL' && c.type !== tab) return false
    if (statusFilter === 'ACTIVE' && !c.is_active) return false
    if (statusFilter === 'INACTIVE' && c.is_active) return false
    if (licenseIssueOnly) {
      const s = getContactLicenseSummary(c)
      if (s.expiredCount === 0 && s.soonCount === 0) return false
    }
    const q = search.toLowerCase()
    return (
      c.name.toLowerCase().includes(q) ||
      c.contact_code.toLowerCase().includes(q) ||
      (c.address || '').toLowerCase().includes(q) ||
      (c.pic_name || '').toLowerCase().includes(q)
    )
  })

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(currentPage, totalPages)
  const startIndex = (safePage - 1) * pageSize
  const endIndex = Math.min(startIndex + pageSize, filtered.length)
  const paginatedContacts = filtered.slice(startIndex, startIndex + pageSize)
  const paginationPages = getPaginationPages(safePage, totalPages)

  const openCreateModal = () => {
    setEditingContact(null)
    setErrorMsg(null)
    setForm({
      contact_code: '',
      name: '',
      type: 'SUPPLIER',
      email: '',
      phone: '',
      address: '',
      pic_name: '',
      is_active: true,
    })
    setOpenModal(true)
  }

  const openEditModal = (contact: ContactRecord) => {
    setEditingContact(contact)
    setErrorMsg(null)
    const mappedType: ContactType =
      contact.type === 'CUSTOMER'
        ? 'CUSTOMER'
        : contact.type === 'EXPEDITION'
        ? 'EXPEDITION'
        : 'SUPPLIER'
    setForm({
      contact_code: contact.contact_code,
      name: contact.name,
      type: mappedType,
      email: contact.email || '',
      phone: contact.phone || '',
      address: contact.address || '',
      pic_name: contact.pic_name || '',
      is_active: contact.is_active,
    })
    setOpenModal(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setErrorMsg(null)
    setSuccessMsg(null)

    if (editingContact) {
      const res = await updateContact(editingContact.id, form)
      if (res.success && res.data) {
        setSuccessMsg(`Kontak ${res.data.name} (${res.data.contact_code}) berhasil diperbarui!`)
        setOpenModal(false)
        setEditingContact(null)
        router.refresh()
      } else {
        setErrorMsg(res.error || 'Gagal memperbarui kontak')
      }
    } else {
      const res = await createContact(form)
      if (res.success && res.data) {
        setSuccessMsg(`Kontak ${res.data.name} (${res.data.contact_code}) berhasil disimpan!`)
        setOpenModal(false)
        setForm({
          contact_code: '',
          name: '',
          type: 'SUPPLIER',
          email: '',
          phone: '',
          address: '',
          pic_name: '',
          is_active: true,
        })
        router.refresh()
      } else {
        setErrorMsg(res.error || 'Gagal menyimpan kontak')
      }
    }
    setLoading(false)
  }

  const handleToggleActive = async (contact: ContactRecord) => {
    const nextState = !contact.is_active
    setTogglingId(contact.id)
    setErrorMsg(null)
    setSuccessMsg(null)

    const res = await toggleContactActive(contact.id, nextState)
    if (res.success && res.data) {
      setSuccessMsg(
        `Kontak ${res.data.name} berhasil ${nextState ? 'diaktifkan kembali' : 'dinonaktifkan'}.`
      )
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal mengubah status kontak')
    }
    setTogglingId(null)
  }

  const downloadContactTemplate = () => {
    const sampleRows = [
      {
        contact_code: 'SUP-004',
        name: 'PT Distributor Farmasi Nusantara',
        type: 'SUPPLIER',
        pic_name: 'Budi Santoso',
        phone: '021-5550101',
        email: 'order@dfn.co.id',
        address: 'Jl. Industri Raya No. 12, Jakarta',
      },
      {
        contact_code: 'SKIN-003',
        name: 'MedFlow Skin Kemang',
        type: 'CUSTOMER',
        pic_name: 'apt. Maya Sari, S.Farm',
        phone: '021-7192424',
        email: 'kemang@medflowskin.co.id',
        address: 'Jl. Kemang Raya No. 45, Jakarta Selatan',
      },
      {
        contact_code: 'EXP-001',
        name: 'JNE Trucking Cold Chain',
        type: 'EXPEDITION',
        pic_name: 'Hendra Logistik',
        phone: '021-29278888',
        email: 'corporate@jne.co.id',
        address: 'Jl. Tomang Raya No. 11, Jakarta Barat',
      },
    ]
    const ws = XLSX.utils.json_to_sheet(sampleRows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Master_Contacts')
    XLSX.writeFile(wb, 'template_master_kontak.xlsx')
  }

  const handleBulkFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadFileName(file.name)
    setErrorMsg(null)
    setUploadError(null)
    setUploadValidation(null)

    const reader = new FileReader()
    reader.onload = async (evt) => {
      try {
        const buf = evt.target?.result
        const wb = XLSX.read(new Uint8Array(buf as ArrayBuffer), { type: 'array' })
        const ws = wb.Sheets[wb.SheetNames[0]]
        const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' })
        const data = JSON.parse(JSON.stringify(stripEmptyExcelRows(raw))) as ContactImportRow[]
        setUploadRows(data)
        if (data.length > 0) {
          setIsValidatingUpload(true)
          const validation = await validateContactImportRows(
            data as unknown as Record<string, unknown>[],
            activeDefaultType
          )
          setUploadValidation(validation)
          setIsValidatingUpload(false)
        } else {
          setUploadError('File Excel kosong atau tidak memiliki baris data.')
        }
      } catch (err: unknown) {
        setIsValidatingUpload(false)
        setUploadError(
          `Gagal membaca/memvalidasi file Excel: ${(err as Error).message || 'Pastikan format file valid (.xlsx).'}`
        )
      }
    }
    reader.readAsArrayBuffer(file)
    e.target.value = ''
  }

  const handleExecuteBulkImport = async () => {
    if (uploadRows.length === 0) return
    setLoading(true)
    setErrorMsg(null)
    setUploadError(null)
    setSuccessMsg(null)

    const res = await bulkImportContacts(uploadRows, activeDefaultType)
    if (res.success) {
      const importedCount = res.count ?? 0
      const qCount = res.quarantinedCount ?? 0
      if (importedCount > 0 && qCount > 0) {
        setSuccessMsg(
          `Berhasil mengimpor ${importedCount} kontak baru; ${qCount} baris sudah ada/duplikat/tidak valid dikarantina.`
        )
      } else if (importedCount === 0 && qCount > 0) {
        setErrorMsg(
          `Semua ${qCount} baris kontak dikarantina (sudah ada/duplikat/tidak valid). Tidak ada kontak baru ditambahkan.`
        )
      } else {
        setSuccessMsg(`Berhasil mengimpor ${importedCount} kontak baru dari Excel!`)
      }

      if (res.quarantined && res.quarantined.length > 0) {
        setQuarantinedResult({
          processedCount: res.processedRows ?? importedCount,
          rows: res.quarantined,
        })
      } else {
        setQuarantinedResult(null)
      }

      setOpenUploadModal(false)
      setUploadRows([])
      setUploadValidation(null)
      setUploadError(null)
      setUploadFileName('')
      router.refresh()
    } else {
      setUploadError(res.error || 'Gagal mengimpor file kontak')
    }
    setLoading(false)
  }

  const uploadQuarantinedCount = uploadValidation?.quarantinedCount ?? 0
  const uploadExistingCount = uploadValidation?.existingCount ?? 0
  const uploadUpdatableDiffCount =
    uploadValidation?.details.filter(
      (d) =>
        d.status === 'QUARANTINE' &&
        d.category === 'ALREADY_EXISTS' &&
        d.canUpdate &&
        (d.changes?.length ?? 0) > 0
    ).length ?? 0
  const uploadValidCount = uploadValidation ? uploadValidation.validCount : uploadRows.length

  const handleExportContactsExcel = () => {
    const rows = filtered.map((c) => ({
      ContactName: c.name,
      AccountNumber: c.contact_code,
      EmailAddress: c.email || '',
      FirstName: c.pic_name || '',
      POAddressLine1: c.address || '',
      PhoneNumber: c.phone || '',
      ContactGroup: c.type,
      Status: c.is_active ? 'ACTIVE' : 'INACTIVE',
    }))
    const ws = XLSX.utils.json_to_sheet(rows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Contacts')
    XLSX.writeFile(wb, 'contacts_export.xlsx')
  }

  const supplierCount = contacts.filter((c) => c.type === 'SUPPLIER').length
  const customerCount = contacts.filter((c) => c.type === 'CUSTOMER').length
  const expeditionCount = contacts.filter((c) => c.type === 'EXPEDITION').length
  const activeCount = contacts.filter((c) => c.is_active).length
  const inactiveCount = contacts.length - activeCount

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Kontak: Vendor, Customer &amp; Ekspedisi
          </h1>
          <p className="text-sm text-slate-500">
            Direktori Vendor, Customer, dan kurir Ekspedisi terintegrasi dengan PO, Permintaan, Pengeluaran, Pengiriman, dan Retur.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setErrorMsg(null)
              setUploadError(null)
              setUploadRows([])
              setUploadValidation(null)
              setUploadFileName('')
              setIsValidatingUpload(false)
              setOpenUploadModal(true)
            }}
            className="flex items-center gap-2 text-xs"
          >
            <Upload className="h-4 w-4" /> Upload Excel
          </Button>
          <Button
            variant="outline"
            onClick={handleExportContactsExcel}
            className="flex items-center gap-2 text-xs"
          >
            <Download className="h-4 w-4" /> Export Contacts Excel
          </Button>
          <Button
            onClick={openCreateModal}
            className="flex items-center gap-2"
          >
            <Plus className="h-4 w-4" /> Tambah Kontak
          </Button>
        </div>
      </div>

      {successMsg && (
        <div className="p-3 bg-emerald-50 text-emerald-800 rounded-md border border-emerald-200 text-sm flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" /> {successMsg}
        </div>
      )}

      {errorMsg && (
        <div className="p-3 bg-rose-50 text-rose-800 rounded-md border border-rose-200 text-sm flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-rose-600" /> {errorMsg}
        </div>
      )}

      {quarantinedResult && (
        <ImportQuarantineResultPanel
          entity="contacts"
          title="Karantina Upload Master Kontak"
          processedCount={quarantinedResult.processedCount}
          quarantined={quarantinedResult.rows}
          exportPrefix="upload_kontak"
          defaultContactType={activeDefaultType}
          onUpdateRows={(nextRows) =>
            setQuarantinedResult((prev) =>
              prev && nextRows.length > 0 ? { ...prev, rows: nextRows } : null
            )
          }
          onAfterUpdate={(msg) => {
            setErrorMsg(null)
            setSuccessMsg(msg)
            router.refresh()
          }}
          onDismiss={() => {
            setErrorMsg(null)
            setQuarantinedResult(null)
          }}
        />
      )}

      {issueContacts.length > 0 && (
        <div className="p-3 bg-amber-50 text-amber-950 rounded-md border border-amber-300 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-600 flex-shrink-0" />
            <span>
              <strong>Peringatan Perizinan:</strong> Terdapat{' '}
              <strong>{issueContacts.length}</strong> mitra Vendor/Customer dengan izin sudah expired atau berakhir dalam{' '}
              <strong>&le;{licenseAlertDays} hari</strong>.
            </span>
          </div>
          <Button
            type="button"
            variant={licenseIssueOnly ? 'default' : 'outline'}
            size="sm"
            onClick={() => {
              setLicenseIssueOnly(!licenseIssueOnly)
              setCurrentPage(1)
            }}
            className="h-7 text-xs"
          >
            {licenseIssueOnly ? 'Tampilkan Semua Kontak' : `Filter Izin Bermasalah (${issueContacts.length})`}
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4">
        <Tabs
          value={tab}
          onValueChange={(v) => {
            setTab(v as 'ALL' | ContactType)
            setCurrentPage(1)
          }}
        >
          <TabsList>
            <TabsTrigger value="ALL">Semua Kontak ({contacts.length})</TabsTrigger>
            <TabsTrigger value="SUPPLIER">Vendor ({supplierCount})</TabsTrigger>
            <TabsTrigger value="CUSTOMER">Customer ({customerCount})</TabsTrigger>
            <TabsTrigger value="EXPEDITION">Ekspedisi ({expeditionCount})</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex flex-wrap items-center gap-2">
          <select
            className="border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-9"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')
              setCurrentPage(1)
            }}
          >
            <option value="ALL">Semua Status ({contacts.length})</option>
            <option value="ACTIVE">Active ({activeCount})</option>
            <option value="INACTIVE">Inactive ({inactiveCount})</option>
          </select>

          <div className="relative w-72">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Cari nama, kode, alamat, PIC..."
              className="pl-9 h-9"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setCurrentPage(1)
              }}
            />
          </div>
        </div>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base">Daftar Kontak ({filtered.length})</CardTitle>
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <label htmlFor="contacts-page-size" className="whitespace-nowrap">
              Tampilkan
            </label>
            <select
              id="contacts-page-size"
              aria-label="Jumlah baris per halaman"
              className="border border-slate-300 rounded-md px-2 py-1 text-xs bg-white h-8 font-medium text-slate-700"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value) as PageSizeOption)
                setCurrentPage(1)
              }}
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
            <span className="whitespace-nowrap">baris / halaman</span>
          </div>
        </CardHeader>
        <CardContent>
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Kode</TableHead>
                  <TableHead>Nama Organisasi</TableHead>
                  <TableHead>Tipe</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-center">Perizinan</TableHead>
                  <TableHead>PIC / Apoteker</TableHead>
                  <TableHead>Telepon & Email</TableHead>
                  <TableHead>Alamat / Tujuan</TableHead>
                  <TableHead className="text-center">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center py-6 text-slate-400">
                      Tidak ada data kontak yang cocok
                    </TableCell>
                  </TableRow>
                ) : (
                  paginatedContacts.map((c) => (
                    <TableRow key={c.id} className={!c.is_active ? 'bg-slate-50/80 opacity-75' : ''}>
                      <TableCell className="font-mono font-bold text-slate-900 text-xs">
                        {c.contact_code}
                      </TableCell>
                      <TableCell className="font-semibold text-sm">{c.name}</TableCell>
                      <TableCell>
                        {c.type === 'SUPPLIER' ? (
                          <Badge variant="outline" className="text-blue-700 border-blue-300 bg-blue-50">
                            VENDOR
                          </Badge>
                        ) : c.type === 'EXPEDITION' ? (
                          <Badge variant="warning">EKSPEDISI</Badge>
                        ) : (
                          <Badge variant="success">CUSTOMER</Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        {c.is_active ? (
                          <Badge variant="success">ACTIVE</Badge>
                        ) : (
                          <Badge variant="danger">INACTIVE</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-center">
                        {c.type === 'EXPEDITION' ? (
                          <span className="text-xs text-slate-400">-</span>
                        ) : (() => {
                          const s = getContactLicenseSummary(c)
                          if (s.total === 0) {
                            return (
                              <span className="text-[11px] text-slate-400 italic">Belum diisi</span>
                            )
                          }
                          if (s.expiredCount > 0) {
                            return (
                              <Badge variant="danger" className="text-[10px]">
                                {s.expiredCount} Izin Expired
                              </Badge>
                            )
                          }
                          if (s.soonCount > 0) {
                            return (
                              <Badge variant="warning" className="text-[10px]">
                                {s.soonCount} H-{s.nearestDays} hr
                              </Badge>
                            )
                          }
                          return (
                            <Badge variant="success" className="text-[10px]">
                              {s.total} Izin Aktif
                            </Badge>
                          )
                        })()}
                      </TableCell>
                      <TableCell className="text-xs">{c.pic_name || '-'}</TableCell>
                      <TableCell className="text-xs text-slate-600">
                        <div>{c.phone || '-'}</div>
                        <div className="text-[11px] text-slate-400">{c.email || ''}</div>
                      </TableCell>
                      <TableCell className="text-xs text-slate-600 min-w-[240px] max-w-md">
                        {c.address || '-'}
                      </TableCell>
                      <TableCell className="align-middle whitespace-nowrap">
                        <div className="inline-flex flex-col items-stretch gap-1.5">
                          <div className="flex items-center justify-center gap-1.5">
                            {c.type !== 'EXPEDITION' && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => openLicenseModal(c)}
                                className="h-7 gap-1 px-2 text-xs"
                              >
                                <FileText className="h-3.5 w-3.5" /> Izin
                              </Button>
                            )}
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={!canEditContacts}
                              onClick={() => openEditModal(c)}
                              title={!canEditContacts ? 'Hanya Admin/APJ/Kepala Gudang' : undefined}
                              className="h-7 gap-1 px-2 text-xs"
                            >
                              <Pencil className="h-3.5 w-3.5" /> Edit
                            </Button>
                          </div>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={togglingId === c.id || !canToggleStatus}
                            onClick={() => handleToggleActive(c)}
                            title={!canToggleStatus ? 'Hanya Admin/APJ yang dapat mengubah status' : undefined}
                            className={`h-7 gap-1 px-2 text-xs w-full ${
                              c.is_active
                                ? 'text-rose-600 border-rose-200 hover:bg-rose-50'
                                : 'text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                            }`}
                          >
                            <Power className="h-3.5 w-3.5" />
                            {togglingId === c.id
                              ? 'Menyimpan...'
                              : c.is_active
                              ? 'Nonaktifkan'
                              : 'Aktifkan'}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          <TablePaginationFooter
            totalItems={filtered.length}
            pageSize={pageSize}
            currentPage={safePage}
            onPageChange={setCurrentPage}
            itemLabel="kontak"
          />
        </CardContent>
      </Card>

      <Dialog open={openModal} onOpenChange={setOpenModal}>
        <DialogContent onClose={() => setOpenModal(false)}>
          <form onSubmit={handleSave}>
            <DialogHeader>
              <DialogTitle>
                {editingContact
                  ? `Edit Kontak: ${editingContact.contact_code}`
                  : 'Tambah Kontak Baru (Vendor / Customer / Ekspedisi)'}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="c_type">Tipe Kontak</Label>
                  <select
                    id="c_type"
                    className="w-full mt-1 border border-slate-300 rounded-md p-2 text-sm bg-white"
                    value={form.type}
                    onChange={(e) =>
                      setForm({ ...form, type: e.target.value as ContactType })
                    }
                  >
                    <option value="SUPPLIER">VENDOR</option>
                    <option value="CUSTOMER">CUSTOMER</option>
                    <option value="EXPEDITION">EKSPEDISI (Kurir / Logistik)</option>
                  </select>
                </div>
                <div>
                  <Label htmlFor="c_code">Kode Kontak (Unik)</Label>
                  <Input
                    id="c_code"
                    required
                    placeholder="e.g. SUP-004 / SKIN-003 / EXP-001"
                    value={form.contact_code}
                    onChange={(e) => setForm({ ...form, contact_code: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="c_name">Nama Perusahaan / Customer / Ekspedisi</Label>
                <Input
                  id="c_name"
                  required
                  placeholder="e.g. Klinik MedFlow / PT Kimia Farma / JNE Cargo"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>

              {editingContact && (
                <div>
                  <Label htmlFor="c_active">Status Operasional</Label>
                  <select
                    id="c_active"
                    className="w-full mt-1 border border-slate-300 rounded-md p-2 text-sm bg-white"
                    value={form.is_active ? 'ACTIVE' : 'INACTIVE'}
                    onChange={(e) =>
                      setForm({ ...form, is_active: e.target.value === 'ACTIVE' })
                    }
                  >
                    <option value="ACTIVE">ACTIVE — Dapat Dipilih di Transaksi</option>
                    <option value="INACTIVE">INACTIVE — Dinonaktifkan Sementara</option>
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="c_pic">Nama PIC / Apoteker</Label>
                  <Input
                    id="c_pic"
                    placeholder="e.g. apt. Hendra, S.Farm"
                    value={form.pic_name}
                    onChange={(e) => setForm({ ...form, pic_name: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="c_phone">Telepon</Label>
                  <Input
                    id="c_phone"
                    placeholder="e.g. 021-31900001"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="c_email">Email</Label>
                <Input
                  id="c_email"
                  type="email"
                  placeholder="e.g. purchasing@klinik.co.id"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </div>

              <div>
                <Label htmlFor="c_addr">Alamat Lengkap / Kota Tujuan</Label>
                <Input
                  id="c_addr"
                  placeholder="e.g. Jl. Diponegoro No. 71, Jakarta Pusat"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpenModal(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={loading}>
                {loading
                  ? 'Menyimpan...'
                  : editingContact
                  ? 'Simpan Perubahan'
                  : 'Simpan Kontak'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL UPLOAD EXCEL KONTAK */}
      <Dialog open={openUploadModal} onOpenChange={setOpenUploadModal}>
        <DialogContent className="max-w-4xl" onClose={() => setOpenUploadModal(false)}>
          <DialogHeader>
            <DialogTitle>Upload Master Kontak dari Excel (.xlsx)</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="bg-blue-50 border border-blue-200 p-3 rounded-md text-xs text-blue-900">
              <p>
                <strong>Format Kolom:</strong>{' '}
                <code className="bg-white px-1 rounded font-mono">
                  contact_code, name, type, pic_name, phone, email, address
                </code>
              </p>
              <p className="mt-1">
                Kolom <strong>type</strong> diisi <code className="bg-white px-1 rounded font-mono">SUPPLIER</code>,{' '}
                <code className="bg-white px-1 rounded font-mono">CUSTOMER</code>, atau{' '}
                <code className="bg-white px-1 rounded font-mono">EXPEDITION</code> /{' '}
                <code className="bg-white px-1 rounded font-mono">EKSPEDISI</code>. Kosongkan{' '}
                <strong>contact_code</strong> jika ingin digenerate otomatis.
                {activeDefaultType && (
                  <>
                    {' '}Tab aktif: <strong>{activeDefaultType}</strong> (baris tanpa kolom{' '}
                    <code className="bg-white px-1 rounded font-mono">type</code> otomatis menjadi {activeDefaultType}).
                  </>
                )}
              </p>
            </div>

            {uploadError && (
              <div className="p-3 bg-rose-50 text-rose-800 rounded-md border border-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-rose-600 flex-shrink-0" />
                <span>{uploadError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={downloadContactTemplate}
                className="gap-1.5 text-xs"
              >
                <Download className="h-4 w-4" /> Download Template Excel (.xlsx)
              </Button>
              <label className="flex items-center gap-2 px-3 py-1.5 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-md cursor-pointer text-xs font-medium border border-blue-200">
                <Upload className="h-4 w-4" /> Pilih File Excel (.xlsx)
                <input
                  type="file"
                  accept=".xlsx, .xls"
                  className="hidden"
                  onChange={handleBulkFileSelect}
                />
              </label>
              {uploadFileName && (
                <span className="text-xs text-slate-600 flex items-center gap-1">
                  <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> {uploadFileName}
                </span>
              )}
              {uploadRows.length > 0 && !isValidatingUpload && (
                <div className="flex items-center gap-1.5 ml-auto">
                  <Badge variant="success" className="text-[11px]">
                    {uploadValidCount} Valid
                  </Badge>
                  {uploadQuarantinedCount > 0 && (
                    <Badge variant="warning" className="text-[11px]">
                      {uploadQuarantinedCount} Karantina
                    </Badge>
                  )}
                </div>
              )}
            </div>

            {uploadValidation && !isValidatingUpload && (
              <ImportPreviewQuarantineBanner
                summary={uploadValidation}
                rows={uploadRows as unknown as Record<string, unknown>[]}
                pickIdentifier={(row, idx) => {
                  const p = parseContactImportRow(row, activeDefaultType)
                  return p.code && p.name ? `${p.code} / ${p.name}` : p.code || p.name || `Baris ${idx + 1}`
                }}
                exportPrefix="upload_kontak"
              />
            )}

            {uploadRows.length > 0 && (
              <div className="border rounded-md max-h-72 overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs">#</TableHead>
                      <TableHead className="text-xs">Kode</TableHead>
                      <TableHead className="text-xs">Nama Organisasi</TableHead>
                      <TableHead className="text-xs">Tipe</TableHead>
                      <TableHead className="text-xs">PIC</TableHead>
                      <TableHead className="text-xs">Telepon</TableHead>
                      <TableHead className="text-xs">Validasi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {uploadRows.map((r, i) => {
                      const detail = uploadValidation?.details[i]
                      const isQuarantined = detail?.status === 'QUARANTINE'
                      const parsed = parseContactImportRow(
                        r as unknown as Record<string, unknown>,
                        activeDefaultType
                      )
                      return (
                        <TableRow
                          key={i}
                          className={
                            isQuarantined
                              ? detail?.category === 'INVALID'
                                ? 'bg-rose-50/60'
                                : 'bg-amber-50/70'
                              : ''
                          }
                        >
                          <TableCell className="text-xs font-mono">{i + 1}</TableCell>
                          <TableCell className="text-xs font-mono font-bold text-blue-700">
                            {parsed.code || '(Auto)'}
                          </TableCell>
                          <TableCell className="text-xs font-semibold">
                            {parsed.name || '-'}
                          </TableCell>
                          <TableCell className="text-xs font-mono">
                            {parsed.type || parsed.rawType || '-'}
                          </TableCell>
                          <TableCell className="text-xs">
                            {parsed.pic_name || '-'}
                          </TableCell>
                          <TableCell className="text-xs">
                            {parsed.phone || '-'}
                          </TableCell>
                          <TableCell>
                            {isValidatingUpload ? (
                              <Badge variant="outline" className="text-[10px]">
                                Memvalidasi...
                              </Badge>
                            ) : isQuarantined ? (
                              <Badge
                                variant={detail?.category === 'INVALID' ? 'danger' : 'warning'}
                                className="text-[10px] whitespace-normal text-left"
                              >
                                Karantina: {detail?.reason}
                              </Badge>
                            ) : (
                              <Badge variant="success" className="text-[10px]">
                                Siap Diimpor
                              </Badge>
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpenUploadModal(false)}>
              Batal
            </Button>
            <Button
              type="button"
              disabled={
                loading ||
                isValidatingUpload ||
                uploadRows.length === 0 ||
                (uploadValidCount === 0 && uploadExistingCount === 0)
              }
              onClick={handleExecuteBulkImport}
              className="gap-1.5"
            >
              {(loading || isValidatingUpload) && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
              {isValidatingUpload
                ? 'Memvalidasi...'
                : loading
                  ? 'Mengimpor...'
                  : uploadValidCount === 0 && uploadExistingCount > 0
                    ? `Review Karantina (${uploadQuarantinedCount} Baris${uploadUpdatableDiffCount > 0 ? ` — ${uploadUpdatableDiffCount} Berbeda` : ''})`
                    : `Proses Upload (${uploadValidCount} Valid${uploadQuarantinedCount > 0 ? ` — ${uploadQuarantinedCount} Karantina` : ''})`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL KELOLA PERIZINAN VENDOR / CUSTOMER */}
      <Dialog open={!!activeLicenseContact} onOpenChange={(o) => !o && setLicenseContactId(null)}>
        <DialogContent className="max-w-3xl" onClose={() => setLicenseContactId(null)}>
          {activeLicenseContact && (
            <div className="space-y-4">
              <DialogHeader>
                <DialogTitle>
                  Data Perizinan: {activeLicenseContact.name} ({activeLicenseContact.contact_code})
                </DialogTitle>
              </DialogHeader>

              <div className="border rounded-md max-h-60 overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs">Jenis Izin</TableHead>
                      <TableHead className="text-xs">Nomor Izin</TableHead>
                      <TableHead className="text-xs">Masa Aktif</TableHead>
                      <TableHead className="text-xs">Status</TableHead>
                      <TableHead className="text-xs">Lampiran</TableHead>
                      <TableHead className="text-xs text-center">Aksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(activeLicenseContact.licenses || []).length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center py-4 text-xs text-slate-400">
                          Belum ada data perizinan terdaftar.
                        </TableCell>
                      </TableRow>
                    ) : (
                      (activeLicenseContact.licenses || []).map((l) => {
                        const ev = evaluateLicenseStatus(l.expiry_date, licenseAlertDays, undefined, {
                          renewal_status: l.renewal_status,
                          grace_until: l.grace_until,
                        })
                        return (
                          <TableRow key={l.id}>
                            <TableCell className="text-xs font-medium">
                              {getLicenseTypeLabel(l.license_type)}
                            </TableCell>
                            <TableCell className="font-mono text-xs font-semibold">
                              {l.license_number}
                            </TableCell>
                            <TableCell className="font-mono text-xs">
                              {l.issued_date ? `${format(new Date(l.issued_date), 'dd/MM/yyyy')} – ` : 's.d. '}
                              {format(new Date(l.expiry_date), 'dd/MM/yyyy')}
                            </TableCell>
                            <TableCell>
                              {ev.status === 'IN_RENEWAL' ? (
                                <div className="space-y-0.5">
                                  <Badge variant="warning" className="text-[10px]">
                                    PROSES OSS (s.d. {l.grace_until ? format(new Date(l.grace_until), 'dd/MM/yy') : '-'})
                                  </Badge>
                                  {l.renewal_ref_no && (
                                    <div className="text-[10px] font-mono text-slate-500">
                                      Ref: {l.renewal_ref_no}
                                    </div>
                                  )}
                                </div>
                              ) : ev.status === 'EXPIRED' ? (
                                <Badge variant="danger" className="text-[10px]">
                                  EXPIRED ({Math.abs(ev.daysLeft)} hr)
                                </Badge>
                              ) : ev.status === 'EXPIRING_SOON' ? (
                                <Badge variant="warning" className="text-[10px]">
                                  H-{ev.daysLeft} hari
                                </Badge>
                              ) : (
                                <Badge variant="success" className="text-[10px]">
                                  AKTIF
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell className="text-xs">
                              {l.attachment_name || l.attachment_data ? (
                                <button
                                  type="button"
                                  disabled={downloadingLicenseId === l.id}
                                  onClick={() => handleDownloadLicenseAttachment(l)}
                                  className="text-blue-600 hover:underline truncate inline-block max-w-[120px] cursor-pointer disabled:opacity-50"
                                >
                                  {downloadingLicenseId === l.id ? 'Mengunduh...' : l.attachment_name || 'Unduh'}
                                </button>
                              ) : (
                                <span className="text-slate-400">-</span>
                              )}
                            </TableCell>
                            <TableCell className="text-right space-x-1 whitespace-nowrap">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => startEditLicense(l)}
                                className="h-7 px-2 text-xs"
                              >
                                Edit
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={savingLicense}
                                onClick={() => handleDeleteLicense(l.id)}
                                className="h-7 px-2 text-xs text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        )
                      })
                    )}
                  </TableBody>
                </Table>
              </div>

              <form onSubmit={handleSaveLicense} className="border rounded-md p-3 bg-slate-50 space-y-3">
                <div className="text-xs font-semibold text-slate-800">
                  {editingLicenseId ? 'Edit Data Izin' : 'Tambah Data Izin Baru'}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="lic_type" className="text-xs">
                      Jenis Perizinan
                    </Label>
                    <select
                      id="lic_type"
                      className="w-full mt-1 border border-slate-300 rounded-md p-1.5 text-xs bg-white h-9"
                      value={licForm.license_type}
                      onChange={(e) => setLicForm({ ...licForm, license_type: e.target.value })}
                    >
                      {(activeLicenseContact.type === 'SUPPLIER'
                        ? VENDOR_LICENSE_TYPES
                        : CUSTOMER_LICENSE_TYPES
                      ).map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="lic_number" className="text-xs">
                      Nomor Izin / Sertifikat
                    </Label>
                    <Input
                      id="lic_number"
                      required
                      className="h-9 text-xs bg-white"
                      placeholder="e.g. 503/SIA/2026"
                      value={licForm.license_number}
                      onChange={(e) => setLicForm({ ...licForm, license_number: e.target.value })}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <Label htmlFor="lic_issued" className="text-xs">
                      Tanggal Terbit (Opsional)
                    </Label>
                    <Input
                      id="lic_issued"
                      type="date"
                      className="h-9 text-xs bg-white"
                      value={licForm.issued_date}
                      onChange={(e) => setLicForm({ ...licForm, issued_date: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="lic_expiry" className="text-xs">
                      Masa Berlaku / Expired
                    </Label>
                    <Input
                      id="lic_expiry"
                      type="date"
                      required
                      className="h-9 text-xs bg-white"
                      value={licForm.expiry_date}
                      onChange={(e) => setLicForm({ ...licForm, expiry_date: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="lic_file" className="text-xs">
                      Lampiran File (PDF/Foto, maks 2.5MB)
                    </Label>
                    <Input
                      id="lic_file"
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.webp"
                      className="h-9 text-xs bg-white file:text-xs"
                      onChange={handleLicenseFileUpload}
                    />
                    {licForm.attachment_name && (
                      <div className="text-[10px] text-emerald-700 truncate mt-0.5">
                        File: {licForm.attachment_name}
                      </div>
                    )}
                  </div>
                </div>

                <div className="rounded-md border border-amber-200 bg-amber-50/70 p-2.5 space-y-2">
                  <label className="flex items-center gap-2 text-xs font-medium text-amber-950 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={licForm.renewal_status === 'IN_RENEWAL'}
                      onChange={(e) =>
                        setLicForm({
                          ...licForm,
                          renewal_status: e.target.checked ? 'IN_RENEWAL' : 'NONE',
                          grace_until: e.target.checked ? licForm.grace_until : '',
                          renewal_ref_no: e.target.checked ? licForm.renewal_ref_no : '',
                        })
                      }
                    />
                    Sedang Proses Perpanjangan OSS / DPMPTSP (Aktifkan Masa Tenggang Sementara)
                  </label>
                  {licForm.renewal_status === 'IN_RENEWAL' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <Label htmlFor="lic_grace_until" className="text-xs">
                          Masa Tenggang Transaksi s.d. *
                        </Label>
                        <Input
                          id="lic_grace_until"
                          type="date"
                          required
                          className="h-8 text-xs bg-white mt-1"
                          value={licForm.grace_until}
                          onChange={(e) => setLicForm({ ...licForm, grace_until: e.target.value })}
                        />
                      </div>
                      <div>
                        <Label htmlFor="lic_renewal_ref" className="text-xs">
                          No. Resi OSS / Surat Keterangan Dinkes
                        </Label>
                        <Input
                          id="lic_renewal_ref"
                          className="h-8 text-xs bg-white mt-1"
                          placeholder="e.g. OSS-NIB-2026-00912"
                          value={licForm.renewal_ref_no}
                          onChange={(e) => setLicForm({ ...licForm, renewal_ref_no: e.target.value })}
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <Label htmlFor="lic_notes" className="text-xs">
                    Catatan (Opsional)
                  </Label>
                  <Input
                    id="lic_notes"
                    className="h-8 text-xs bg-white"
                    placeholder="Keterangan tambahan"
                    value={licForm.notes}
                    onChange={(e) => setLicForm({ ...licForm, notes: e.target.value })}
                  />
                </div>

                <div className="flex justify-end gap-2">
                  {editingLicenseId && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setEditingLicenseId(null)
                        setLicForm({
                          license_type:
                            activeLicenseContact.type === 'SUPPLIER' ? 'IZIN_PBF' : 'IZIN_OP_KLINIK',
                          license_number: '',
                          issued_date: '',
                          expiry_date: '',
                          renewal_status: 'NONE',
                          renewal_ref_no: '',
                          grace_until: '',
                          attachment_name: '',
                          attachment_data: '',
                          notes: '',
                        })
                      }}
                    >
                      Batal Edit
                    </Button>
                  )}
                  {!canManageLicenses && (
                    <span className="text-[11px] text-amber-700 mr-auto self-center">
                      Hanya Admin / APJ yang berwenang menyimpan perubahan izin.
                    </span>
                  )}
                  <Button type="submit" size="sm" disabled={savingLicense || !canManageLicenses}>
                    {savingLicense
                      ? 'Menyimpan...'
                      : editingLicenseId
                      ? 'Update Izin'
                      : 'Simpan Izin'}
                  </Button>
                </div>
              </form>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setLicenseContactId(null)}>
                  Tutup
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
