'use client'

import React, { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import * as XLSX from 'xlsx'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import Code128Barcode from '@/components/code128-barcode'
import SearchableSelect from '@/components/searchable-select'
import {
  createPurchaseOrder,
  updatePurchaseOrder,
  approvePurchaseOrder,
  rejectPurchaseOrder,
  closePurchaseOrder,
  validatePOImportRows,
  bulkImportPurchaseOrders,
  type POImportRow,
} from '@/lib/actions'
import {
  type ImportValidationSummary,
  type QuarantinedRow,
} from '@/lib/import-types'
import {
  PO_TYPE_OPTIONS,
  getPOTypeMeta,
  getItemPOType,
  getPOGroupKey,
  getEffectivePOStatus,
  getEffectivePOStatusLabel,
  evaluateLicenseStatus,
  getLicenseTypeLabel,
  DEFAULT_WAREHOUSE_CONFIG,
  type POType,
  type WarehouseConfigDTO,
  type ContactLicenseDTO,
} from '@/lib/cdob-types'
import {
  ImportPreviewQuarantineBanner,
  ImportQuarantineResultPanel,
} from '@/components/import-quarantine-panel'
import ViewTabs, { type ViewMode } from '@/components/view-tabs'
import { exportSheetWithHeaders } from '@/lib/excel-export'
import { measureDomPrintPages, type MeasuredPrintPage } from '@/lib/print-pagination'
import { PageSizeSelect, TablePaginationFooter, usePagination } from '@/components/table-pagination'
import {
  Plus,
  Search,
  Eye,
  Pencil,
  Trash2,
  Download,
  Upload,
  Printer,
  FileSpreadsheet,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react'
import { format } from 'date-fns'

interface MasterItemSimple {
  id: number
  item_code: string
  item_name: string
  category?: string
  drug_class?: string
  uom: string
  default_zone_code: string
  cost_price?: number
  sale_price?: number
}

interface SupplierOption {
  id: number
  contact_code: string
  name: string
  address?: string | null
  phone?: string | null
  pic_name?: string | null
  licenses?: ContactLicenseDTO[]
}

interface POSPRecord {
  id: number
  po_id: number
  sp_number: string
  sp_type: string
}

interface POItemWithDetail {
  id: number
  po_id: number
  sp_id?: number | null
  item_id: number
  qty_ordered: number
  qty_received: number
  unit_price?: number
  item: MasterItemSimple
  sp?: POSPRecord | null
}

interface POWithDetails {
  id: number
  contact_id?: number | null
  po_number: string
  po_type?: string
  vendor_name: string
  order_date: Date
  expected_date?: Date | null
  payment_terms?: string | null
  status: string
  approval_status?: string
  approved_by?: string | null
  notes: string | null
  sps?: POSPRecord[]
  items: POItemWithDetail[]
}

interface PrintableSPGroup {
  key: string
  sp_id?: number
  sp_number: string
  sp_type: POType
  items: POItemWithDetail[]
}

function resolvePOSPGroups(po: POWithDetails): PrintableSPGroup[] {
  if (po.sps && po.sps.length > 0) {
    const groups = po.sps
      .map((sp) => ({
        key: String(sp.id),
        sp_id: sp.id,
        sp_number: sp.sp_number,
        sp_type: (PO_TYPE_OPTIONS.some((o) => o.value === sp.sp_type) ? sp.sp_type : 'REGULER') as POType,
        items: po.items.filter((it) => it.sp_id === sp.id),
      }))
      .filter((g) => g.items.length > 0)
    if (groups.length > 0) return groups
  }
  const fallbackType = (
    PO_TYPE_OPTIONS.some((o) => o.value === po.po_type) ? po.po_type : 'REGULER'
  ) as POType
  return [
    {
      key: `legacy-${po.id}`,
      sp_number: po.po_number,
      sp_type: fallbackType,
      items: po.items,
    },
  ]
}

export default function POClient({
  initialPOs,
  masterItems,
  suppliers = [],
  allSuppliers = [],
  warehouseConfig = DEFAULT_WAREHOUSE_CONFIG,
  canCreate = true,
  canEdit = true,
  canApprove = false,
  canClose = true,
  canOverrideLicense = false,
}: {
  initialPOs: POWithDetails[]
  masterItems: MasterItemSimple[]
  suppliers?: SupplierOption[]
  allSuppliers?: SupplierOption[]
  warehouseConfig?: WarehouseConfigDTO
  canCreate?: boolean
  canEdit?: boolean
  canApprove?: boolean
  canClose?: boolean
  canOverrideLicense?: boolean
}) {
  const router = useRouter()
  const [pos, setPos] = useState<POWithDetails[]>(initialPOs)
  useEffect(() => {
    setPos(initialPOs)
  }, [initialPOs])
  const [approvingId, setApprovingId] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const [poTypeFilter, setPoTypeFilter] = useState<'ALL' | POType>('ALL')
  const [view, setView] = useState<ViewMode>('active')
  const nowDate = new Date()
  const defaultHistoryFrom = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-01`
  const defaultHistoryTo = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(
    nowDate.getDate()
  ).padStart(2, '0')}`
  const [historyFrom, setHistoryFrom] = useState(defaultHistoryFrom)
  const [historyTo, setHistoryTo] = useState(defaultHistoryTo)
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'ALL' | 'COMPLETED' | 'CLOSED' | 'REJECTED'>('ALL')
  const [selectedPO, setSelectedPO] = useState<POWithDetails | null>(null)
  const [editingPO, setEditingPO] = useState<POWithDetails | null>(null)
  const [openCreateModal, setOpenCreateModal] = useState(false)
  const [openUploadModal, setOpenUploadModal] = useState(false)
  const [openDetailModal, setOpenDetailModal] = useState(false)
  const [printPO, setPrintPO] = useState<POWithDetails | null>(null)
  const [printSPId, setPrintSPId] = useState<number | null>(null)
  const [poPrintTriggerId, setPoPrintTriggerId] = useState(0)
  const [measuredPoPages, setMeasuredPoPages] = useState<Record<string, MeasuredPrintPage<POItemWithDetail>[]> | null>(null)
  const poMeasureRef = useRef<HTMLDivElement | null>(null)
  const poHeightProbeRef = useRef<HTMLDivElement | null>(null)
  const [rejectTarget, setRejectTarget] = useState<POWithDetails | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [rejectSaving, setRejectSaving] = useState(false)
  const [printTimestamp, setPrintTimestamp] = useState('')

  // PO form state (Jenis SP otomatis ditentukan dari Master Item)
  const [poNumber, setPoNumber] = useState('')
  const [orderDate, setOrderDate] = useState('')
  const [expectedDate, setExpectedDate] = useState('')
  const [paymentTerms, setPaymentTerms] = useState('')
  const [vendorName, setVendorName] = useState('')
  const [notes, setNotes] = useState('')
  const firstDefaultItem = masterItems[0]
  const firstDefaultItemId = firstDefaultItem?.id || 0
  const [poItems, setPoItems] = useState<
    { item_id: number; qty_ordered: number; unit_price: number; qty_received?: number }[]
  >([
    {
      item_id: firstDefaultItemId,
      qty_ordered: 100,
      unit_price: Number(firstDefaultItem?.sale_price || 0),
      qty_received: 0,
    },
  ])

  // Excel upload state
  const [uploadRows, setUploadRows] = useState<POImportRow[]>([])
  const [uploadFileName, setUploadFileName] = useState('')
  const [uploadValidation, setUploadValidation] = useState<ImportValidationSummary | null>(null)
  const [quarantinedResult, setQuarantinedResult] = useState<{
    processedCount: number
    rows: QuarantinedRow[]
  } | null>(null)
  const [isValidatingUpload, setIsValidatingUpload] = useState(false)

  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)
  const [blockedVendorId, setBlockedVendorId] = useState<number | null>(null)
  const [poOverrideEnabled, setPoOverrideEnabled] = useState(false)
  const [poOverrideReason, setPoOverrideReason] = useState('')

  // Detail PO Close PO state
  const [closeModalOpen, setCloseModalOpen] = useState(false)
  const [closeReason, setCloseReason] = useState('')
  const [closingPO, setClosingPO] = useState(false)

  const extraEditingItems = (editingPO?.items || [])
    .map((pi) => pi.item)
    .filter((it) => !masterItems.some((m) => m.id === it.id))
  const createModalItems = [...masterItems, ...extraEditingItems]
  const itemLookupMap = new Map(createModalItems.map((m) => [m.id, m]))

  // Live preview pecahan SP otomatis berdasarkan klasifikasi Master Item
  const autoSplitPreview = (() => {
    const groups = new Map<
      string,
      { groupKey: string; spType: POType; itemNames: string[]; skuCount: number; existingSpNo?: string }
    >()
    const seenIds = new Set<number>()
    for (const row of poItems) {
      if (!row.item_id || seenIds.has(row.item_id)) continue
      const item = itemLookupMap.get(row.item_id)
      if (!item) continue
      seenIds.add(row.item_id)
      const { groupKey, spType } = getPOGroupKey(item)
      const existingSP = editingPO?.sps?.find((sp) =>
        sp.sp_type === 'NARKOTIKA'
          ? editingPO.items.some((pi) => pi.sp_id === sp.id && pi.item_id === item.id)
          : sp.sp_type === spType
      )
      const prev = groups.get(groupKey)
      if (prev) {
        prev.itemNames.push(item.item_name)
        prev.skuCount += 1
      } else {
        groups.set(groupKey, {
          groupKey,
          spType,
          itemNames: [item.item_name],
          skuCount: 1,
          existingSpNo: existingSP?.sp_number,
        })
      }
    }
    return Array.from(groups.values())
  })()

  const isEditingReceivedPO = Boolean(
    editingPO &&
      (editingPO.status === 'PARTIAL' || editingPO.items.some((it) => it.qty_received > 0))
  )

  const resetPOForm = () => {
    setEditingPO(null)
    setPoNumber('')
    setOrderDate('')
    setExpectedDate('')
    setPaymentTerms('')
    setVendorName('')
    setNotes('')
    setPoItems([
      {
        item_id: firstDefaultItemId,
        qty_ordered: 100,
        unit_price: Number(firstDefaultItem?.sale_price || 0),
        qty_received: 0,
      },
    ])
  }

  const openEditPOModal = (po: POWithDetails) => {
    setErrorMsg(null)
    setSuccessMsg(null)
    setEditingPO(po)
    setPoNumber(po.po_number)
    setOrderDate(format(new Date(po.order_date), 'yyyy-MM-dd'))
    setExpectedDate(po.expected_date ? format(new Date(po.expected_date), 'yyyy-MM-dd') : '')
    setPaymentTerms(po.payment_terms || '')
    setVendorName(po.vendor_name)
    setNotes(po.notes || '')
    setPoItems(
      po.items.map((it) => ({
        item_id: it.item_id,
        qty_ordered: it.qty_ordered,
        unit_price: Number(it.unit_price || it.item.sale_price || 0),
        qty_received: it.qty_received,
      }))
    )
    setOpenCreateModal(true)
  }

  const matchedCreateVendor = (allSuppliers.length > 0 ? allSuppliers : suppliers).find(
    (s) => s.name.trim().toLowerCase() === vendorName.trim().toLowerCase()
  )
  const createVendorLicenseAlerts = (matchedCreateVendor?.licenses || [])
    .map((l) => ({
      ...l,
      eval: evaluateLicenseStatus(l.expiry_date, warehouseConfig.license_alert_days),
    }))
    .filter((l) => l.eval.status !== 'VALID')

  const handleAddItemRow = () => {
    const defaultItem = createModalItems[0]
    setPoItems([
      ...poItems,
      {
        item_id: defaultItem?.id || 0,
        qty_ordered: 50,
        unit_price: Number(defaultItem?.sale_price || 0),
        qty_received: 0,
      },
    ])
  }

  const handleRemoveItemRow = (index: number) => {
    if ((poItems[index]?.qty_received || 0) > 0) return
    if (poItems.length > 1) {
      setPoItems(poItems.filter((_, i) => i !== index))
    }
  }

  const handleItemChange = (index: number, itemId: number) => {
    if ((poItems[index]?.qty_received || 0) > 0) return
    const matched = createModalItems.find((m) => m.id === itemId) || masterItems.find((m) => m.id === itemId)
    const updated = [...poItems]
    updated[index].item_id = itemId
    updated[index].unit_price = Number(matched?.sale_price || 0)
    setPoItems(updated)
  }

  const handleQtyChange = (index: number, qty: number) => {
    const updated = [...poItems]
    updated[index].qty_ordered = qty
    setPoItems(updated)
  }

  const handlePriceChange = (index: number, price: number) => {
    const updated = [...poItems]
    updated[index].unit_price = price
    setPoItems(updated)
  }

  const handleCreatePO = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setErrorMsg(null)
    setSuccessMsg(null)

    const payload = {
      po_number: poNumber.trim() || undefined,
      vendor_name: vendorName,
      order_date: orderDate || undefined,
      expected_date: expectedDate || undefined,
      payment_terms: paymentTerms || undefined,
      notes,
      license_override:
        canOverrideLicense && poOverrideEnabled
          ? { enabled: true, reason: poOverrideReason }
          : undefined,
      items: poItems.map(({ item_id, qty_ordered, unit_price }) => ({
        item_id,
        qty_ordered,
        unit_price,
      })),
    }

    const res = editingPO
      ? await updatePurchaseOrder({ id: editingPO.id, ...payload })
      : await createPurchaseOrder(payload)

    if (res.success && res.data) {
      const spList = (res.data as { sps?: { sp_number: string }[] }).sps || []
      const spText = spList.length > 0 ? ` (${spList.length} SP: ${spList.map((s) => s.sp_number).join(', ')})` : ''
      setSuccessMsg(
        editingPO
          ? `PO ${res.data.po_number}${spText} berhasil diperbarui!`
          : `PO ${res.data.po_number}${spText} berhasil dibuat!`
      )
      setBlockedVendorId(null)
      setPoOverrideEnabled(false)
      setPoOverrideReason('')
      setOpenCreateModal(false)
      resetPOForm()
      router.refresh()
    } else {
      setErrorMsg(
        res.error || (editingPO ? 'Gagal memperbarui Purchase Order' : 'Gagal membuat Purchase Order')
      )
      const bvId = (res as { blockedContactId?: number }).blockedContactId
      setBlockedVendorId(bvId ?? null)
    }
    setLoading(false)
  }

  const downloadPOTemplate = () => {
    const todayStr = format(new Date(), 'yyyy-MM-dd')
    const sampleRows = [
      {
        po_number: 'PO/EXT/2026/001',
        jenis_sp: 'REGULER',
        vendor_name: suppliers[0]?.name || 'PT Pharma Distributor Utama',
        order_date: todayStr,
        notes: 'Restok rutin Cold Chain',
        item_code: masterItems[0]?.item_code || 'ITM-001',
        qty_ordered: 100,
        unit_price: Number(masterItems[0]?.sale_price || 50000),
      },
      {
        po_number: 'PO/EXT/2026/001',
        jenis_sp: 'REGULER',
        vendor_name: suppliers[0]?.name || 'PT Pharma Distributor Utama',
        order_date: todayStr,
        notes: 'Restok rutin Cold Chain',
        item_code: masterItems[1]?.item_code || masterItems[0]?.item_code || 'ITM-002',
        qty_ordered: 50,
        unit_price: Number(masterItems[1]?.sale_price || masterItems[0]?.sale_price || 75000),
      },
      {
        po_number: 'PO/EXT/2026/002',
        jenis_sp: 'PREKURSOR',
        vendor_name: suppliers[1]?.name || suppliers[0]?.name || 'PT Kimia Farma Trading',
        order_date: todayStr,
        notes: 'Pesanan Urgent IGD',
        item_code: masterItems[2]?.item_code || masterItems[0]?.item_code || 'ITM-003',
        qty_ordered: 200,
        unit_price: Number(masterItems[2]?.sale_price || masterItems[0]?.sale_price || 100000),
      },
    ]
    const ws = XLSX.utils.json_to_sheet(sampleRows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Purchase_Orders')
    XLSX.writeFile(wb, 'template_purchase_order.xlsx')
  }

  const parseExcelFile = (file: File, onParsed: (rows: POImportRow[]) => Promise<void> | void) => {
    const reader = new FileReader()
    reader.onload = async (evt) => {
      try {
        const bstr = evt.target?.result
        const wb = XLSX.read(bstr, { type: 'binary' })
        const ws = wb.Sheets[wb.SheetNames[0]]
        const raw = XLSX.utils.sheet_to_json<POImportRow>(ws)
        const data = JSON.parse(JSON.stringify(raw)) as POImportRow[]
        await onParsed(data)
      } catch {
        setIsValidatingUpload(false)
        setErrorMsg('Gagal membaca file Excel. Pastikan format file valid (.xlsx).')
      }
    }
    reader.readAsBinaryString(file)
  }

  const formatExcelPreviewDate = (raw: unknown) => {
    if (raw === null || raw === undefined || raw === '') return 'Hari Ini'
    if (typeof raw === 'number' && raw >= 20000 && raw <= 80000) {
      return new Date(Math.round((raw - 25569) * 86400 * 1000)).toISOString().slice(0, 10)
    }
    return String(raw).trim()
  }

  const handleBulkFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadFileName(file.name)
    setErrorMsg(null)
    setUploadValidation(null)
    parseExcelFile(file, async (rows) => {
      setUploadRows(rows)
      if (rows.length > 0) {
        setIsValidatingUpload(true)
        const validation = await validatePOImportRows(rows as unknown as Record<string, unknown>[])
        setUploadValidation(validation)
        setIsValidatingUpload(false)
      }
    })
    e.target.value = ''
  }

  const handleModalFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setErrorMsg(null)
    parseExcelFile(file, (rows) => {
      const codeItemMap = new Map(masterItems.map((m) => [m.item_code.toUpperCase(), m]))
      const seenCodes = new Set<string>()
      const newLines: { item_id: number; qty_ordered: number; unit_price: number; qty_received?: number }[] = []
      const quarantinedModal: string[] = []
      const receivedMap = new Map<number, { item_id: number; qty_ordered: number; unit_price: number; qty_received: number }>()
      for (const existingRow of poItems) {
        if ((existingRow.qty_received || 0) > 0) {
          receivedMap.set(existingRow.item_id, {
            item_id: existingRow.item_id,
            qty_ordered: existingRow.qty_ordered,
            unit_price: existingRow.unit_price,
            qty_received: existingRow.qty_received || 0,
          })
        }
      }

      for (const r of rows) {
        const code = (r.item_code || '').toString().trim().toUpperCase()
        const qty = Number(r.qty_ordered ?? r.qty ?? 0)
        const matchedItem = codeItemMap.get(code)
        const id = matchedItem?.id
        if (!code || !id || qty <= 0) {
          if (code) quarantinedModal.push(`${code} (tidak valid / tidak ada di Master Item)`)
        } else if (seenCodes.has(code)) {
          quarantinedModal.push(`${code} (duplikat di file)`)
        } else {
          seenCodes.add(code)
          const rawPrice = Number((r as Record<string, unknown>).unit_price ?? (r as Record<string, unknown>).harga ?? 0)
          const unitPrice = rawPrice > 0 ? rawPrice : Number(matchedItem?.sale_price || 0)
          const prevRec = receivedMap.get(id)
          newLines.push({
            item_id: id,
            qty_ordered: prevRec ? Math.max(prevRec.qty_received, qty) : qty,
            unit_price: unitPrice,
            qty_received: prevRec?.qty_received || 0,
          })
          if (prevRec) receivedMap.delete(id)
        }
        const rowPO = (r.po_number ?? r.no_po ?? '').toString().trim()
        if (!isEditingReceivedPO && !poNumber && rowPO) setPoNumber(rowPO)
        const rowVendor = (r.vendor_name ?? r.supplier ?? r.vendor ?? '').toString().trim()
        if (!isEditingReceivedPO && !vendorName && rowVendor) setVendorName(rowVendor)
        const rowNotes = (r.notes ?? r.catatan ?? '').toString().trim()
        if (!notes && rowNotes) setNotes(rowNotes)
        const rowDate = r.order_date ?? r.tanggal
        if (!orderDate && rowDate !== undefined && rowDate !== '') {
          const formatted = formatExcelPreviewDate(rowDate)
          if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) {
            setOrderDate(formatted)
          }
        }
      }
      if (newLines.length > 0) {
        const preservedReceived = Array.from(receivedMap.values())
        setPoItems([...preservedReceived, ...newLines])
        if (quarantinedModal.length > 0) {
          setErrorMsg(
            `${quarantinedModal.length} baris duplikat/tidak valid dikarantina (dilewati): ${quarantinedModal.join(', ')}. ${newLines.length} item valid tetap dimuat.`
          )
        }
      } else {
        setErrorMsg('Tidak ditemukan item_code yang sesuai Master Item pada file Excel tersebut.')
      }
    })
    e.target.value = ''
  }

  const handleExecuteBulkImport = async () => {
    if (uploadRows.length === 0) return
    setLoading(true)
    setErrorMsg(null)
    setSuccessMsg(null)

    const res = await bulkImportPurchaseOrders(uploadRows)
    if (res.success) {
      const importedCount = res.count ?? 0
      const qCount = res.quarantinedCount ?? 0
      if (importedCount > 0 && qCount > 0) {
        setSuccessMsg(
          `Berhasil mengimpor ${importedCount} Purchase Order (${res.processedRows ?? importedCount} baris); ${qCount} baris duplikat/sudah ada/tidak valid dikarantina.`
        )
      } else if (importedCount === 0 && qCount > 0) {
        setErrorMsg(
          `Semua ${qCount} baris PO dikarantina (sudah ada/duplikat/tidak valid). Tidak ada PO baru dibuat.`
        )
      } else {
        setSuccessMsg(`Berhasil mengimpor ${importedCount} Purchase Order dari Excel!`)
      }

      if (res.quarantined && res.quarantined.length > 0) {
        setQuarantinedResult({
          processedCount: res.processedRows ?? 0,
          rows: res.quarantined,
        })
      } else {
        setQuarantinedResult(null)
      }

      setOpenUploadModal(false)
      setUploadRows([])
      setUploadValidation(null)
      setUploadFileName('')
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal mengimpor file Purchase Order')
    }
    setLoading(false)
  }

  const handlePrintPO = (po: POWithDetails, spId: number | null = null) => {
    setPrintTimestamp(format(new Date(), 'dd-MMM-yy HH:mm'))
    setPrintSPId(spId)
    setPrintPO(po)
    setMeasuredPoPages(null)
    setPoPrintTriggerId((c) => c + 1)
  }

  useEffect(() => {
    if (!printPO || poPrintTriggerId === 0) return
    let raf1 = 0
    let raf2 = 0
    let timer: ReturnType<typeof setTimeout> | null = null

    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const allGroups = resolvePOSPGroups(printPO)
        const sheetsToMeasure =
          printSPId != null ? allGroups.filter((g) => g.sp_id === printSPId) : allGroups
        const next: Record<string, MeasuredPrintPage<POItemWithDetail>[]> = {}
        sheetsToMeasure.forEach((sheet, idx) => {
          next[sheet.key] = measureDomPrintPages(
            poMeasureRef.current,
            poHeightProbeRef.current,
            idx,
            sheet.items
          )
        })
        setMeasuredPoPages(next)
        timer = setTimeout(() => window.print(), 80)
      })
    })

    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
      if (timer) clearTimeout(timer)
    }
  }, [printPO, printSPId, poPrintTriggerId])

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

  const isPODone = (status: string) => status === 'COMPLETED' || status === 'CLOSED'
  const activeCount = pos.filter((p) => !isPODone(p.status)).length
  const historyCount = pos.filter((p) => {
    if (!isPODone(p.status)) return false
    const orderDay = format(new Date(p.order_date), 'yyyy-MM-dd')
    if (historyFrom && orderDay < historyFrom) return false
    if (historyTo && orderDay > historyTo) return false
    return true
  }).length

  const filteredPOs = pos.filter((p) => {
    const inView = view === 'history' ? isPODone(p.status) : !isPODone(p.status)
    if (!inView) return false
    const spGroups = resolvePOSPGroups(p)
    const effStatus = getEffectivePOStatus(p)
    if (poTypeFilter !== 'ALL') {
      const hasMatchingSP = spGroups.some((g) => g.sp_type === poTypeFilter)
      if (!hasMatchingSP) return false
    }
    if (view === 'history') {
      if (historyStatusFilter !== 'ALL' && effStatus !== historyStatusFilter) return false
      const orderDay = format(new Date(p.order_date), 'yyyy-MM-dd')
      if (historyFrom && orderDay < historyFrom) return false
      if (historyTo && orderDay > historyTo) return false
    }
    if (search.trim()) {
      const q = search.toLowerCase()
      const hit =
        p.po_number.toLowerCase().includes(q) ||
        p.vendor_name.toLowerCase().includes(q) ||
        effStatus.toLowerCase().includes(q) ||
        getEffectivePOStatusLabel(effStatus).toLowerCase().includes(q) ||
        spGroups.some(
          (g) =>
            g.sp_number.toLowerCase().includes(q) ||
            getPOTypeMeta(g.sp_type).shortLabel.toLowerCase().includes(q)
        )
      if (!hit) return false
    }
    return true
  })

  const poPag = usePagination(filteredPOs, 10)

  const getStatusBadge = (po: { status: string; approval_status?: string | null }) => {
    const eff = getEffectivePOStatus(po)
    if (eff === 'PENDING_APPROVAL') return <Badge variant="warning">Menunggu Approval</Badge>
    if (eff === 'REJECTED') return <Badge variant="danger">REJECTED</Badge>
    if (eff === 'COMPLETED') return <Badge variant="success">COMPLETED</Badge>
    if (eff === 'CLOSED') return <Badge variant="secondary">CLOSED</Badge>
    if (eff === 'PARTIAL') return <Badge variant="warning">PARTIAL</Badge>
    return <Badge variant="default">OPEN</Badge>
  }

  const handleClosePO = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedPO) return
    setClosingPO(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    const targetId = selectedPO.id
    const targetNo = selectedPO.po_number
    const prevSnapshot = pos
    setPos((curr) => curr.map((p) => (p.id === targetId ? { ...p, status: 'CLOSED' } : p)))
    const res = await closePurchaseOrder(targetId, closeReason)
    setClosingPO(false)
    if (!res.success) {
      setPos(prevSnapshot)
      setErrorMsg(res.error || 'Gagal menutup PO')
      return
    }
    setCloseModalOpen(false)
    setCloseReason('')
    setOpenDetailModal(false)
    setSuccessMsg(`PO ${targetNo} berhasil di-close.`)
    router.refresh()
  }

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto print:p-0 print:space-y-0 print:max-w-none">
      <div className="no-print flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Purchase Orders (Pesanan Pembelian)
          </h1>
          <p className="text-sm text-slate-500">
            Buat PO manual (dengan nomor PO dari sistem eksternal atau otomatis), upload massal via Excel, dan cetak PO aktif.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canCreate && (
            <Button
              variant="outline"
              onClick={() => {
                setErrorMsg(null)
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
          )}
          <Button
            variant="outline"
            onClick={() => {
              const rows = filteredPOs.flatMap((po) =>
                po.items.map((pi) => ({
                  ContactName: po.vendor_name,
                  PONumber: po.po_number,
                  OrderDate: format(new Date(po.order_date), 'yyyy-MM-dd'),
                  Status: getEffectivePOStatusLabel(getEffectivePOStatus(po)),
                  ItemCode: pi.item.item_code,
                  Description: pi.item.item_name,
                  QtyOrdered: pi.qty_ordered,
                  QtyReceived: pi.qty_received,
                  UnitAmount: pi.unit_price ?? pi.item.cost_price ?? 0,
                }))
              )
              exportSheetWithHeaders(
                rows,
                ['ContactName', 'PONumber', 'OrderDate', 'Status', 'ItemCode', 'Description', 'QtyOrdered', 'QtyReceived', 'UnitAmount'],
                'Purchase_Orders',
                'purchase_orders',
                view
              )
            }}
            className="flex items-center gap-2 text-xs"
          >
            <Download className="h-4 w-4" /> Export Excel
          </Button>
          {canCreate && (
            <Button
              onClick={() => {
                setErrorMsg(null)
                resetPOForm()
                setOpenCreateModal(true)
              }}
              className="flex items-center gap-2"
            >
              <Plus className="h-4 w-4" /> Buat PO Baru
            </Button>
          )}
        </div>
      </div>

      {successMsg && (
        <div className="no-print p-3 bg-emerald-50 text-emerald-800 rounded-md border border-emerald-200 text-sm flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" /> {successMsg}
        </div>
      )}

      {errorMsg && (
        <div className="no-print p-3 bg-rose-50 text-rose-800 rounded-md border border-rose-200 text-sm flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-rose-600" /> {errorMsg}
        </div>
      )}

      {quarantinedResult && (
        <ImportQuarantineResultPanel
          entity="purchase_orders"
          title="Karantina Upload Purchase Order"
          processedCount={quarantinedResult.processedCount}
          quarantined={quarantinedResult.rows}
          exportPrefix="upload_po"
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

      <div className="no-print flex flex-wrap items-center gap-3">
        <div className="relative w-72">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Cari No. PO, No. SP, vendor, status..."
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          aria-label="Filter Jenis SP"
          className="border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-10"
          value={poTypeFilter}
          onChange={(e) => setPoTypeFilter(e.target.value as 'ALL' | POType)}
        >
          <option value="ALL">Semua Jenis SP</option>
          {PO_TYPE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.shortLabel}
            </option>
          ))}
        </select>
        {view === 'history' && (
          <>
            <select
              aria-label="Filter Status Riwayat PO"
              className="border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-10"
              value={historyStatusFilter}
              onChange={(e) =>
                setHistoryStatusFilter(e.target.value as 'ALL' | 'COMPLETED' | 'CLOSED' | 'REJECTED')
              }
            >
              <option value="ALL">Semua Status (Completed, Closed &amp; Rejected)</option>
              <option value="COMPLETED">COMPLETED</option>
              <option value="CLOSED">CLOSED</option>
              <option value="REJECTED">REJECTED</option>
            </select>
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-slate-500">Dari</span>
              <input
                type="date"
                aria-label="Riwayat Dari Tanggal"
                value={historyFrom}
                onChange={(e) => setHistoryFrom(e.target.value)}
                className="h-10 rounded-md border border-slate-300 bg-white px-2 text-xs"
              />
              <span className="text-slate-500">s.d.</span>
              <input
                type="date"
                aria-label="Riwayat Sampai Tanggal"
                value={historyTo}
                onChange={(e) => setHistoryTo(e.target.value)}
                className="h-10 rounded-md border border-slate-300 bg-white px-2 text-xs"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-10 text-xs"
                onClick={() => {
                  setHistoryFrom(defaultHistoryFrom)
                  setHistoryTo(defaultHistoryTo)
                }}
              >
                Bulan Berjalan
              </Button>
              {(historyFrom || historyTo) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-10 text-xs"
                  onClick={() => {
                    setHistoryFrom('')
                    setHistoryTo('')
                  }}
                >
                  Semua Tanggal
                </Button>
              )}
            </div>
          </>
        )}
      </div>

      <div className="no-print">
        <ViewTabs
          value={view}
          onChange={setView}
          activeCount={activeCount}
          historyCount={historyCount}
          activeLabel="Active (Open / Partial)"
          historyLabel="History (Completed)"
        />
      </div>

      <Card className="no-print">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base">Daftar Purchase Order ({filteredPOs.length})</CardTitle>
          <PageSizeSelect id="po-page-size" value={poPag.pageSize} onChange={poPag.setPageSize} />
        </CardHeader>
        <CardContent>
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nomor PO</TableHead>
                  <TableHead>Jenis SP</TableHead>
                  <TableHead>Vendor &amp; Catatan</TableHead>
                  <TableHead>Tanggal Order</TableHead>
                  <TableHead className="text-center">Total Item</TableHead>
                  <TableHead className="text-right">Total Nilai</TableHead>
                  <TableHead className="text-center">Status</TableHead>
                  <TableHead className="text-center">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {poPag.paginatedItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-6 text-slate-400">
                      Belum ada Purchase Order
                    </TableCell>
                  </TableRow>
                ) : (
                  poPag.paginatedItems.map((po) => {
                    const poTotalValue = po.items.reduce(
                      (sum, it) => sum + it.qty_ordered * Number(it.unit_price || 0),
                      0
                    )
                    const spGroups = resolvePOSPGroups(po)
                    const effStatus = getEffectivePOStatus(po)
                    const canPrintPO = effStatus !== 'PENDING_APPROVAL' && effStatus !== 'REJECTED'
                    return (
                    <TableRow key={po.id}>
                      <TableCell className="font-mono">
                        <div className="font-bold text-blue-600">{po.po_number}</div>
                        {po.sps && po.sps.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {po.sps.map((sp) => (
                              <span
                                key={sp.id}
                                className="inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600"
                              >
                                {sp.sp_number}
                              </span>
                            ))}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {Array.from(new Set(spGroups.map((g) => g.sp_type))).map((st) => (
                            <Badge
                              key={st}
                              variant={st !== 'REGULER' ? 'warning' : 'outline'}
                              className="text-[10px] whitespace-nowrap"
                            >
                              {getPOTypeMeta(st).shortLabel}
                            </Badge>
                          ))}
                          {spGroups.length > 1 && (
                            <Badge variant="secondary" className="text-[10px] whitespace-nowrap">
                              {spGroups.length} SP
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="max-w-[260px]">
                        <div className="font-medium text-slate-900">{po.vendor_name}</div>
                        {po.notes && (
                          <div className="text-[11px] text-slate-500 mt-0.5 whitespace-normal break-words leading-snug">
                            Catatan: {po.notes}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-slate-500">
                        <div>{format(new Date(po.order_date), 'dd/MM/yyyy')}</div>
                        {po.expected_date && (
                          <div
                            className={`text-[10px] ${
                              !isPODone(po.status) && new Date(po.expected_date) < new Date()
                                ? 'text-rose-600 font-semibold'
                                : 'text-slate-400'
                            }`}
                          >
                            ETA {format(new Date(po.expected_date), 'dd/MM/yyyy')}
                            {!isPODone(po.status) && new Date(po.expected_date) < new Date()
                              ? ' (Overdue)'
                              : ''}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-center font-mono text-sm">
                        {po.items.length} SKU
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-semibold text-slate-800 whitespace-nowrap">
                        Rp {poTotalValue.toLocaleString('id-ID')}
                      </TableCell>
                      <TableCell className="text-center">
                        <div>{getStatusBadge(po)}</div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col items-center gap-1 whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setSelectedPO(po)
                                setOpenDetailModal(true)
                              }}
                              className="h-7 gap-1 text-xs"
                            >
                              <Eye className="h-3.5 w-3.5" /> Detail
                            </Button>
                            {!isPODone(po.status) && canEdit && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => openEditPOModal(po)}
                                className="h-7 gap-1 text-xs"
                              >
                                <Pencil className="h-3.5 w-3.5" /> Edit
                              </Button>
                            )}
                            {canPrintPO && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handlePrintPO(po)}
                                className="h-7 gap-1 text-xs"
                              >
                                <Printer className="h-3.5 w-3.5" /> Print
                              </Button>
                            )}
                          </div>
                          {po.approval_status === 'PENDING_APPROVAL' && canApprove && (
                            <div className="flex items-center justify-center gap-1.5">
                              <Button
                                size="sm"
                                disabled={approvingId === po.id}
                                onClick={async () => {
                                  const prevSnapshot = pos
                                  setApprovingId(po.id)
                                  setErrorMsg(null)
                                  setSuccessMsg(null)
                                  setPos((curr) =>
                                    curr.map((item) =>
                                      item.id === po.id
                                        ? { ...item, approval_status: 'APPROVED' }
                                        : item
                                    )
                                  )
                                  const res = await approvePurchaseOrder(po.id)
                                  setApprovingId(null)
                                  if (res.success) {
                                    setSuccessMsg(`PO ${po.po_number} berhasil disetujui.`)
                                    router.refresh()
                                  } else {
                                    setPos(prevSnapshot)
                                    setErrorMsg(res.error || 'Gagal menyetujui PO')
                                  }
                                }}
                                className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                              >
                                {approvingId === po.id ? 'Menyetujui...' : 'Approve'}
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  setRejectTarget(po)
                                  setRejectReason('')
                                }}
                                className="h-7 text-xs text-rose-600 border-rose-200 hover:bg-rose-50"
                              >
                                Tolak
                              </Button>
                            </div>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>
          <TablePaginationFooter
            totalItems={poPag.totalItems}
            pageSize={poPag.pageSize}
            currentPage={poPag.currentPage}
            onPageChange={poPag.setCurrentPage}
            itemLabel="PO"
          />
        </CardContent>
      </Card>

      {/* UPLOAD EXCEL PO MODAL */}
      <Dialog open={openUploadModal} onOpenChange={setOpenUploadModal}>
        <DialogContent className="max-w-4xl" onClose={() => setOpenUploadModal(false)}>
          <DialogHeader>
            <DialogTitle>Upload Purchase Order dari Excel (.xlsx)</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="bg-blue-50 border border-blue-200 p-3 rounded-md text-xs text-blue-900">
              <p>
                <strong>Format Kolom:</strong>{' '}
                <code className="bg-white px-1 rounded font-mono">
                  po_number, jenis_sp (opsional), vendor_name, order_date (YYYY-MM-DD), notes, item_code, qty_ordered
                </code>
              </p>
              <p className="mt-1">
                Baris dengan <strong>po_number</strong> kosong akan otomatis dipisah ke nomor PO/SP per golongan (
                <code>REGULER</code>, <code>PREKURSOR</code>, <code>PSIKOTROPIKA</code>, <code>OOT</code>,{' '}
                <code>NARKOTIKA</code>, <code>ALKES</code>) agar tidak tercampur dalam 1 SP. Khusus golongan{' '}
                <strong>Prekursor, Psikotropika, OOT, dan Narkotika</strong>, nomor SP selalu dibuat otomatis oleh sistem (nomor manual pada Excel akan diabaikan).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="outline" size="sm" onClick={downloadPOTemplate} className="gap-1.5">
                <Download className="h-4 w-4" /> Download Template Excel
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
                  const s = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim())
                  const p = s(row.po_number ?? row.no_po)
                  const c = s(row.item_code)
                  return p && c ? `${p} / ${c}` : p || c || `Baris ${idx + 1}`
                }}
                exportPrefix="upload_po"
              />
            )}

            {uploadRows.length > 0 && (
              <div className="border rounded-md max-h-72 overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs">#</TableHead>
                      <TableHead className="text-xs">No. PO</TableHead>
                      <TableHead className="text-xs">Vendor</TableHead>
                      <TableHead className="text-xs">Tanggal</TableHead>
                      <TableHead className="text-xs">Kode Item</TableHead>
                      <TableHead className="text-xs text-right">Qty</TableHead>
                      <TableHead className="text-xs text-right">Harga Satuan</TableHead>
                      <TableHead className="text-xs">Validasi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {uploadRows.map((r, i) => {
                      const detail = uploadValidation?.details[i]
                      const isQuarantined = detail?.status === 'QUARANTINE'
                      const poVal = (r.po_number ?? r.no_po ?? '').toString().trim()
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
                            {poVal || '(Auto)'}
                          </TableCell>
                          <TableCell className="text-xs font-semibold">
                            {r.vendor_name || r.supplier || r.vendor || '-'}
                          </TableCell>
                          <TableCell className="text-xs font-mono">
                            {formatExcelPreviewDate(r.order_date ?? r.tanggal)}
                          </TableCell>
                          <TableCell className="text-xs font-mono font-bold">{r.item_code || '-'}</TableCell>
                          <TableCell className="text-xs font-mono text-right">
                            {String(r.qty_ordered ?? r.qty ?? 0)}
                          </TableCell>
                          <TableCell className="text-xs font-mono text-right">
                            {(() => {
                              const rawP = Number(
                                (r as Record<string, unknown>).unit_price ??
                                  (r as Record<string, unknown>).harga ??
                                  (r as Record<string, unknown>).harga_satuan ??
                                  0
                              )
                              return rawP > 0 ? `Rp ${rawP.toLocaleString('id-ID')}` : '(Master)'
                            })()}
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

      {/* CREATE / EDIT PO MODAL */}
      <Dialog
        open={openCreateModal}
        onOpenChange={(open) => {
          setOpenCreateModal(open)
          if (!open) resetPOForm()
        }}
      >
        <DialogContent
          className="max-w-2xl"
          onClose={() => {
            setOpenCreateModal(false)
            resetPOForm()
          }}
        >
          <form onSubmit={handleCreatePO}>
            <DialogHeader>
              <DialogTitle>
                {editingPO ? `Edit Purchase Order: ${editingPO.po_number}` : 'Buat Purchase Order Baru'}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              {errorMsg && (
                <div className="p-2.5 bg-rose-50 text-rose-800 rounded-md border border-rose-200 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" /> {errorMsg}
                    </div>
                    {blockedVendorId && (
                      <Link
                        href={`/contacts?openLicense=${blockedVendorId}`}
                        className="inline-flex items-center gap-1 rounded bg-white border border-rose-300 px-2 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                      >
                        Perbarui Izin Vendor &rarr;
                      </Link>
                    )}
                  </div>
                  {blockedVendorId && canOverrideLicense && !editingPO && (
                    <div className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-950 space-y-1.5">
                      <label className="flex items-center gap-2 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={poOverrideEnabled}
                          onChange={(e) => setPoOverrideEnabled(e.target.checked)}
                        />
                        Override Izin Vendor Kadaluarsa (Khusus APJ / Admin — tercatat di Audit Trail)
                      </label>
                      {poOverrideEnabled && (
                        <Input
                          required
                          className="h-8 text-xs bg-white"
                          placeholder="Alasan override wajib diisi (mis. Surat Keterangan OSS PBF sudah diterima)"
                          value={poOverrideReason}
                          onChange={(e) => setPoOverrideReason(e.target.value)}
                        />
                      )}
                    </div>
                  )}
                </div>
              )}

              {isEditingReceivedPO && (
                <div className="p-2.5 bg-blue-50 text-blue-900 rounded-md border border-blue-200 text-xs">
                  <strong>PO Berstatus PARTIAL:</strong> Sebagian barang sudah diterima pada GRN. Nomor PO, Vendor, dan item yang sudah diterima dikunci; Anda tetap dapat mengubah tanggal, catatan, harga satuan, menyesuaikan qty (&ge; qty diterima), atau menambah baris item baru (nomor SP otomatis menyesuaikan).
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="po_number">Nomor PO Induk (Opsional)</Label>
                  <Input
                    id="po_number"
                    disabled={isEditingReceivedPO}
                    readOnly={isEditingReceivedPO}
                    placeholder="Kosongkan untuk auto (PO-YYYYMM-XXXX)"
                    className={`font-mono mt-1 ${
                      isEditingReceivedPO ? 'bg-slate-100 text-slate-500 cursor-not-allowed' : ''
                    }`}
                    value={poNumber}
                    onChange={(e) => setPoNumber(e.target.value)}
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Nomor Surat Pesanan (SP) dipecah &amp; dibuat otomatis berdasarkan golongan Master Item.
                  </p>
                </div>
                <div>
                  <Label htmlFor="order_date">Tanggal PO (Opsional)</Label>
                  <Input
                    id="order_date"
                    type="date"
                    className="mt-1"
                    value={orderDate}
                    onChange={(e) => setOrderDate(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="expected_date">Estimasi Tiba / ETA (Opsional)</Label>
                  <Input
                    id="expected_date"
                    type="date"
                    value={expectedDate}
                    onChange={(e) => setExpectedDate(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="payment_terms">Payment Terms / TOP (Opsional)</Label>
                  <Input
                    id="payment_terms"
                    placeholder="e.g. NET 30 / COD"
                    value={paymentTerms}
                    onChange={(e) => setPaymentTerms(e.target.value)}
                  />
                </div>
              </div>

              {createVendorLicenseAlerts.length > 0 && (
                <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-md text-xs text-amber-900">
                  <strong>Peringatan Izin Vendor ({matchedCreateVendor?.name}):</strong>{' '}
                  {createVendorLicenseAlerts
                    .map(
                      (l) =>
                        `${getLicenseTypeLabel(l.license_type)} (${l.license_number}) — ${
                          l.eval.status === 'EXPIRED'
                            ? `EXPIRED ${Math.abs(l.eval.daysLeft)} hari lalu`
                            : `berakhir H-${l.eval.daysLeft}`
                        }`
                    )
                    .join('; ')}
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="vendor_name">Nama Vendor / Distributor (PBF)</Label>
                  {suppliers.length > 0 && !isEditingReceivedPO && (
                    <SearchableSelect
                      className="mt-1 mb-1.5 py-1.5 bg-slate-50"
                      value={suppliers.find((s) => s.name === vendorName)?.name || ''}
                      onChange={(val) => {
                        if (val) setVendorName(val)
                      }}
                      placeholder="-- Cari & Pilih dari Kontak Supplier Tersimpan --"
                      searchPlaceholder="Ketik kode atau nama supplier / PBF..."
                      options={suppliers.map((s) => ({
                        value: s.name,
                        label: `${s.contact_code} — ${s.name}`,
                        searchText: `${s.contact_code} ${s.name}`,
                      }))}
                    />
                  )}
                  <Input
                    id="vendor_name"
                    required
                    disabled={isEditingReceivedPO}
                    readOnly={isEditingReceivedPO}
                    className={isEditingReceivedPO ? 'mt-1 bg-slate-100 text-slate-500 cursor-not-allowed' : ''}
                    placeholder="e.g. PT Anugrah Argon Medica"
                    value={vendorName}
                    onChange={(e) => setVendorName(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="notes">Catatan Tambahan (Opsional)</Label>
                  <Input
                    id="notes"
                    placeholder="e.g. Pengiriman segera untuk restok IGD"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
              </div>

              <div className="border-t pt-4">
                <div className="flex justify-between items-center mb-3">
                  <h4 className="text-sm font-semibold text-slate-800">Daftar Item yang Dipesan</h4>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-md cursor-pointer text-xs font-medium border border-blue-200">
                      <Upload className="h-3.5 w-3.5" /> Upload Item Excel
                      <input
                        type="file"
                        accept=".xlsx, .xls"
                        className="hidden"
                        onChange={handleModalFileSelect}
                      />
                    </label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleAddItemRow}
                      className="h-8 gap-1 text-xs"
                    >
                      <Plus className="h-3.5 w-3.5" /> Tambah Baris
                    </Button>
                  </div>
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {poItems.map((row, idx) => {
                    const rowReceived = row.qty_received || 0
                    const isRowReceived = rowReceived > 0
                    const rowMaster = itemLookupMap.get(row.item_id)
                    const rowSpType = rowMaster
                      ? getItemPOType(rowMaster.category, rowMaster.drug_class)
                      : null
                    return (
                      <div key={idx} className="flex items-center gap-2 bg-slate-50 p-2 rounded-md border">
                        <div className="flex-1 min-w-0">
                          <SearchableSelect
                            disabled={isRowReceived || createModalItems.length === 0}
                            value={String(row.item_id || '')}
                            onChange={(val) => handleItemChange(idx, Number(val))}
                            placeholder={
                              createModalItems.length === 0
                                ? 'Belum ada item aktif di Master Item'
                                : 'Cari & pilih item (semua golongan)...'
                            }
                            searchPlaceholder="Ketik kode SKU, nama barang, atau golongan..."
                            options={createModalItems.map((item) => {
                              const itemSp = getPOTypeMeta(getItemPOType(item.category, item.drug_class)).shortLabel
                              return {
                                value: String(item.id),
                                label: `${item.item_code} - ${item.item_name} (${item.uom})`,
                                sublabel: `${itemSp} • ${item.category} • ${item.uom}`,
                                searchText: `${item.item_code} ${item.item_name} ${item.category} ${itemSp}`,
                              }
                            })}
                          />
                          <div className="flex items-center gap-2 mt-0.5">
                            {rowSpType && (
                              <span
                                className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  rowSpType !== 'REGULER'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-slate-200/80 text-slate-600'
                                }`}
                              >
                                {getPOTypeMeta(rowSpType).shortLabel}
                                {rowSpType === 'NARKOTIKA' ? ' (1 SP/SKU)' : ''}
                              </span>
                            )}
                            {isRowReceived && (
                              <span className="text-[10px] text-emerald-700 font-medium">
                                Sudah diterima: {rowReceived} (qty minimal {rowReceived})
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="w-24">
                          <Input
                            type="number"
                            min={Math.max(1, rowReceived)}
                            required
                            className="h-8 text-xs"
                            placeholder="Qty"
                            value={row.qty_ordered}
                            onChange={(e) => handleQtyChange(idx, Number(e.target.value))}
                          />
                        </div>
                        <div className="w-36">
                          <Input
                            type="number"
                            min={1}
                            step="any"
                            required
                            className="h-8 text-xs font-mono"
                            placeholder="Harga Satuan (Rp)"
                            value={row.unit_price || ''}
                            onChange={(e) => handlePriceChange(idx, Number(e.target.value))}
                          />
                        </div>
                        <div className="w-28 text-right text-[11px] font-mono text-slate-600 shrink-0">
                          Rp {((Number(row.qty_ordered) || 0) * (Number(row.unit_price) || 0)).toLocaleString('id-ID')}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleRemoveItemRow(idx)}
                          disabled={poItems.length === 1 || isRowReceived}
                          title={isRowReceived ? 'Item yang sudah diterima pada GRN tidak dapat dihapus' : 'Hapus baris'}
                          className="h-8 w-8 p-0 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    )
                  })}
                </div>
                {autoSplitPreview.length > 0 && (
                  <div className="mt-3 rounded-md border border-blue-200 bg-blue-50/70 p-2.5 text-xs text-blue-950">
                    <div className="font-semibold mb-1.5">
                      Pratinjau Surat Pesanan (Otomatis dari Master Item): 1 PO Induk → {autoSplitPreview.length} Lembar SP
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {autoSplitPreview.map((grp) => {
                        const meta = getPOTypeMeta(grp.spType)
                        return (
                          <span
                            key={grp.groupKey}
                            className="inline-flex items-center gap-1 rounded border border-blue-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700"
                          >
                            <span className="font-semibold text-blue-700">{meta.shortLabel}</span>
                            <span className="text-slate-500">({grp.skuCount} SKU)</span>
                            <span className="font-mono text-[10px] text-slate-500">
                              {grp.existingSpNo ? grp.existingSpNo : `Auto: ${meta.spPrefix}-...`}
                            </span>
                          </span>
                        )
                      })}
                    </div>
                  </div>
                )}

                <div className="flex justify-end text-xs font-semibold text-slate-700 pt-2">
                  Total Estimasi PO: Rp{' '}
                  {poItems
                    .reduce(
                      (sum, r) => sum + (Number(r.qty_ordered) || 0) * (Number(r.unit_price) || 0),
                      0
                    )
                    .toLocaleString('id-ID')}
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setOpenCreateModal(false)
                  resetPOForm()
                }}
              >
                Batal
              </Button>
              <Button type="submit" disabled={loading}>
                {loading
                  ? 'Menyimpan PO...'
                  : editingPO
                    ? 'Simpan Perubahan PO'
                    : 'Simpan & Rilis PO'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* DETAIL PO MODAL */}
      <Dialog
        open={openDetailModal}
        onOpenChange={setOpenDetailModal}
      >
        <DialogContent className="max-w-3xl" onClose={() => setOpenDetailModal(false)}>
          {selectedPO && (
            <div>
              <DialogHeader>
                <div className="flex items-center justify-between">
                  <DialogTitle>Detail PO: {selectedPO.po_number}</DialogTitle>
                  <div>{getStatusBadge(selectedPO)}</div>
                </div>
              </DialogHeader>

              <div className="grid grid-cols-2 gap-2 text-xs py-2 bg-slate-50 p-3 rounded-md mb-4 border">
                <div>
                  <span className="text-slate-500">Vendor: </span>
                  <span className="font-semibold text-slate-800">{selectedPO.vendor_name}</span>
                </div>
                <div>
                  <span className="text-slate-500">Tanggal: </span>
                  <span className="font-semibold text-slate-800">
                    {format(new Date(selectedPO.order_date), 'dd MMMM yyyy')}
                  </span>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-500">Catatan: </span>
                  <span className="text-slate-800">{selectedPO.notes || '-'}</span>
                </div>
              </div>

              <h4 className="text-xs font-semibold text-slate-700 uppercase tracking-wider mb-2">
                Item &amp; Progres Penerimaan per Surat Pesanan ({resolvePOSPGroups(selectedPO).length} SP)
              </h4>
              <div className="space-y-3 max-h-[55vh] overflow-y-auto pr-1">
                {resolvePOSPGroups(selectedPO).map((spGroup) => (
                  <div key={spGroup.key} className="border rounded-md overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 px-3 py-2 border-b">
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={spGroup.sp_type !== 'REGULER' ? 'warning' : 'outline'}
                          className="text-[10px]"
                        >
                          {getPOTypeMeta(spGroup.sp_type).shortLabel}
                        </Badge>
                        <span className="font-mono text-xs font-bold text-slate-800">
                          {spGroup.sp_number}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          ({spGroup.items.length} SKU)
                        </span>
                      </div>
                      {spGroup.sp_id &&
                        getEffectivePOStatus(selectedPO) !== 'PENDING_APPROVAL' &&
                        getEffectivePOStatus(selectedPO) !== 'REJECTED' && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 gap-1 text-xs bg-white"
                          onClick={() => {
                            setOpenDetailModal(false)
                            handlePrintPO(selectedPO, spGroup.sp_id ?? null)
                          }}
                        >
                          <Printer className="h-3.5 w-3.5" /> Print SP Ini
                        </Button>
                      )}
                    </div>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Kode</TableHead>
                          <TableHead>Nama Obat</TableHead>
                          <TableHead className="text-right">Dipesan</TableHead>
                          <TableHead className="text-right">Harga Satuan</TableHead>
                          <TableHead className="text-right">Subtotal</TableHead>
                          <TableHead className="text-right">Diterima</TableHead>
                          <TableHead className="text-right">Sisa</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {spGroup.items.map((item) => {
                          const remaining = Math.max(0, item.qty_ordered - item.qty_received)
                          const unitPrice = Number(item.unit_price || 0)
                          return (
                            <TableRow key={item.id}>
                              <TableCell className="font-mono text-xs font-bold">
                                {item.item.item_code}
                              </TableCell>
                              <TableCell className="text-xs">{item.item.item_name}</TableCell>
                              <TableCell className="text-right font-mono text-xs">
                                {item.qty_ordered} {item.item.uom}
                              </TableCell>
                              <TableCell className="text-right font-mono text-xs">
                                {`Rp ${unitPrice.toLocaleString('id-ID')}`}
                              </TableCell>
                              <TableCell className="text-right font-mono text-xs font-semibold">
                                Rp {(item.qty_ordered * unitPrice).toLocaleString('id-ID')}
                              </TableCell>
                              <TableCell className="text-right font-mono text-xs text-emerald-600 font-bold">
                                {item.qty_received}
                              </TableCell>
                              <TableCell className="text-right font-mono text-xs text-rose-600 font-bold">
                                {remaining}
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  </div>
                ))}
              </div>

              <DialogFooter className="flex flex-wrap justify-between sm:justify-between items-center gap-2 pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  {getEffectivePOStatus(selectedPO) !== 'PENDING_APPROVAL' &&
                    getEffectivePOStatus(selectedPO) !== 'REJECTED' && (
                    <Button
                      variant="default"
                      onClick={() => {
                        setOpenDetailModal(false)
                        handlePrintPO(selectedPO, null)
                      }}
                      className="gap-1.5"
                    >
                      <Printer className="h-4 w-4" />{' '}
                      {resolvePOSPGroups(selectedPO).length > 1
                        ? `Print Semua SP (${resolvePOSPGroups(selectedPO).length})`
                        : 'Print Semua SP'}
                    </Button>
                  )}
                  {(selectedPO.status === 'OPEN' || selectedPO.status === 'PARTIAL') && (
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={() => {
                        setCloseReason('')
                        setCloseModalOpen(true)
                      }}
                    >
                      Close PO
                    </Button>
                  )}
                </div>
                <Button
                  variant="outline"
                  onClick={() => setOpenDetailModal(false)}
                >
                  Tutup
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* CLOSE PO REASON DIALOG */}
      <Dialog open={closeModalOpen} onOpenChange={setCloseModalOpen}>
        <DialogContent className="max-w-md" onClose={() => setCloseModalOpen(false)}>
          <DialogHeader>
            <DialogTitle>Close PO: {selectedPO?.po_number}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleClosePO} className="space-y-4 pt-2">
            <p className="text-xs text-slate-600">
              PO yang sudah di-close akan dipindahkan ke Riwayat dan tidak dapat menerima GRN lagi.
              Masukkan alasan penutupan PO (wajib untuk Audit Trail):
            </p>
            <div>
              <Label htmlFor="close_po_reason">Alasan Close PO *</Label>
              <Input
                id="close_po_reason"
                required
                placeholder="Misal: Vendor kehabisan stok / sisa order dibatalkan"
                value={closeReason}
                onChange={(e) => setCloseReason(e.target.value)}
                className="mt-1"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCloseModalOpen(false)}>
                Batal
              </Button>
              <Button type="submit" variant="destructive" disabled={closingPO}>
                {closingPO ? 'Memproses...' : 'Konfirmasi Close PO'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* PRINT VIEW — FORMAL SURAT PESANAN A4 (TERPECAH PER SP) */}
      {printPO && (() => {
        const supplierList = allSuppliers.length > 0 ? allSuppliers : suppliers
        const matchedVendor = supplierList.find(
          (s) =>
            (printPO.contact_id != null && s.id === printPO.contact_id) ||
            s.name.trim().toLowerCase() === printPO.vendor_name.trim().toLowerCase()
        )
        const allGroups = resolvePOSPGroups(printPO)
        const sheetsToPrint =
          printSPId != null
            ? allGroups.filter((g) => g.sp_id === printSPId)
            : allGroups

        return (
          <>
          <div
            ref={poMeasureRef}
            aria-hidden="true"
            className="no-print fixed -left-[9999px] top-0 w-[186mm] opacity-0 pointer-events-none bg-white text-black font-sans"
          >
            <div ref={poHeightProbeRef} style={{ height: '266mm', width: '1px', position: 'absolute', top: 0, left: 0 }} />
            {sheetsToPrint.map((sheet, sheetIdx) => (
              <div key={`m-${sheet.key}`} data-measure-doc={sheetIdx}>
                <div data-measure-header="">
                  <div className="flex justify-between items-start gap-3 mb-3 pb-2.5 border-b-2 border-black">
                    <div className="w-[58%] min-w-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/logo-pt.png"
                        alt={warehouseConfig?.company_name || 'PT. MEDIKA NUSANTARA DEMO'}
                        className="h-[14px] w-auto max-w-full object-contain object-left mb-1.5 block"
                      />
                      <div className="text-[10px] leading-snug">
                        <div>{warehouseConfig?.address || 'Jl. Industri Kesehatan No. 88, Kawasan Pergudangan, Kota Contoh 15000'}</div>
                        <div>Izin Cabang PBF : {warehouseConfig?.izin_pbf || ''}</div>
                        <div>Izin Cabang PAK : {warehouseConfig?.izin_pak || ''}</div>
                        {warehouseConfig?.cdob_ccp_active !== false && <div>No. Sertifikasi CDOB CCP : {warehouseConfig?.cdob_ccp || ''}</div>}
                        <div>No. Sertifikasi CDOB : {warehouseConfig?.cdob_lainnya || ''}</div>
                        {warehouseConfig?.cdakb_active !== false && <div>No. Sertifikasi CDAKB : {warehouseConfig?.cdakb_number || ''}</div>}
                      </div>
                    </div>
                    <div className="w-[40%] shrink-0 text-right flex flex-col items-end">
                      <div className="border-2 border-black px-2.5 py-1 font-bold text-[11px] uppercase tracking-wider mb-1.5 text-center leading-tight">
                        {getPOTypeMeta(sheet.sp_type).printTitle}
                      </div>
                      <Code128Barcode value={sheet.sp_number} />
                    </div>
                  </div>
                  <div className="grid grid-cols-12 gap-3 text-[11px] mb-3 leading-snug">
                    <div className="col-span-7 border border-black p-2.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider border-b border-black pb-1 mb-1.5">KEPADA </div>
                      <table className="w-full">
                        <tbody>
                          <tr><td className="w-20 align-middle font-semibold">Vendor</td><td className="w-3 align-middle">:</td><td className="font-bold uppercase">{printPO.vendor_name}</td></tr>
                          <tr><td className="align-middle font-semibold">Alamat</td><td className="align-middle">:</td><td>{matchedVendor?.address || '-'}</td></tr>
                          <tr><td className="align-middle font-semibold">PIC / Telp</td><td className="align-middle">:</td><td>{matchedVendor?.pic_name || '-'}{matchedVendor?.phone ? ` / ${matchedVendor.phone}` : ''}</td></tr>
                        </tbody>
                      </table>
                    </div>
                    <div className="col-span-5 border border-black p-2.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider border-b border-black pb-1 mb-1.5">Detail Dokumen PO / SP</div>
                      <table className="w-full">
                        <tbody>
                          <tr><td className="w-24 font-semibold">Nomor PO</td><td className="w-2">:</td><td className="font-mono font-bold">{printPO.po_number}</td></tr>
                          <tr><td className="font-semibold">Nomor SP</td><td>:</td><td className="font-mono font-bold">{sheet.sp_number}</td></tr>
                          <tr><td className="font-semibold">Tanggal PO</td><td>:</td><td className="font-mono uppercase">{format(new Date(printPO.order_date), 'dd-MMM-yyyy')}</td></tr>
                          <tr><td className="font-semibold">Status PO</td><td>:</td><td className="font-mono font-bold">{getEffectivePOStatusLabel(getEffectivePOStatus(printPO)).toUpperCase()}</td></tr>
                          <tr><td className="font-semibold">Tgl Cetak</td><td>:</td><td className="font-mono uppercase">{printTimestamp || format(new Date(), 'dd-MMM-yy HH:mm')}</td></tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
                <div className="mb-3">
                  <table className="w-full border-collapse border border-black text-[11px]">
                    <thead data-measure-thead="">
                      <tr className="bg-slate-100 font-bold uppercase">
                        <th className="border border-black px-2 py-1.5 text-center w-8">No</th>
                        <th className="border border-black px-2 py-1.5 text-left w-24">Kode Item</th>
                        <th className="border border-black px-2 py-1.5 text-left">Nama Barang</th>
                        <th className="border border-black px-2 py-1.5 text-right w-16">Qty Order</th>
                        <th className="border border-black px-2 py-1.5 text-center w-14">Satuan</th>
                        <th className="border border-black px-2 py-1.5 text-right w-28">Harga Satuan</th>
                        <th className="border border-black px-2 py-1.5 text-right w-32">Subtotal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sheet.items.map((item, idx) => (
                        <tr key={item.id} data-measure-row="" className="align-middle">
                          <td className="border border-black px-2 py-1.5 text-center font-mono">{idx + 1}</td>
                          <td className="border border-black px-2 py-1.5 font-mono font-bold">{item.item.item_code}</td>
                          <td className="border border-black px-2 py-1.5 uppercase font-medium">{item.item.item_name}</td>
                          <td className="border border-black px-2 py-1.5 text-right font-mono font-bold whitespace-nowrap">{item.qty_ordered.toLocaleString('id-ID')}</td>
                          <td className="border border-black px-2 py-1.5 text-center uppercase whitespace-nowrap">{item.item.uom}</td>
                          <td className="border border-black px-2 py-1.5 text-right font-mono whitespace-nowrap">Rp {Number(item.unit_price || 0).toLocaleString('id-ID')}</td>
                          <td className="border border-black px-2 py-1.5 text-right font-mono font-semibold whitespace-nowrap">Rp {(item.qty_ordered * Number(item.unit_price || 0)).toLocaleString('id-ID')}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot data-measure-total="" style={{ display: 'table-row-group' }}>
                      <tr className="bg-slate-100 font-bold">
                        <td colSpan={3} className="border border-black px-2 py-1.5 text-right uppercase">Total Pesanan ({sheet.items.length} SKU)</td>
                        <td className="border border-black px-2 py-1.5 text-right font-mono whitespace-nowrap">0</td>
                        <td className="border border-black"></td>
                        <td className="border border-black px-2 py-1.5 text-right uppercase">Total</td>
                        <td className="border border-black px-2 py-1.5 text-right font-mono whitespace-nowrap">Rp 0</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
                <div data-measure-sig="">
                  <div className="border border-dashed border-black p-2 mb-3 text-[11px]">
                    <strong>Catatan: </strong>
                    <p className="mt-0.5">{printPO.notes || 'Mohon sertakan CoA (Certificate of Analysis), nomor batch, dan tanggal kedaluwarsa (ED minimal 18 bulan) pada Surat Jalan.'}</p>
                  </div>
                  <div className="flex justify-end text-[11px] pt-1">
                    <div className="w-64 text-center">
                      <p className="mb-1">Tangerang, 01/01/2026</p>
                      <p className="font-semibold mb-[68px]">Apoteker Penanggung Jawab,</p>
                      <p className="border-t border-black pt-1 font-bold">APJ</p>
                      <p className="text-[10px] font-mono">SIPA</p>
                    </div>
                  </div>
                </div>
                <div data-measure-footer="" className="mt-2 pt-1.5 border-t border-black/40 text-[9.5px] flex items-center justify-between font-mono">
                  <span>No. SP: <strong>{sheet.sp_number}</strong> | No. PO: {printPO.po_number}</span>
                  <span>Halaman <strong>1 / 1</strong></span>
                </div>
              </div>
            ))}
          </div>

          <div className="print-only p-0 text-black bg-white w-full font-sans">
            {sheetsToPrint.flatMap((sheet) => {
              const sheetTotalQty = sheet.items.reduce((acc, item) => acc + item.qty_ordered, 0)
              const sheetTotalValue = sheet.items.reduce(
                (acc, it) => acc + it.qty_ordered * Number(it.unit_price || 0),
                0
              )
              const pages = measuredPoPages?.[sheet.key] || [
                {
                  pageNumber: 1,
                  totalPages: 1,
                  startIndex: 0,
                  items: sheet.items,
                  isLastPage: true,
                },
              ]
              return pages.map((page) => (
                <div
                  key={`${sheet.key}-p${page.pageNumber}`}
                  className="print-do-page"
                >
                  <div>
                  {/* Top Header Band */}
                  <div className="flex justify-between items-start gap-3 mb-3 pb-2.5 border-b-2 border-black">
                    <div className="w-[58%] min-w-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/logo-pt.png"
                        alt={warehouseConfig?.company_name || 'PT. MEDIKA NUSANTARA DEMO'}
                        className="h-[14px] w-auto max-w-full object-contain object-left mb-1.5 block"
                      />
                      <div className="text-[10px] leading-snug">
                        <div>
                          {warehouseConfig?.address || 'Jl. Industri Kesehatan No. 88, Kawasan Pergudangan, Kota Contoh 15000'}
                        </div>
                        <div>Izin Cabang PBF : {warehouseConfig?.izin_pbf || ''}</div>
                        <div>Izin Cabang PAK : {warehouseConfig?.izin_pak || ''}</div>
                        {warehouseConfig?.cdob_ccp_active !== false && (
                          <div>No. Sertifikasi CDOB CCP : {warehouseConfig?.cdob_ccp || ''}</div>
                        )}
                        <div>No. Sertifikasi CDOB : {warehouseConfig?.cdob_lainnya || ''}</div>
                        {warehouseConfig?.cdakb_active !== false && (
                          <div>No. Sertifikasi CDAKB : {warehouseConfig?.cdakb_number || ''}</div>
                        )}
                      </div>
                    </div>

                    <div className="w-[40%] shrink-0 text-right flex flex-col items-end">
                      <div className="border-2 border-black px-2.5 py-1 font-bold text-[11px] uppercase tracking-wider mb-1.5 text-center leading-tight">
                        {getPOTypeMeta(sheet.sp_type).printTitle}
                      </div>
                      <Code128Barcode value={sheet.sp_number} />
                    </div>
                  </div>

                  {/* Vendor & PO/SP Metadata Grid */}
                  <div className="grid grid-cols-12 gap-3 text-[11px] mb-3 leading-snug">
                    <div className="col-span-7 border border-black p-2.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider border-b border-black pb-1 mb-1.5">
                        KEPADA{' '}
                      </div>
                      <table className="w-full">
                        <tbody>
                          <tr>
                            <td className="w-20 align-middle font-semibold">Vendor</td>
                            <td className="w-3 align-middle">:</td>
                            <td className="font-bold uppercase">{printPO.vendor_name}</td>
                          </tr>
                          <tr>
                            <td className="align-middle font-semibold">Alamat</td>
                            <td className="align-middle">:</td>
                            <td>{matchedVendor?.address || '-'}</td>
                          </tr>
                          <tr>
                            <td className="align-middle font-semibold">PIC / Telp</td>
                            <td className="align-middle">:</td>
                            <td>
                              {matchedVendor?.pic_name || '-'}
                              {matchedVendor?.phone ? ` / ${matchedVendor.phone}` : ''}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    <div className="col-span-5 border border-black p-2.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider border-b border-black pb-1 mb-1.5">
                        Detail Dokumen PO / SP
                      </div>
                      <table className="w-full">
                        <tbody>
                          <tr>
                            <td className="w-24 font-semibold">Nomor PO</td>
                            <td className="w-2">:</td>
                            <td className="font-mono font-bold">{printPO.po_number}</td>
                          </tr>
                          <tr>
                            <td className="font-semibold">Nomor SP</td>
                            <td>:</td>
                            <td className="font-mono font-bold">{sheet.sp_number}</td>
                          </tr>
                          <tr>
                            <td className="font-semibold">Tanggal PO</td>
                            <td>:</td>
                            <td className="font-mono uppercase">
                              {format(new Date(printPO.order_date), 'dd-MMM-yyyy')}
                            </td>
                          </tr>
                          <tr>
                            <td className="font-semibold">Status PO</td>
                            <td>:</td>
                            <td className="font-mono font-bold">
                              {getEffectivePOStatusLabel(getEffectivePOStatus(printPO)).toUpperCase()}
                            </td>
                          </tr>
                          <tr>
                            <td className="font-semibold">Tgl Cetak</td>
                            <td>:</td>
                            <td className="font-mono uppercase">
                              {printTimestamp || format(new Date(), 'dd-MMM-yy HH:mm')}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* SP Items Table */}
                  <div className="mb-3">
                    <table className="w-full border-collapse border border-black text-[11px]">
                      <thead>
                        <tr className="bg-slate-100 font-bold uppercase">
                          <th className="border border-black px-2 py-1.5 text-center w-8">No</th>
                          <th className="border border-black px-2 py-1.5 text-left w-24">Kode Item</th>
                          <th className="border border-black px-2 py-1.5 text-left">Nama Barang</th>
                          <th className="border border-black px-2 py-1.5 text-right w-16">Qty Order</th>
                          <th className="border border-black px-2 py-1.5 text-center w-14">Satuan</th>
                          <th className="border border-black px-2 py-1.5 text-right w-28">Harga Satuan</th>
                          <th className="border border-black px-2 py-1.5 text-right w-32">Subtotal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {page.items.map((item, idx) => {
                          const unitPrice = Number(item.unit_price || 0)
                          return (
                            <tr
                              key={item.id}
                              className="align-middle break-inside-avoid"
                              style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
                            >
                              <td className="border border-black px-2 py-1.5 text-center font-mono">
                                {page.startIndex + idx + 1}
                              </td>
                              <td className="border border-black px-2 py-1.5 font-mono font-bold">
                                {item.item.item_code}
                              </td>
                              <td className="border border-black px-2 py-1.5 uppercase font-medium">
                                {item.item.item_name}
                              </td>
                              <td className="border border-black px-2 py-1.5 text-right font-mono font-bold whitespace-nowrap">
                                {item.qty_ordered.toLocaleString('id-ID')}
                              </td>
                              <td className="border border-black px-2 py-1.5 text-center uppercase whitespace-nowrap">
                                {item.item.uom}
                              </td>
                              <td className="border border-black px-2 py-1.5 text-right font-mono whitespace-nowrap">
                                Rp {unitPrice.toLocaleString('id-ID')}
                              </td>
                              <td className="border border-black px-2 py-1.5 text-right font-mono font-semibold whitespace-nowrap">
                                Rp {(item.qty_ordered * unitPrice).toLocaleString('id-ID')}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                      {page.isLastPage && (
                        <tfoot style={{ display: 'table-row-group' }}>
                          <tr className="bg-slate-100 font-bold">
                            <td colSpan={3} className="border border-black px-2 py-1.5 text-right uppercase">
                              Total Pesanan ({sheet.items.length} SKU)
                            </td>
                            <td className="border border-black px-2 py-1.5 text-right font-mono whitespace-nowrap">
                              {sheetTotalQty.toLocaleString('id-ID')}
                            </td>
                            <td className="border border-black"></td>
                            <td className="border border-black px-2 py-1.5 text-right uppercase">Total</td>
                            <td className="border border-black px-2 py-1.5 text-right font-mono whitespace-nowrap">
                              Rp {sheetTotalValue.toLocaleString('id-ID')}
                            </td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>

                  {/* Notes & Right-Aligned APJ/PJT Signature (only on last page of SP) */}
                  {page.isLastPage && (
                  <div
                    className="break-inside-avoid"
                    style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
                  >
                    <div className="border border-dashed border-black p-2 mb-3 text-[11px]">
                      <strong>Catatan: </strong>
                      <p className="mt-0.5">
                        {printPO.notes || 'Mohon sertakan CoA (Certificate of Analysis), nomor batch, dan tanggal kedaluwarsa (ED minimal 18 bulan) pada Surat Jalan.'}
                      </p>
                    </div>

                    <div
                      className="flex justify-end text-[11px] pt-1 break-inside-avoid"
                      style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
                    >
                      <div className="w-64 text-center">
                        <p className="mb-1">
                          {warehouseConfig?.city && warehouseConfig.city !== 'Tangerang' ? (
                            <>
                              {warehouseConfig.city}, {format(new Date(printPO.order_date), 'dd/MM/yyyy')}
                            </>
                          ) : (
                            <>Tangerang, {format(new Date(printPO.order_date), 'dd/MM/yyyy')}</>
                          )}
                        </p>
                        <p className="font-semibold mb-[68px]">
                          {sheet.sp_type === 'ALKES'
                            ? 'Penanggung Jawab Teknis (PJT) Alkes,'
                            : 'Apoteker Penanggung Jawab,'}
                        </p>
                        <p className="border-t border-black pt-1 font-bold">
                          {sheet.sp_type === 'ALKES'
                            ? warehouseConfig?.pjt_alkes_name?.trim() || '(PJT Alkes belum diisi)'
                            : warehouseConfig?.apj_name || 'apt. Budi Santoso, S.Farm'}
                        </p>
                        <p className="text-[10px] text-slate-700 font-mono">
                          {sheet.sp_type === 'ALKES'
                            ? warehouseConfig?.pjt_alkes_sip?.trim()
                              ? `SIP/STR: ${warehouseConfig.pjt_alkes_sip.trim()}`
                              : ''
                            : warehouseConfig?.apj_sipa &&
                                warehouseConfig.apj_sipa !== '188/SIPA/DPMPTSP/04/VIII/2024'
                              ? `SIPA: ${warehouseConfig.apj_sipa}`
                              : 'SIPA: 188/SIPA/DPMPTSP/04/VIII/2024'}
                        </p>
                      </div>
                    </div>
                  </div>
                  )}
                  </div>
                  <div className="mt-2 pt-1.5 border-t border-black/40 text-[9.5px] leading-tight flex items-center justify-between font-mono">
                    <span>
                      No. SP: <strong>{sheet.sp_number}</strong> | No. PO: {printPO.po_number}
                    </span>
                    <span>
                      Halaman <strong>{page.pageNumber} / {page.totalPages}</strong>
                    </span>
                  </div>
                </div>
              ))
            })}
          </div>
          </>
        )
      })()}

      {/* MODAL TOLAK PURCHASE ORDER */}
      <Dialog open={!!rejectTarget} onOpenChange={(open) => !open && setRejectTarget(null)}>
        <DialogContent className="max-w-md" onClose={() => setRejectTarget(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              if (!rejectTarget || !rejectReason.trim()) return
              const target = rejectTarget
              const reasonText = rejectReason.trim()
              const prevSnapshot = pos
              setRejectSaving(true)
              setErrorMsg(null)
              setSuccessMsg(null)
              setPos((curr) =>
                curr.map((item) =>
                  item.id === target.id
                    ? { ...item, approval_status: 'REJECTED', status: 'CLOSED' }
                    : item
                )
              )
              const res = await rejectPurchaseOrder(target.id, reasonText)
              setRejectSaving(false)
              if (res.success) {
                setRejectTarget(null)
                setRejectReason('')
                setSuccessMsg(`PO ${target.po_number} ditolak.`)
                router.refresh()
              } else {
                setPos(prevSnapshot)
                setErrorMsg(res.error || 'Gagal menolak PO')
              }
            }}
            className="space-y-4"
          >
            <DialogHeader>
              <DialogTitle>Tolak Purchase Order — {rejectTarget?.po_number}</DialogTitle>
            </DialogHeader>
            {rejectTarget && (
              <div className="space-y-3">
                <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 text-xs">
                  <div>
                    <span className="text-slate-500">Vendor: </span>
                    <strong className="text-slate-900">{rejectTarget.vendor_name}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Jumlah Baris: </span>
                    <strong>{rejectTarget.items.length} SKU</strong>
                  </div>
                </div>
                <div>
                  <Label htmlFor="reject_po_reason">Alasan Penolakan (Wajib)</Label>
                  <Input
                    id="reject_po_reason"
                    autoFocus
                    required
                    placeholder="Contoh: Harga belum sesuai kontrak / ganti vendor..."
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    className="mt-1"
                  />
                </div>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRejectTarget(null)}>
                Batal
              </Button>
              <Button type="submit" variant="destructive" disabled={rejectSaving || !rejectReason.trim()}>
                {rejectSaving ? 'Menyimpan...' : 'Konfirmasi Tolak PO'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
