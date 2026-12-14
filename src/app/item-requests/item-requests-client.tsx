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
import ViewTabs, { type ViewMode } from '@/components/view-tabs'
import HistoryDateFilter, { getCurrentMonthDateRange } from '@/components/history-date-filter'
import Code128Barcode from '@/components/code128-barcode'
import SearchableSelect from '@/components/searchable-select'
import { exportSheetWithHeaders } from '@/lib/excel-export'
import { PageSizeSelect, TablePaginationFooter, usePagination } from '@/components/table-pagination'
import {
  createItemRequest,
  updateItemRequest,
  processItemRequestToOutbound,
  rejectItemRequest,
  validateItemRequestImportRows,
  bulkImportItemRequests,
  type ItemRequestImportRow,
} from '@/lib/actions'
import {
  type ImportValidationSummary,
  type QuarantinedRow,
} from '@/lib/import-types'
import {
  DEFAULT_WAREHOUSE_CONFIG,
  evaluateLicenseStatus,
  getLicenseTypeLabel,
  type ContactLicenseDTO,
  type WarehouseConfigDTO,
} from '@/lib/cdob-types'
import {
  ImportPreviewQuarantineBanner,
  ImportQuarantineResultPanel,
} from '@/components/import-quarantine-panel'
import {
  Plus,
  Search,
  Eye,
  Trash2,
  ArrowRightCircle,
  Printer,
  Upload,
  Download,
  FileSpreadsheet,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Pencil,
} from 'lucide-react'
import { format } from 'date-fns'

interface MasterItemSimple {
  id: number
  item_code: string
  item_name: string
  uom: string
  sale_price?: number
}

interface CustomerOption {
  id: number
  contact_code: string
  name: string
  address: string | null
  licenses?: ContactLicenseDTO[]
}

interface RequestLineDetail {
  id: number
  request_id: number
  item_id: number
  qty_requested: number
  item: MasterItemSimple
}

interface PrintLine {
  item_code: string
  item_name: string
  item_category?: string
  is_ccp?: boolean
  qty: number
  uom: string
  batch_number: string
  expired_date: string | null
  locator: string
  unit_price?: number
}

interface RejectedLine {
  item_code: string
  item_name: string
  item_category?: string
  is_ccp?: boolean
  uom: string
  qty_requested: number
  qty_allocated: number
  qty_rejected: number
}

interface PrintDoc {
  do_number: string
  lines: PrintLine[]
}

interface DedicatedZoneOption {
  zone_code: string
  zone_name: string
  bins: string[]
}

interface ItemRequestRecord {
  id: number
  request_number: string
  requester_name: string
  destination: string
  priority: string
  status: string
  source_zone_code?: string | null
  do_number: string | null
  notes: string | null
  requested_delivery_date?: Date | null
  parent_request_id?: number | null
  request_date: Date
  items: RequestLineDetail[]
  customer_phone?: string
  print_lines: PrintLine[]
  print_docs?: PrintDoc[]
  rejected_lines?: RejectedLine[]
}

export default function ItemRequestsClient({
  initialRequests,
  masterItems,
  customers,
  warehouseConfig = DEFAULT_WAREHOUSE_CONFIG,
  atpByItemId = {},
  dedicatedZones = [],
  atpByZone = {},
  canCreate = true,
  canEdit = true,
  canProcess = true,
  canOverrideLicense = false,
}: {
  initialRequests: ItemRequestRecord[]
  masterItems: MasterItemSimple[]
  customers: CustomerOption[]
  warehouseConfig?: WarehouseConfigDTO
  atpByItemId?: Record<number, number>
  dedicatedZones?: DedicatedZoneOption[]
  atpByZone?: Record<string, Record<number, number>>
  canCreate?: boolean
  canEdit?: boolean
  canProcess?: boolean
  canOverrideLicense?: boolean
}) {
  const router = useRouter()
  const [requests, setRequests] = useState<ItemRequestRecord[]>(initialRequests)
  useEffect(() => {
    setRequests(initialRequests)
  }, [initialRequests])
  const [search, setSearch] = useState('')
  const [view, setView] = useState<ViewMode>('active')
  const defaultRange = getCurrentMonthDateRange()
  const [historyFrom, setHistoryFrom] = useState(defaultRange.from)
  const [historyTo, setHistoryTo] = useState(defaultRange.to)
  const [historyCustomerFilter, setHistoryCustomerFilter] = useState('ALL')
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'ALL' | 'PROCESSED' | 'REJECTED'>('ALL')
  const [openCreateModal, setOpenCreateModal] = useState(false)
  const [editingReqId, setEditingReqId] = useState<number | null>(null)
  const [openUploadModal, setOpenUploadModal] = useState(false)
  const [detailReq, setDetailReq] = useState<ItemRequestRecord | null>(null)
  const [printReq, setPrintReq] = useState<ItemRequestRecord | null>(null)
  const [printTriggerId, setPrintTriggerId] = useState(0)
  const [measuredPagesByDoc, setMeasuredPagesByDoc] = useState<Record<
    string,
    Array<{
      pageNumber: number
      totalPages: number
      startIndex: number
      items: PrintLine[]
      isLastPage: boolean
    }>
  > | null>(null)
  const measureContainerRef = useRef<HTMLDivElement | null>(null)
  const heightProbeRef = useRef<HTMLDivElement | null>(null)

  const [requesterName, setRequesterName] = useState('')
  const [destination, setDestination] = useState('')
  const [sourceZoneCode, setSourceZoneCode] = useState('')
  const [priority, setPriority] = useState('NORMAL')
  const [requestedDeliveryDate, setRequestedDeliveryDate] = useState('')
  const [notes, setNotes] = useState('')
  const [shortagePromptReq, setShortagePromptReq] = useState<ItemRequestRecord | null>(null)
  const [lines, setLines] = useState<{ item_id: number; qty_requested: number }[]>([
    { item_id: masterItems[0]?.id || 1, qty_requested: 50 },
  ])

  // Bulk Upload state
  const [uploadRows, setUploadRows] = useState<ItemRequestImportRow[]>([])
  const [uploadFileName, setUploadFileName] = useState('')
  const [uploadValidation, setUploadValidation] = useState<ImportValidationSummary | null>(null)
  const [isValidatingUpload, setIsValidatingUpload] = useState(false)
  const [quarantinedResult, setQuarantinedResult] = useState<{
    processedCount: number
    rows: QuarantinedRow[]
  } | null>(null)

  const [loading, setLoading] = useState(false)
  const [processingId, setProcessingId] = useState<number | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)
  const [blockedContactId, setBlockedContactId] = useState<number | null>(null)
  const [blockedProcessCtx, setBlockedProcessCtx] = useState<{
    req: ItemRequestRecord
    shortageMode?: 'REJECT' | 'BACKORDER'
  } | null>(null)
  const [apjOverrideReason, setApjOverrideReason] = useState('')
  const [createOverrideEnabled, setCreateOverrideEnabled] = useState(false)
  const [createOverrideReason, setCreateOverrideReason] = useState('')
  const [rejectTargetReq, setRejectTargetReq] = useState<ItemRequestRecord | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [rejectingReq, setRejectingReq] = useState(false)

  useEffect(() => {
    if (!printReq || printTriggerId === 0) return
    let raf1 = 0
    let raf2 = 0
    let printTimer: ReturnType<typeof setTimeout> | null = null

    const getDocsForReq = (req: ItemRequestRecord): PrintDoc[] =>
      req.print_docs && req.print_docs.length > 0
        ? req.print_docs
        : req.print_lines.length > 0
        ? [{ do_number: req.do_number || req.request_number, lines: req.print_lines }]
        : []

    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const docsToMeasure = getDocsForReq(printReq)
        const container = measureContainerRef.current
        const pageHeightPx = heightProbeRef.current?.getBoundingClientRect().height || 1005
        const computed: Record<
          string,
          Array<{
            pageNumber: number
            totalPages: number
            startIndex: number
            items: PrintLine[]
            isLastPage: boolean
          }>
        > = {}

        if (container) {
          docsToMeasure.forEach((doc, docIdx) => {
            const docKey = `${doc.do_number || 'DOC'}-${docIdx}`
            const docEl = container.querySelector<HTMLElement>(`[data-measure-doc="${docIdx}"]`)
            if (!docEl || doc.lines.length === 0) {
              computed[docKey] = [
                { pageNumber: 1, totalPages: 1, startIndex: 0, items: doc.lines, isLastPage: true },
              ]
              return
            }

            const headerH = docEl.querySelector<HTMLElement>('[data-measure-header]')?.getBoundingClientRect().height || 0
            const theadH = docEl.querySelector<HTMLElement>('[data-measure-thead]')?.getBoundingClientRect().height || 0
            const footerH = docEl.querySelector<HTMLElement>('[data-measure-footer]')?.getBoundingClientRect().height || 0
            const totalH = docEl.querySelector<HTMLElement>('[data-measure-total]')?.getBoundingClientRect().height || 0
            const sigH = docEl.querySelector<HTMLElement>('[data-measure-sig]')?.getBoundingClientRect().height || 0
            const rowEls = Array.from(docEl.querySelectorAll<HTMLElement>('[data-measure-row]'))
            const rowHeights = rowEls.map((el) => el.getBoundingClientRect().height || 26)

            const availBodyPx = Math.max(120, pageHeightPx - headerH - theadH - footerH - 14)
            const lastPageExtraPx = totalH + sigH + 10

            const rawPages: Array<{ startIndex: number; items: PrintLine[]; usedPx: number }> = []
            let current: { startIndex: number; items: PrintLine[]; usedPx: number } = {
              startIndex: 0,
              items: [],
              usedPx: 0,
            }

            doc.lines.forEach((line, i) => {
              const rowH = rowHeights[i] || 26
              if (current.items.length > 0 && current.usedPx + rowH > availBodyPx) {
                rawPages.push(current)
                current = { startIndex: i, items: [line], usedPx: rowH }
              } else {
                current.items.push(line)
                current.usedPx += rowH
              }
            })
            if (current.items.length > 0) rawPages.push(current)

            // Ensure TOTAL + Signature + 3-Ply fit cleanly on the last page of each DO
            if (rawPages.length > 0) {
              const lastIdx = rawPages.length - 1
              const lastPage = rawPages[lastIdx]
              if (lastPage.usedPx + lastPageExtraPx > availBodyPx && lastPage.items.length > 1) {
                const carryItems: PrintLine[] = []
                let carryPx = 0
                while (lastPage.items.length > 1) {
                  const movedIdx = lastPage.startIndex + lastPage.items.length - 1
                  const movedH = rowHeights[movedIdx] || 26
                  const movedItem = lastPage.items.pop()!
                  lastPage.usedPx -= movedH
                  carryItems.unshift(movedItem)
                  carryPx += movedH
                  if (carryPx + lastPageExtraPx <= availBodyPx && lastPage.usedPx <= availBodyPx) {
                    // Check if previous lastPage still doesn't need more peeling; stopping once new page fits and old page fits without signature
                    if (lastPage.items.length >= 1) break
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
            computed[docKey] = rawPages.map((pg, idx) => ({
              pageNumber: idx + 1,
              totalPages,
              startIndex: pg.startIndex,
              items: pg.items,
              isLastPage: idx === totalPages - 1,
            }))
          })
        }

        setMeasuredPagesByDoc(computed)
        printTimer = setTimeout(() => window.print(), 80)
      })
    })

    return () => {
      cancelAnimationFrame(raf1)
      cancelAnimationFrame(raf2)
      if (printTimer) clearTimeout(printTimer)
    }
  }, [printReq, printTriggerId])

  const getLineUnitPrice = (line: PrintLine) => {
    if (typeof line.unit_price === 'number' && !Number.isNaN(line.unit_price)) {
      return line.unit_price
    }
    const matched = masterItems.find((m) => m.item_code === line.item_code)
    return typeof matched?.sale_price === 'number' ? matched.sale_price : 0
  }

  const isReqDone = (r: ItemRequestRecord) => r.status === 'PROCESSED' || r.status === 'REJECTED'
  const historyCustomers = Array.from(
    new Set(requests.filter(isReqDone).map((r) => r.requester_name.trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b))
  const activeCount = requests.filter((r) => !isReqDone(r)).length
  const historyCount = requests.filter((r) => {
    if (!isReqDone(r)) return false
    const reqDay = format(new Date(r.request_date), 'yyyy-MM-dd')
    if (historyFrom && reqDay < historyFrom) return false
    if (historyTo && reqDay > historyTo) return false
    return true
  }).length

  const filtered = requests.filter((r) => {
    if (view === 'history') {
      if (!isReqDone(r)) return false
      if (historyStatusFilter !== 'ALL' && r.status !== historyStatusFilter) {
        return false
      }
      if (historyCustomerFilter !== 'ALL' && r.requester_name.trim() !== historyCustomerFilter) {
        return false
      }
      const reqDay = format(new Date(r.request_date), 'yyyy-MM-dd')
      if (historyFrom && reqDay < historyFrom) return false
      if (historyTo && reqDay > historyTo) return false
    } else if (isReqDone(r)) {
      return false
    }
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (
      r.request_number.toLowerCase().includes(q) ||
      r.requester_name.toLowerCase().includes(q) ||
      r.destination.toLowerCase().includes(q) ||
      (r.do_number || '').toLowerCase().includes(q)
    )
  })

  const reqPag = usePagination(filtered, 10)

  const handleAddLine = () => {
    setLines([...lines, { item_id: masterItems[0]?.id || 1, qty_requested: 50 }])
  }

  const handleRemoveLine = (idx: number) => {
    if (lines.length > 1) setLines(lines.filter((_, i) => i !== idx))
  }

  const downloadRequestTemplate = () => {
    const sampleRows = [
      {
        requester_name: 'RS Siloam Kebon Jeruk',
        destination: 'Jl. Perjuangan Kav. 8, Jakarta Barat',
        priority: 'NORMAL',
        notes: 'Permintaan Rutin Farmasi',
        item_code: 'ITM-001',
        qty_requested: 100,
      },
      {
        requester_name: 'RS Siloam Kebon Jeruk',
        destination: 'Jl. Perjuangan Kav. 8, Jakarta Barat',
        priority: 'NORMAL',
        notes: 'Permintaan Rutin Farmasi',
        item_code: 'ITM-002',
        qty_requested: 40,
      },
      {
        requester_name: 'RSUP Dr. Sardjito',
        destination: 'Jl. Kesehatan No. 1, Yogyakarta',
        priority: 'URGENT',
        notes: 'Kebutuhan IGD Cito',
        item_code: 'ITM-003',
        qty_requested: 200,
      },
    ]
    const ws = XLSX.utils.json_to_sheet(sampleRows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Permintaan_Barang')
    XLSX.writeFile(wb, 'template_permintaan_barang.xlsx')
  }

  const parseFile = (
    file: File,
    onParsed: (rows: ItemRequestImportRow[]) => Promise<void> | void
  ) => {
    const reader = new FileReader()
    reader.onload = async (evt) => {
      try {
        const bstr = evt.target?.result
        const wb = XLSX.read(bstr, { type: 'binary' })
        const ws = wb.Sheets[wb.SheetNames[0]]
        const raw = XLSX.utils.sheet_to_json<ItemRequestImportRow>(ws)
        const data = JSON.parse(JSON.stringify(raw)) as ItemRequestImportRow[]
        await onParsed(data)
      } catch {
        setIsValidatingUpload(false)
        setErrorMsg('Gagal membaca file Excel. Pastikan format sesuai template (.xlsx).')
      }
    }
    reader.readAsBinaryString(file)
  }

  const handleBulkFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadFileName(file.name)
    setErrorMsg(null)
    setUploadValidation(null)
    parseFile(file, async (rows) => {
      setUploadRows(rows)
      if (rows.length > 0) {
        setIsValidatingUpload(true)
        const validation = await validateItemRequestImportRows(
          rows as unknown as Record<string, unknown>[]
        )
        setUploadValidation(validation)
        setIsValidatingUpload(false)
      }
    })
    e.target.value = ''
  }

  // Also allow uploading a file right inside "Buat Permintaan Barang" modal to fill item lines
  const handleModalFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setErrorMsg(null)
    parseFile(file, (rows) => {
      const codeMap = new Map(masterItems.map((m) => [m.item_code.toUpperCase(), m.id]))
      const seenCodes = new Set<string>()
      const newLines: { item_id: number; qty_requested: number }[] = []
      const quarantinedModal: string[] = []

      for (const r of rows) {
        const code = (r.item_code || '').toString().trim().toUpperCase()
        const qty = Number(r.qty_requested ?? r.qty ?? 0)
        const id = codeMap.get(code)
        if (!code || !id || qty <= 0) {
          if (code) quarantinedModal.push(`${code} (tidak valid / tidak ada di Master Item)`)
        } else if (seenCodes.has(code)) {
          quarantinedModal.push(`${code} (duplikat di file)`)
        } else {
          seenCodes.add(code)
          newLines.push({ item_id: id, qty_requested: qty })
        }
        if (!requesterName && (r.requester_name || r.klinik || r.faskes)) {
          setRequesterName((r.requester_name || r.klinik || r.faskes || '').toString().trim())
        }
        if (!destination && (r.destination || r.tujuan)) {
          setDestination((r.destination || r.tujuan || '').toString().trim())
        }
      }
      if (newLines.length > 0) {
        setLines(newLines)
        if (quarantinedModal.length > 0) {
          setErrorMsg(
            `${quarantinedModal.length} baris duplikat/tidak valid dikarantina (dilewati): ${quarantinedModal.join(', ')}. ${newLines.length} item valid tetap dimuat.`
          )
        }
      } else {
        setErrorMsg('Tidak ditemukan item_code valid yang sesuai Master Item pada file Excel tersebut.')
      }
    })
    e.target.value = ''
  }

  const handleExecuteBulkImport = async () => {
    if (uploadRows.length === 0) return
    setLoading(true)
    setErrorMsg(null)
    setSuccessMsg(null)

    const res = await bulkImportItemRequests(uploadRows)
    if (res.success) {
      const importedCount = res.count ?? 0
      const qCount = res.quarantinedCount ?? 0
      if (importedCount > 0 && qCount > 0) {
        setSuccessMsg(
          `Berhasil mengimpor ${importedCount} Permintaan Barang (${res.processedRows ?? importedCount} baris); ${qCount} baris sudah ada/duplikat/tidak valid dikarantina.`
        )
      } else if (importedCount === 0 && qCount > 0) {
        setErrorMsg(
          `Semua ${qCount} baris dikarantina (sudah ada/duplikat/tidak valid). Tidak ada permintaan baru dibuat.`
        )
      } else {
        setSuccessMsg(`Berhasil mengimpor ${importedCount} Permintaan Barang dari file!`)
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
      setErrorMsg(res.error || 'Gagal mengimpor file permintaan barang')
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

  const openCreateNewModal = () => {
    setErrorMsg(null)
    setEditingReqId(null)
    setRequesterName('')
    setDestination('')
    setPriority('NORMAL')
    setSourceZoneCode('')
    setRequestedDeliveryDate('')
    setNotes('')
    setLines([{ item_id: masterItems[0]?.id || 1, qty_requested: 50 }])
    setOpenCreateModal(true)
  }

  const openEditModal = (req: ItemRequestRecord) => {
    setErrorMsg(null)
    setEditingReqId(req.id)
    setRequesterName(req.requester_name)
    setDestination(req.destination)
    setPriority(req.priority || 'NORMAL')
    setSourceZoneCode(req.source_zone_code || '')
    setRequestedDeliveryDate(
      req.requested_delivery_date ? format(new Date(req.requested_delivery_date), 'yyyy-MM-dd') : ''
    )
    setNotes(req.notes || '')
    setLines(
      req.items.length > 0
        ? req.items.map((it) => ({ item_id: it.item.id, qty_requested: it.qty_requested }))
        : [{ item_id: masterItems[0]?.id || 1, qty_requested: 1 }]
    )
    setOpenCreateModal(true)
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setErrorMsg(null)
    setSuccessMsg(null)

    const res = editingReqId
      ? await updateItemRequest({
          id: editingReqId,
          requester_name: requesterName,
          destination,
          priority,
          source_zone_code: sourceZoneCode || null,
          requested_delivery_date: requestedDeliveryDate || undefined,
          notes,
          items: lines,
        })
      : await createItemRequest({
          requester_name: requesterName,
          destination,
          priority,
          source_zone_code: sourceZoneCode || null,
          requested_delivery_date: requestedDeliveryDate || undefined,
          notes,
          license_override:
            canOverrideLicense && createOverrideEnabled
              ? { enabled: true, reason: createOverrideReason }
              : undefined,
          items: lines,
        })

    if (res.success && res.data) {
      setSuccessMsg(
        editingReqId
          ? `Permintaan Barang ${res.data.request_number} berhasil diperbarui!`
          : `Permintaan Barang ${res.data.request_number} berhasil dibuat!`
      )
      setBlockedContactId(null)
      setCreateOverrideEnabled(false)
      setCreateOverrideReason('')
      setOpenCreateModal(false)
      setEditingReqId(null)
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal menyimpan permintaan barang')
      const bcId = (res as { blockedContactId?: number }).blockedContactId
      setBlockedContactId(bcId ?? null)
    }
    setLoading(false)
  }

  const runProcessToOutbound = async (
    req: ItemRequestRecord,
    shortageMode?: 'REJECT' | 'BACKORDER',
    licenseOverride?: { enabled: boolean; reason: string }
  ) => {
    setProcessingId(req.id)
    setShortagePromptReq(null)
    setErrorMsg(null)
    setSuccessMsg(null)
    setBlockedContactId(null)
    setBlockedProcessCtx(null)

    const res = await processItemRequestToOutbound(
      req.id,
      shortageMode || licenseOverride
        ? { shortageMode, license_override: licenseOverride }
        : undefined
    )
    if (res.success) {
      setRequests((prev) =>
        prev.map((r) =>
          r.id === req.id
            ? { ...r, status: 'PROCESSED', do_number: res.data?.do_number || r.do_number }
            : r
        )
      )
      setApjOverrideReason('')
      setSuccessMsg(
        res.data?.do_number
          ? res.backorderRequestNumber
            ? `Permintaan ${req.request_number} diproses sebagian menjadi DO ${res.data.do_number} — sisa dibuatkan Backorder ${res.backorderRequestNumber}.`
            : res.hasShortage
              ? `Permintaan ${req.request_number} diproses sebagian menjadi DO ${res.data.do_number} — kekurangan stok tercatat di Surat Penolakan.`
              : `Permintaan ${req.request_number} berhasil diproses menjadi DO ${res.data.do_number} (Alokasi FEFO)!`
          : res.backorderRequestNumber
            ? `Permintaan ${req.request_number} kosong — dibuatkan Backorder ${res.backorderRequestNumber}.`
            : `Permintaan ${req.request_number} diproses: seluruh item stok kosong — Surat Penolakan siap dicetak.`
      )
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal memproses ke Pengeluaran FEFO')
      const bcId = (res as { blockedContactId?: number }).blockedContactId
      if (bcId) {
        setBlockedContactId(bcId)
        setBlockedProcessCtx({ req, shortageMode })
      }
    }
    setProcessingId(null)
  }

  const handleConfirmRejectRequest = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!rejectTargetReq || !rejectReason.trim()) return
    setRejectingReq(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    const res = await rejectItemRequest(rejectTargetReq.id, rejectReason.trim())
    setRejectingReq(false)
    if (res.success) {
      const rejectedId = rejectTargetReq.id
      setRequests((prev) =>
        prev.map((r) => (r.id === rejectedId ? { ...r, status: 'REJECTED' } : r))
      )
      setSuccessMsg(`Permintaan ${rejectTargetReq.request_number} ditolak dan dipindahkan ke History.`)
      setRejectTargetReq(null)
      setRejectReason('')
      setBlockedContactId(null)
      setBlockedProcessCtx(null)
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal menolak permintaan barang')
    }
  }

  const getAtpForZone = (zoneCode?: string | null) =>
    zoneCode ? atpByZone[zoneCode.trim().toUpperCase()] || {} : atpByItemId

  const handleProcessToOutbound = async (req: ItemRequestRecord) => {
    const reqAtpMap = getAtpForZone(req.source_zone_code)
    const hasPredictedShortage = req.items.some(
      (it) => it.qty_requested > (reqAtpMap[it.item.id] || 0)
    )
    if (hasPredictedShortage) {
      setShortagePromptReq(req)
      return
    }
    await runProcessToOutbound(req)
  }

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto print:p-0 print:space-y-0 print:max-w-none">
      <div className="no-print flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Permintaan Barang (Material Requisition)
          </h1>
          <p className="text-sm text-slate-500">
            Daftar permintaan bahan dari Customer. Bisa input manual atau <strong>Upload Excel</strong>, lalu klik <strong>Proses DO</strong> untuk menerbitkan DO.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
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
              className="flex items-center gap-2 text-xs whitespace-nowrap"
            >
              <Upload className="h-4 w-4" /> Upload Excel
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => {
              const rows = filtered.flatMap((req) =>
                req.items.map((it) => ({
                  No_Permintaan: req.request_number,
                  Tanggal: format(new Date(req.request_date), 'yyyy-MM-dd HH:mm'),
                  Customer: req.requester_name,
                  Alamat_Customer: req.destination,
                  Prioritas: req.priority,
                  Status: req.status,
                  No_DO: req.do_number || '-',
                  Catatan: req.notes || '',
                  Kode_Item: it.item.item_code,
                  Nama_Barang: it.item.item_name,
                  Qty_Diminta: it.qty_requested,
                  UOM: it.item.uom,
                }))
              )
              exportSheetWithHeaders(
                rows,
                ['No_Permintaan', 'Tanggal', 'Customer', 'Alamat_Customer', 'Prioritas', 'Status', 'No_DO', 'Catatan', 'Kode_Item', 'Nama_Barang', 'Qty_Diminta', 'UOM'],
                'Permintaan_Barang',
                'permintaan_barang',
                view
              )
            }}
            className="flex items-center gap-2 text-xs whitespace-nowrap"
          >
            <Download className="h-4 w-4" /> Export Excel
          </Button>
          {canCreate && (
            <Button
              onClick={openCreateNewModal}
              className="flex items-center gap-2 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" /> Buat Permintaan Baru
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
        <div className="no-print p-3 bg-rose-50 text-rose-800 rounded-md border border-rose-200 text-sm space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            {blockedContactId && (
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/contacts?openLicense=${blockedContactId}`}
                  className="inline-flex items-center gap-1 rounded-md bg-white border border-rose-300 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  Perbarui Izin Kontak &rarr;
                </Link>
                {blockedProcessCtx && canProcess && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs border-rose-300 text-rose-700 hover:bg-rose-100"
                    onClick={() => {
                      setRejectTargetReq(blockedProcessCtx.req)
                      setRejectReason('Izin operasional customer sudah kadaluarsa (CDOB)')
                    }}
                  >
                    Tolak Permintaan
                  </Button>
                )}
              </div>
            )}
          </div>
          {blockedContactId && blockedProcessCtx && canOverrideLicense && (
            <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950 space-y-2">
              <div className="font-semibold">
                Override Khusus APJ / Admin (Tercatat di Audit Trail)
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  className="h-8 text-xs bg-white flex-1 min-w-[240px]"
                  placeholder="Wajib isi alasan override (mis. Surat Keterangan OSS No. ... sudah diterima APJ)"
                  value={apjOverrideReason}
                  onChange={(e) => setApjOverrideReason(e.target.value)}
                />
                <Button
                  type="button"
                  size="sm"
                  disabled={processingId === blockedProcessCtx.req.id || apjOverrideReason.trim().length < 5}
                  className="h-8 text-xs bg-amber-600 hover:bg-amber-700 text-white"
                  onClick={() =>
                    runProcessToOutbound(blockedProcessCtx.req, blockedProcessCtx.shortageMode, {
                      enabled: true,
                      reason: apjOverrideReason.trim(),
                    })
                  }
                >
                  Lanjutkan dengan Override APJ
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {quarantinedResult && (
        <ImportQuarantineResultPanel
          entity="item_requests"
          title="Karantina Upload Permintaan Barang"
          processedCount={quarantinedResult.processedCount}
          quarantined={quarantinedResult.rows}
          exportPrefix="upload_permintaan_barang"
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

      <div className="no-print flex flex-wrap lg:flex-nowrap items-center gap-2">
        <div className="relative flex-1 min-w-[190px] max-w-[260px]">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Cari No. Request, Customer, DO..."
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {view === 'history' && (
          <>
            <select
              aria-label="Filter Status History Permintaan"
              className="border border-slate-300 rounded-md px-2.5 py-2 text-xs bg-white h-10 w-[150px] shrink-0"
              value={historyStatusFilter}
              onChange={(e) =>
                setHistoryStatusFilter(e.target.value as 'ALL' | 'PROCESSED' | 'REJECTED')
              }
            >
              <option value="ALL">Semua Status</option>
              <option value="PROCESSED">Diproses (DO)</option>
              <option value="REJECTED">Ditolak (REJECTED)</option>
            </select>
            <select
              aria-label="Filter Customer History Permintaan"
              className="border border-slate-300 rounded-md px-2.5 py-2 text-xs bg-white h-10 max-w-[175px] shrink-0 truncate"
              value={historyCustomerFilter}
              onChange={(e) => setHistoryCustomerFilter(e.target.value)}
            >
              <option value="ALL">Semua Customer</option>
              {historyCustomers.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <div className="shrink-0">
              <HistoryDateFilter
                from={historyFrom}
                to={historyTo}
                onFromChange={setHistoryFrom}
                onToChange={setHistoryTo}
                defaultFrom={defaultRange.from}
                defaultTo={defaultRange.to}
                labelPrefix="History Permintaan"
              />
            </div>
          </>
        )}
      </div>

      <ViewTabs
        value={view}
        onChange={setView}
        activeCount={activeCount}
        historyCount={historyCount}
        activeLabel="Active (Menunggu Diproses)"
        historyLabel="History (Selesai & Ditolak)"
      />

      <Card className="no-print">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base">
            Daftar Permintaan Barang ({filtered.length})
          </CardTitle>
          <PageSizeSelect id="req-page-size" value={reqPag.pageSize} onChange={reqPag.setPageSize} />
        </CardHeader>
        <CardContent>
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>No. Permintaan</TableHead>
                  <TableHead>Tujuan &amp; Catatan</TableHead>
                  <TableHead className="text-center">Prioritas</TableHead>
                  <TableHead className="text-center">Jumlah Item</TableHead>
                  <TableHead>{view === 'active' ? 'Status' : 'Status / No. DO'}</TableHead>
                  <TableHead>Tanggal</TableHead>
                  <TableHead className="text-center">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {reqPag.paginatedItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center py-6 text-slate-400">
                      Belum ada data permintaan barang pada tab ini
                    </TableCell>
                  </TableRow>
                ) : (
                  reqPag.paginatedItems.map((req) => (
                    <TableRow key={req.id}>
                      <TableCell className="font-mono text-xs font-bold text-blue-700">
                        <div>{req.request_number}</div>
                        {req.source_zone_code && (
                          <Badge className="text-[10px] font-sans mt-0.5 bg-indigo-100 text-indigo-800 border-indigo-200 hover:bg-indigo-100">
                            {req.source_zone_code.includes('-') ? `BIN ${req.source_zone_code}` : `ZONA ${req.source_zone_code}`} (RAB)
                          </Badge>
                        )}
                        {req.parent_request_id && (
                          <Badge variant="warning" className="text-[10px] mt-0.5">
                            Backorder
                          </Badge>
                        )}
                        {req.requested_delivery_date && (
                          <div className="text-[10px] font-sans font-normal text-slate-500 mt-0.5">
                            Kirim: {format(new Date(req.requested_delivery_date), 'dd/MM/yyyy')}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-xs max-w-[280px]">
                        <div className="font-semibold text-slate-900">{req.requester_name}</div>
                        <div className="text-[11px] text-slate-600 whitespace-normal break-words leading-snug mt-0.5">
                          {req.destination}
                        </div>
                        {req.notes && (
                          <div className="text-[11px] text-amber-800 bg-amber-50/80 border border-amber-200/70 rounded px-1.5 py-0.5 mt-1 whitespace-normal break-words leading-snug">
                            Catatan: {req.notes}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge variant={req.priority === 'URGENT' ? 'danger' : 'secondary'}>
                          {req.priority}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-center font-mono text-xs">
                        {req.items.length} SKU (
                        {req.items.reduce((a, i) => a + i.qty_requested, 0).toLocaleString('id-ID')})
                      </TableCell>
                      <TableCell className="text-left">
                        {req.status === 'PROCESSED' ? (
                          <div className="space-y-1">
                            <Badge variant="success">PROCESSED</Badge>
                            {req.do_number ? (
                              <div className="flex flex-col gap-0.5 font-mono text-[11px] text-slate-700">
                                {req.do_number
                                  .split(',')
                                  .map((d) => d.trim())
                                  .filter(Boolean)
                                  .map((doNo) => (
                                    <span key={doNo}>{doNo}</span>
                                  ))}
                              </div>
                            ) : (
                              <div className="text-[11px] text-rose-600">Ditolak (Stok kosong)</div>
                            )}
                          </div>
                        ) : req.status === 'REJECTED' ? (
                          <div className="space-y-1">
                            <Badge variant="danger">REJECTED</Badge>
                            <div className="text-[10px] text-rose-700">Ditolak (Izin / Admin)</div>
                          </div>
                        ) : (
                          <Badge variant="warning">OPEN</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-slate-500">
                        {format(new Date(req.request_date), 'dd/MM/yyyy HH:mm')}
                      </TableCell>
                      <TableCell className="text-right space-x-1.5 whitespace-nowrap">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setDetailReq(req)}
                          className="h-8 gap-1 text-xs"
                        >
                          <Eye className="h-3.5 w-3.5" /> Detail
                        </Button>
                        {req.status === 'OPEN' && canEdit && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openEditModal(req)}
                            className="h-8 gap-1 text-xs"
                          >
                            <Pencil className="h-3.5 w-3.5" /> Edit
                          </Button>
                        )}
                        {req.status === 'PROCESSED' && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setPrintReq(req)
                              setMeasuredPagesByDoc(null)
                              setPrintTriggerId((c) => c + 1)
                            }}
                            className="h-8 gap-1 text-xs"
                          >
                            <Printer className="h-3.5 w-3.5" /> Cetak Formulir
                          </Button>
                        )}
                        {req.status === 'OPEN' && canProcess && (
                          <>
                            <Button
                              size="sm"
                              disabled={processingId === req.id}
                              onClick={() => handleProcessToOutbound(req)}
                              className="h-8 gap-1 text-xs"
                            >
                              <ArrowRightCircle className="h-3.5 w-3.5" />
                              {processingId === req.id ? 'Memproses...' : 'Proses DO'}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={processingId === req.id}
                              onClick={() => {
                                setRejectTargetReq(req)
                                setRejectReason('')
                              }}
                              className="h-8 text-xs text-rose-600 border-rose-200 hover:bg-rose-50"
                            >
                              Tolak
                            </Button>
                          </>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
          <TablePaginationFooter
            totalItems={reqPag.totalItems}
            pageSize={reqPag.pageSize}
            currentPage={reqPag.currentPage}
            onPageChange={reqPag.setCurrentPage}
            itemLabel="permintaan"
          />
        </CardContent>
      </Card>

      {/* MODAL UPLOAD EXCEL */}
      <Dialog open={openUploadModal} onOpenChange={setOpenUploadModal}>
        <DialogContent className="max-w-3xl" onClose={() => setOpenUploadModal(false)}>
          <DialogHeader>
            <DialogTitle>Upload Permintaan Barang (Excel)</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-xs text-slate-600">
              Format kolom Excel: <code className="bg-slate-100 px-1.5 py-0.5 rounded font-mono">requester_name, destination, priority, notes, item_code, qty_requested</code>. Baris dengan pemohon & tujuan yang sama akan otomatis digabung menjadi 1 dokumen Permintaan Barang.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={downloadRequestTemplate}
                className="gap-1.5 text-xs"
              >
                <Download className="h-3.5 w-3.5" /> Download Template Excel (.xlsx)
              </Button>
              <label className="inline-flex items-center gap-2 px-3 py-1.5 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-md cursor-pointer text-xs font-medium border border-blue-200">
                <Upload className="h-3.5 w-3.5" /> Pilih File Excel (.xlsx)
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
                  const req = s(row.requester_name ?? row.klinik ?? row.faskes)
                  const c = s(row.item_code)
                  return req && c ? `${req} / ${c}` : req || c || `Baris ${idx + 1}`
                }}
                exportPrefix="upload_permintaan_barang"
              />
            )}

            {uploadRows.length > 0 && (
              <div className="border rounded-md max-h-64 overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-xs">#</TableHead>
                      <TableHead className="text-xs">Pemohon / Faskes</TableHead>
                      <TableHead className="text-xs">Tujuan</TableHead>
                      <TableHead className="text-xs">Prioritas</TableHead>
                      <TableHead className="text-xs">Kode Item</TableHead>
                      <TableHead className="text-xs text-right">Qty</TableHead>
                      <TableHead className="text-xs">Validasi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {uploadRows.map((r, i) => {
                      const detail = uploadValidation?.details[i]
                      const isQuarantined = detail?.status === 'QUARANTINE'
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
                          <TableCell className="text-xs font-semibold">
                            {r.requester_name || r.klinik || r.faskes || '-'}
                          </TableCell>
                          <TableCell className="text-xs">{r.destination || r.tujuan || '-'}</TableCell>
                          <TableCell className="text-xs font-mono">{r.priority || 'NORMAL'}</TableCell>
                          <TableCell className="text-xs font-mono font-bold">{r.item_code || '-'}</TableCell>
                          <TableCell className="text-xs font-mono text-right">
                            {String(r.qty_requested ?? r.qty ?? 0)}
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

      {/* MODAL PILIH BACKORDER SAAT STOK KURANG */}
      <Dialog
        open={shortagePromptReq !== null}
        onOpenChange={(open) => !open && setShortagePromptReq(null)}
      >
        <DialogContent className="max-w-lg" onClose={() => setShortagePromptReq(null)}>
          <DialogHeader>
            <DialogTitle>Stok ATP Tidak Mencukupi ({shortagePromptReq?.request_number})</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-xs text-slate-700 py-1">
            <p>
              Sebagian item pada permintaan ini melebihi stok{' '}
              {shortagePromptReq?.source_zone_code ? (
                <strong>
                  khusus {shortagePromptReq.source_zone_code.includes('-') ? 'Bin' : 'Zona'}{' '}
                  {shortagePromptReq.source_zone_code} (RAB)
                </strong>
              ) : (
                'salable reguler'
              )}{' '}
              yang tersedia (ATP):
            </p>
            <div className="border rounded-md divide-y max-h-48 overflow-y-auto">
              {(shortagePromptReq?.items || []).map((it) => {
                const reqAtpMap = getAtpForZone(shortagePromptReq?.source_zone_code)
                const atp = reqAtpMap[it.item.id] ?? 0
                const short = Math.max(0, it.qty_requested - atp)
                return (
                  <div key={it.id} className="flex items-center justify-between px-3 py-2">
                    <span className="font-medium truncate pr-2">
                      {it.item.item_code} — {it.item.item_name}
                    </span>
                    <span className="font-mono shrink-0">
                      Minta {it.qty_requested} · ATP {atp}
                      {short > 0 && <span className="text-rose-600 font-bold"> (Kurang {short})</span>}
                    </span>
                  </div>
                )
              })}
            </div>
            <p className="text-slate-500">Pilih perlakuan untuk sisa qty yang kurang:</p>
          </div>
          <DialogFooter className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setShortagePromptReq(null)}>
              Batal
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={processingId !== null}
              onClick={() => shortagePromptReq && runProcessToOutbound(shortagePromptReq, 'REJECT')}
              className="text-rose-700 border-rose-200 hover:bg-rose-50"
            >
              DO Parsial + Tolak Sisa
            </Button>
            <Button
              type="button"
              disabled={processingId !== null}
              onClick={() => shortagePromptReq && runProcessToOutbound(shortagePromptReq, 'BACKORDER')}
              className="bg-blue-600 hover:bg-blue-700 text-white"
            >
              DO Parsial + Buat Backorder
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL BUAT / EDIT PERMINTAAN BARANG */}
      <Dialog
        open={openCreateModal}
        onOpenChange={(open) => {
          setOpenCreateModal(open)
          if (!open) setEditingReqId(null)
        }}
      >
        <DialogContent
          className="max-w-2xl"
          onClose={() => {
            setOpenCreateModal(false)
            setEditingReqId(null)
          }}
        >
          <form onSubmit={handleCreate}>
            <DialogHeader>
              <DialogTitle>
                {editingReqId ? 'Edit Permintaan Barang' : 'Buat Permintaan Barang Baru'}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              {customers.length > 0 && (
                <div>
                  <Label>Pilih Cepat dari Kontak Customer</Label>
                  <SearchableSelect
                    className="mt-1 py-2 bg-slate-50"
                    value={customers.find((x) => x.name === requesterName)?.id ? String(customers.find((x) => x.name === requesterName)!.id) : ''}
                    onChange={(val) => {
                      const c = customers.find((x) => x.id === Number(val))
                      if (c) {
                        setRequesterName(c.name)
                        if (c.address) setDestination(c.address)
                      }
                    }}
                    placeholder="-- Cari & Pilih Customer (Otomatis Isi Nama & Alamat) --"
                    searchPlaceholder="Ketik kode, nama klinik/RS, atau alamat..."
                    options={customers.map((c) => ({
                      value: String(c.id),
                      label: `${c.contact_code} — ${c.name}`,
                      sublabel: c.address || '-',
                      searchText: `${c.contact_code} ${c.name} ${c.address || ''}`,
                    }))}
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Nama Customer</Label>
                  <Input
                    required
                    placeholder="e.g. RS Siloam Kebon Jeruk"
                    value={requesterName}
                    onChange={(e) => setRequesterName(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Alamat / Tujuan Pengiriman</Label>
                  <Input
                    required
                    placeholder="e.g. Jakarta Barat"
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                  />
                </div>
              </div>

              {(() => {
                const selectedCust = customers.find(
                  (c) => c.name.trim().toLowerCase() === requesterName.trim().toLowerCase()
                )
                const latestByType = new Map<string, (typeof customers)[number]['licenses'] extends (infer U)[] | undefined ? U : never>()
                for (const lic of selectedCust?.licenses || []) {
                  const k = (lic.license_type || 'LAINNYA').toUpperCase()
                  const prev = latestByType.get(k)
                  if (!prev || new Date(lic.expiry_date) > new Date(prev.expiry_date)) {
                    latestByType.set(k, lic)
                  }
                }
                const alertLicenses = Array.from(latestByType.values())
                  .map((lic) => ({
                    lic,
                    evalRes: evaluateLicenseStatus(lic.expiry_date, warehouseConfig.license_alert_days, undefined, {
                      renewal_status: lic.renewal_status,
                      grace_until: lic.grace_until,
                    }),
                  }))
                  .filter((x) => x.evalRes.status !== 'VALID')
                if (alertLicenses.length === 0) return null
                const hasExpired = alertLicenses.some((x) => x.evalRes.status === 'EXPIRED')
                return (
                  <div
                    className={`rounded-md border p-2.5 text-xs space-y-2 ${
                      hasExpired
                        ? 'border-red-300 bg-red-50 text-red-800'
                        : 'border-amber-300 bg-amber-50 text-amber-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {hasExpired
                            ? warehouseConfig.block_expired_license_tx
                              ? 'Izin Customer Sudah Kadaluarsa (Pembuatan Permintaan Diblokir):'
                              : 'Peringatan: Izin Customer Sudah Kadaluarsa:'
                            : 'Peringatan Perizinan Customer (Mendekati ED / Masa Tenggang OSS):'}
                        </span>
                      </div>
                      {selectedCust && (
                        <Link
                          href={`/contacts?openLicense=${selectedCust.id}`}
                          className="inline-flex items-center gap-1 rounded bg-white border border-current/30 px-2 py-0.5 text-[11px] font-semibold hover:opacity-80"
                        >
                          Perbarui Izin Kontak &rarr;
                        </Link>
                      )}
                    </div>
                    <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                      {alertLicenses.map(({ lic, evalRes }) => (
                        <li key={lic.id}>
                          {getLicenseTypeLabel(lic.license_type)} ({lic.license_number}) — ED{' '}
                          {format(new Date(lic.expiry_date), 'dd MMM yyyy')} (
                          {evalRes.status === 'IN_RENEWAL'
                            ? `Dalam Proses Perpanjangan OSS — tenggang s.d. ${lic.grace_until ? format(new Date(lic.grace_until), 'dd MMM yyyy') : '-'}`
                            : evalRes.daysLeft < 0
                              ? `lewat ${Math.abs(evalRes.daysLeft)} hari`
                              : `sisa ${evalRes.daysLeft} hari`}
                          )
                        </li>
                      ))}
                    </ul>
                    {hasExpired && warehouseConfig.block_expired_license_tx && canOverrideLicense && !editingReqId && (
                      <div className="rounded border border-amber-300 bg-white/80 p-2 text-amber-950 space-y-1.5">
                        <label className="flex items-center gap-2 font-semibold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={createOverrideEnabled}
                            onChange={(e) => setCreateOverrideEnabled(e.target.checked)}
                          />
                          Override Izin Kadaluarsa (Khusus APJ / Admin — tercatat di Audit Trail)
                        </label>
                        {createOverrideEnabled && (
                          <Input
                            required
                            className="h-8 text-xs bg-white"
                            placeholder="Alasan override wajib diisi (mis. Surat Keterangan OSS sudah diterima APJ)"
                            value={createOverrideReason}
                            onChange={(e) => setCreateOverrideReason(e.target.value)}
                          />
                        )}
                      </div>
                    )}
                  </div>
                )
              })()}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <Label>Prioritas Permintaan</Label>
                  <select
                    className="w-full mt-1 border border-slate-300 rounded-md p-2 text-xs bg-white h-10"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                  >
                    <option value="NORMAL">NORMAL (Reguler)</option>
                    <option value="URGENT">URGENT / CITO (Prioritas Tinggi)</option>
                  </select>
                </div>
                <div>
                  <Label>Tanggal Kirim Diminta</Label>
                  <Input
                    type="date"
                    className="mt-1 h-10 text-xs"
                    value={requestedDeliveryDate}
                    onChange={(e) => setRequestedDeliveryDate(e.target.value)}
                  />
                </div>
                <div>
                  <Label>Catatan (Opsional)</Label>
                  <Input
                    className="mt-1 h-10 text-xs"
                    placeholder="e.g. Kebutuhan stok rawat inap"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
              </div>

              {dedicatedZones.length > 0 && (
                <div className="rounded-md border border-indigo-200 bg-indigo-50/50 p-3">
                  <Label htmlFor="source_zone_select" className="text-xs font-semibold text-indigo-950">
                    Sumber Pengambilan Stok (FEFO)
                  </Label>
                  <select
                    id="source_zone_select"
                    className="w-full mt-1 border border-indigo-300 rounded-md p-2 text-xs bg-white h-9"
                    value={sourceZoneCode}
                    onChange={(e) => setSourceZoneCode(e.target.value)}
                  >
                    <option value="">Stok Reguler — FEFO Otomatis (Rak Salable Umum)</option>
                    {dedicatedZones.map((z) => (
                      <option key={z.zone_code} value={z.zone_code}>
                        {z.zone_code} — {z.zone_name}
                      </option>
                    ))}
                  </select>
                  {sourceZoneCode && (
                    <p className="mt-1 text-[11px] text-indigo-800">
                      Ketat hanya menarik dari <strong>{sourceZoneCode}</strong> (tidak menyentuh bin RAB lain maupun stok reguler). Jika stok kurang, tersedia pilihan <strong>Backorder</strong> atau <strong>Tolak Sisa</strong>.
                    </p>
                  )}
                </div>
              )}

              <div className="border-t pt-3">
                <div className="flex justify-between items-center mb-2">
                  <h4 className="text-sm font-semibold text-slate-800">Daftar Item yang Diminta</h4>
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
                      onClick={handleAddLine}
                      className="h-8 gap-1 text-xs"
                    >
                      <Plus className="h-3.5 w-3.5" /> Tambah Baris
                    </Button>
                  </div>
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {lines.map((row, idx) => {
                    const activeAtpMap = getAtpForZone(sourceZoneCode || null)
                    const atp = activeAtpMap[row.item_id] ?? 0
                    const isShort = row.qty_requested > atp
                    return (
                      <div key={idx} className="flex items-center gap-2 bg-slate-50 p-2 rounded-md border">
                        <div className="flex-1 min-w-0">
                          <SearchableSelect
                            value={String(row.item_id || '')}
                            onChange={(val) => {
                              const updated = [...lines]
                              updated[idx].item_id = Number(val)
                              setLines(updated)
                            }}
                            placeholder="Cari & pilih item..."
                            searchPlaceholder="Ketik kode SKU atau nama obat/alkes..."
                            options={masterItems.map((item) => {
                              const itemAtp = activeAtpMap[item.id] ?? 0
                              return {
                                value: String(item.id),
                                label: `${item.item_code} - ${item.item_name} (${item.uom})`,
                                sublabel: sourceZoneCode
                                  ? `Stok ${sourceZoneCode}: ${itemAtp.toLocaleString('id-ID')} ${item.uom}`
                                  : `Stok ATP: ${itemAtp.toLocaleString('id-ID')} ${item.uom}`,
                                searchText: `${item.item_code} ${item.item_name}`,
                              }
                            })}
                          />
                        </div>
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded border whitespace-nowrap ${
                            isShort
                              ? 'bg-rose-50 text-rose-700 border-rose-200 font-semibold'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          }`}
                        >
                          {sourceZoneCode ? sourceZoneCode : 'ATP'}: {atp.toLocaleString('id-ID')}
                        </span>
                        <div className="w-24">
                          <Input
                            type="number"
                            min={1}
                            required
                            className="h-8 text-xs font-mono"
                            value={row.qty_requested}
                            onChange={(e) => {
                              const updated = [...lines]
                              updated[idx].qty_requested = Number(e.target.value)
                              setLines(updated)
                            }}
                          />
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleRemoveLine(idx)}
                          disabled={lines.length === 1}
                          className="h-8 w-8 p-0 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setOpenCreateModal(false)
                  setEditingReqId(null)
                }}
              >
                Batal
              </Button>
              <Button type="submit" disabled={loading}>
                {loading
                  ? 'Menyimpan...'
                  : editingReqId
                    ? 'Simpan Perubahan'
                    : 'Simpan Permintaan Barang'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL DETAIL */}
      <Dialog open={!!detailReq} onOpenChange={(open) => !open && setDetailReq(null)}>
        <DialogContent className="max-w-xl" onClose={() => setDetailReq(null)}>
          {detailReq && (
            <div>
              <DialogHeader>
                <div className="flex items-center justify-between pr-6">
                  <DialogTitle>Detail Permintaan: {detailReq.request_number}</DialogTitle>
                  <Badge variant={detailReq.status === 'PROCESSED' ? 'success' : 'warning'}>
                    {detailReq.status}
                  </Badge>
                </div>
              </DialogHeader>
              <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-3 rounded-md mb-4 border">
                <div>
                  <span className="text-slate-500">Pemohon: </span>
                  <strong>{detailReq.requester_name}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Tujuan: </span>
                  <strong>{detailReq.destination}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Prioritas: </span>
                  <strong>{detailReq.priority}</strong>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-500">Catatan: </span>
                  <strong>{detailReq.notes || '-'}</strong>
                </div>
                <div>
                  <span className="text-slate-500">No. DO: </span>
                  <strong className="font-mono text-blue-700">{detailReq.do_number || '-'}</strong>
                </div>
              </div>
              <div className="border rounded-md overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Kode Item</TableHead>
                      <TableHead>Nama Obat / Alkes</TableHead>
                      <TableHead className="text-right">Qty Diminta</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {detailReq.items.map((line) => (
                      <TableRow key={line.id}>
                        <TableCell className="font-mono text-xs font-bold">
                          {line.item.item_code}
                        </TableCell>
                        <TableCell className="text-xs">{line.item.item_name}</TableCell>
                        <TableCell className="text-right font-mono text-xs font-bold">
                          {line.qty_requested.toLocaleString('id-ID')} {line.item.uom}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <DialogFooter className="flex justify-between sm:justify-between">
                {detailReq.status === 'PROCESSED' ? (
                  <Button
                    variant="outline"
                    onClick={() => {
                      const target = detailReq
                      setDetailReq(null)
                      setPrintReq(target)
                      setMeasuredPagesByDoc(null)
                      setPrintTriggerId((c) => c + 1)
                    }}
                    className="gap-1.5"
                  >
                    <Printer className="h-4 w-4" /> Cetak Formulir
                  </Button>
                ) : (
                  <span className="text-xs text-slate-500">
                    Formulir hanya dapat dicetak setelah diproses FEFO (sudah ada batch &amp; ED).
                  </span>
                )}
                <Button variant="outline" onClick={() => setDetailReq(null)}>
                  Tutup
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* PRINT VIEW — FORMAL DO POM / SURAT JALAN & TANDA TERIMA KLINIK (+ SURAT PENOLAKAN BILA ADA KEKURANGAN) */}
      {printReq && (() => {
        const docsToPrint: PrintDoc[] =
          printReq.print_docs && printReq.print_docs.length > 0
            ? printReq.print_docs
            : printReq.print_lines.length > 0
            ? [{ do_number: printReq.do_number || printReq.request_number, lines: printReq.print_lines }]
            : []
        const printTimestampLabel = format(new Date(), 'dd-MMM-yy HH:mm')

        const renderDOHeader = (doc: PrintDoc) => (
          <>
            {/* Top Header Band (Company + Barcode) */}
            <div className="flex justify-between items-start gap-4 mb-3">
              {/* Left: Logo + Company CDOB Info */}
              <div className="max-w-[58%]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logo-pt.png"
                  alt={warehouseConfig.company_name || 'PT. MEDIKA NUSANTARA DEMO'}
                  className="h-[15px] w-auto max-w-full object-contain object-left mb-1.5 block"
                />
                <div className="text-[10.5px] leading-snug">
                  <div>{warehouseConfig.address}</div>
                  <div>Izin Cabang PBF : {warehouseConfig.izin_pbf || ''}</div>
                  <div>Izin Cabang PAK : {warehouseConfig.izin_pak || ''}</div>
                  {warehouseConfig.cdob_ccp_active !== false && (
                    <div>No. Sertifikasi CDOB CCP : {warehouseConfig.cdob_ccp || ''}</div>
                  )}
                  <div>No. Sertifikasi CDOB : {warehouseConfig.cdob_lainnya || ''}</div>
                  {warehouseConfig.cdakb_active !== false && (
                    <div>No. Sertifikasi CDAKB : {warehouseConfig.cdakb_number || ''}</div>
                  )}
                </div>
              </div>

              {/* Right: Barcode */}
              <div className="text-right flex flex-col items-end">
                <Code128Barcode value={doc.do_number} />
              </div>
            </div>

            {/* Customer Block + Document Metadata Grid (repeating header on each page) */}
            <div className="grid grid-cols-12 gap-2 text-[11px] mb-2 leading-snug">
              <div className="col-span-6">
                <table className="w-full">
                  <tbody>
                    <tr>
                      <td className="w-20 align-middle font-semibold">Customer</td>
                      <td className="w-3 align-middle">:</td>
                      <td className="font-bold uppercase">{printReq.requester_name}</td>
                    </tr>
                    <tr>
                      <td className="align-middle font-semibold">Alamat</td>
                      <td className="align-middle">:</td>
                      <td className="uppercase">
                        {printReq.destination}
                        {printReq.customer_phone ? ` . Telp : ${printReq.customer_phone}` : ''}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="col-span-3">
                <table className="w-full">
                  <tbody>
                    <tr>
                      <td className="w-14 font-semibold">Nomor</td>
                      <td className="w-2">:</td>
                      <td className="font-mono font-bold">{doc.do_number}</td>
                    </tr>
                    <tr>
                      <td className="font-semibold">Tanggal</td>
                      <td>:</td>
                      <td className="font-mono uppercase">
                        {format(new Date(printReq.request_date), 'dd-MMM-yy HH:mm')}
                      </td>
                    </tr>
                    <tr>
                      <td className="align-middle font-semibold">Notes</td>
                      <td className="align-middle">:</td>
                      <td className="font-mono uppercase break-words">{printReq.notes || '-'}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="col-span-3">
                <table className="w-full">
                  <tbody>
                    <tr>
                      <td className="w-16 font-semibold">No. Po/Req</td>
                      <td className="w-2">:</td>
                      <td className="font-mono">{printReq.request_number}</td>
                    </tr>
                    <tr>
                      <td className="font-semibold">Tgl Cetak</td>
                      <td>:</td>
                      <td className="font-mono uppercase">{printTimestampLabel}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )

        const renderTableHeaderRow = () => (
          <tr className="border-b border-black font-bold uppercase">
            <th className="border-r border-black px-2 py-1 text-center w-8">No</th>
            <th className="border-r border-black px-2 py-1 text-left">NAMA BARANG</th>
            <th className="border-r border-black px-2 py-1 text-right w-14">QTY</th>
            <th className="border-r border-black px-2 py-1 text-center w-16">UOM</th>
            <th className="border-r border-black px-2 py-1 text-left w-28">BATCH</th>
            <th className="border-r border-black px-2 py-1 text-center w-20">ED</th>
            <th className="border-r border-black px-2 py-1 text-center w-24">LOKASI BIN</th>
            <th className="px-2 py-1 text-right w-32">TOTAL HARGA</th>
          </tr>
        )

        const renderItemRow = (line: PrintLine, displayIndex: number) => (
          <tr
            key={displayIndex}
            data-measure-row=""
            className="align-middle break-inside-avoid"
            style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
          >
            <td className="border-r border-black px-2 py-1 text-center font-mono">
              {displayIndex + 1}
            </td>
            <td className={`border-r border-black px-2 py-1 uppercase ${line.is_ccp ? 'font-bold' : 'font-medium'}`}>
              {line.item_name}{line.is_ccp ? ' *' : ''}
            </td>
            <td className="border-r border-black px-2 py-1 text-right font-mono font-bold">
              {line.qty.toLocaleString('id-ID')}
            </td>
            <td className="border-r border-black px-2 py-1 text-center uppercase">
              {line.uom}
            </td>
            <td className="border-r border-black px-2 py-1 font-mono uppercase">
              {line.batch_number}
            </td>
            <td className="border-r border-black px-2 py-1 text-center font-mono uppercase">
              {line.expired_date
                ? format(new Date(line.expired_date), 'MMM-yy').toUpperCase()
                : '-'}
            </td>
            <td className="border-r border-black px-2 py-1 text-center font-mono font-bold">
              {line.locator}
            </td>
            <td className="px-2 py-1 text-right font-mono font-semibold">
              Rp {(Number(line.qty || 0) * getLineUnitPrice(line)).toLocaleString('id-ID', { maximumFractionDigits: 2 })}
            </td>
          </tr>
        )

        const renderSignatureBlock = (doc: PrintDoc) => (
          <div
            className="break-inside-avoid"
            style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
          >
            <div
              className="grid grid-cols-12 gap-4 text-[11px] leading-snug pt-1 break-inside-avoid"
              style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
            >
              {/* Left: Diperiksa APJ Pharma */}
              <div
                className="col-span-4 flex flex-col justify-between break-inside-avoid"
                style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
              >
                <div>
                  <div>Diperiksa</div>
                  {(() => {
                    const isAlkesPrint =
                      doc.lines.length > 0 &&
                      doc.lines.every(
                        (l) => (l.item_category || '').trim().toUpperCase() === 'ALKES'
                      )
                    return isAlkesPrint ? (
                      <>
                        <div className="font-semibold">
                          Penanggung Jawab Alkes : {warehouseConfig.pjt_alkes_name || warehouseConfig.apj_name}
                        </div>
                        <div className="text-[10px]">
                          SIPA : {warehouseConfig.pjt_alkes_sip || warehouseConfig.apj_sipa}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="font-semibold">
                          Apoteker : {warehouseConfig.apj_name}
                        </div>
                        <div className="text-[10px]">
                          STRA : {warehouseConfig.apj_stra || warehouseConfig.apj_sipa}
                        </div>
                      </>
                    )
                  })()}
                </div>
                <div className="mt-auto pt-16">
                  <div className="border-t border-black w-48" />
                  <div className="h-4 pt-0.5 text-[10px]">&nbsp;</div>
                </div>
              </div>

              {/* Center: Receiver Signature Block */}
              <div
                className="col-span-5 flex flex-col justify-between break-inside-avoid"
                style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
              >
                <div>
                  <div className="font-semibold">
                    Barang telah diterima dalam kondisi baik
                  </div>
                  <div>Diterima,</div>
                  <div>APJ/Penerima : ........................................................</div>
                  <div>SIKA/SIPA &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;: ........................................................</div>
                </div>
                <div className="mt-auto pt-16">
                  <div className="border-t border-black w-56" />
                  <div className="h-4 pt-0.5 text-[10px] text-center w-56 whitespace-nowrap">
                    Tanda Tangan, Nama Terang & Stempel
                  </div>
                </div>
              </div>

              {/* Right: Arrival Date, Time & Cold-Chain Temperature Check */}
              <div
                className="col-span-3 break-inside-avoid"
                style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
              >
                <table className="w-full text-[11px]">
                  <tbody>
                    <tr>
                      <td className="py-1 font-medium">Tgl. Terima</td>
                      <td className="py-1">: ........................</td>
                    </tr>
                    <tr>
                      <td className="py-1 font-medium">Jam Terima</td>
                      <td className="py-1">: ........................</td>
                    </tr>
                    <tr>
                      <td className="py-1 font-medium">Suhu Kirim / Terima</td>
                      <td className="py-1">: ........... / ........... °C</td>
                    </tr>
                    <tr>
                      <td className="py-1 font-medium">Suhu Min/Max</td>
                      <td className="py-1">: ........... / ........... °C</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
            <div className="mt-3 pt-1.5 border-t border-dashed border-black text-[9.5px] leading-tight flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5">
              <span className="font-bold uppercase tracking-wide">Distribusi Dokumen:</span>
              <span>
                <strong>Putih</strong> : Customer &nbsp;|&nbsp; <strong>Pink</strong> : Arsip Gudang &nbsp;|&nbsp; <strong>Kuning</strong> : Ekspedisi
              </span>
            </div>
          </div>
        )

        const renderDOFooter = (doc: PrintDoc, pageNumber: number, totalPages: number) => (
          <div className="mt-2 pt-1.5 border-t border-black/40 text-[9.5px] leading-tight flex items-center justify-between font-mono">
            <span>
              No. DO: <strong>{doc.do_number}</strong> &nbsp;|&nbsp; No. Req: {printReq.request_number}
            </span>
            <span>
              Halaman <strong>{pageNumber} / {totalPages}</strong>
            </span>
          </div>
        )

        return (
        <>
        {/* Off-screen exact-width DOM measurement stage for automatic page filling */}
        <div
          ref={measureContainerRef}
          aria-hidden="true"
          className="no-print fixed -left-[9999px] top-0 w-[186mm] opacity-0 pointer-events-none bg-white text-black font-sans"
        >
          <div ref={heightProbeRef} style={{ height: '266mm', width: '1px', position: 'absolute', top: 0, left: 0 }} />
          {docsToPrint.map((doc, docIdx) => (
            <div key={`measure-${doc.do_number}-${docIdx}`} data-measure-doc={docIdx}>
              <div data-measure-header="">{renderDOHeader(doc)}</div>
              <div className="border border-black mb-2">
                <table className="w-full border-collapse text-[11px]">
                  <thead data-measure-thead="">{renderTableHeaderRow()}</thead>
                  <tbody>{doc.lines.map((line, i) => renderItemRow(line, i))}</tbody>
                  <tfoot data-measure-total="" style={{ display: 'table-row-group' }}>
                    <tr className="border-t border-black bg-slate-100 font-bold">
                      <td colSpan={7} className="border-r border-black px-2 py-1 text-right uppercase">
                        TOTAL
                      </td>
                      <td className="px-2 py-1 text-right font-mono">Rp 0</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <div data-measure-sig="">{renderSignatureBlock(doc)}</div>
              <div data-measure-footer="">{renderDOFooter(doc, 1, 1)}</div>
            </div>
          ))}
        </div>

        <div className="print-only p-0 text-black bg-white w-full font-sans">
          <div>
          {docsToPrint.flatMap((doc, docIdx) => {
            const docKey = `${doc.do_number || 'DOC'}-${docIdx}`
            const pages = measuredPagesByDoc?.[docKey] || [
              {
                pageNumber: 1,
                totalPages: 1,
                startIndex: 0,
                items: doc.lines,
                isLastPage: true,
              },
            ]
            const docTotalAmount = doc.lines.reduce(
              (acc, line) => acc + Number(line.qty || 0) * getLineUnitPrice(line),
              0
            )
            return pages.map((page) => (
          <div key={`${doc.do_number || docIdx}-p${page.pageNumber}`} className="print-do-page">
            <div>
              {renderDOHeader(doc)}

              {/* Main Item Table with Full-Height Vertical Column Lines */}
              <div className="border border-black mb-2">
                <table className="w-full border-collapse text-[11px]">
                  <thead>{renderTableHeaderRow()}</thead>
                  <tbody>
                    {page.items.map((line, i) => renderItemRow(line, page.startIndex + i))}
                  </tbody>
                  {page.isLastPage && (
                    <tfoot style={{ display: 'table-row-group' }}>
                      <tr className="border-t border-black bg-slate-100 font-bold">
                        <td colSpan={7} className="border-r border-black px-2 py-1 text-right uppercase">
                          TOTAL
                        </td>
                        <td className="px-2 py-1 text-right font-mono">
                          Rp {docTotalAmount.toLocaleString('id-ID', { maximumFractionDigits: 2 })}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>

              {/* Bottom 3-Column Signature, Clinic Arrival Verification & 3-Ply Distribution Footer */}
              {page.isLastPage && renderSignatureBlock(doc)}
            </div>

            {renderDOFooter(doc, page.pageNumber, page.totalPages)}
          </div>
            ))
          })}
          </div>

          {/* SURAT PENOLAKAN PERMINTAAN BARANG (FORMAT SEMENTARA — MUNCUL BILA ADA STOK KURANG / KOSONG) */}
          {printReq.rejected_lines && printReq.rejected_lines.length > 0 && (
            <div className={docsToPrint.length > 0 ? 'break-before-page pt-2' : 'pt-2'}>
              <div className="flex justify-between items-start gap-4 mb-3 pb-3 border-b-2 border-black">
                <div className="max-w-[58%]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/logo-pt.png"
                    alt={warehouseConfig.company_name || 'PT. MEDIKA NUSANTARA DEMO'}
                    className="h-[15px] w-auto max-w-full object-contain object-left mb-1.5 block"
                  />
                  <div className="text-[10.5px] leading-snug">
                    <div>{warehouseConfig.address}</div>
                    <div>Izin Cabang PBF : {warehouseConfig.izin_pbf || ''}</div>
                    <div>Izin Cabang PAK : {warehouseConfig.izin_pak || ''}</div>
                  </div>
                </div>
                <div className="text-right flex flex-col items-end">
                  <div className="border-2 border-black px-3 py-1 font-bold text-xs uppercase tracking-wider mb-1.5">
                    SURAT PENOLAKAN PERMINTAAN BARANG
                  </div>
                  <Code128Barcode value={printReq.request_number} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 text-[11px] mb-3">
                <table className="w-full">
                  <tbody>
                    <tr>
                      <td className="font-semibold py-0.5 w-32">Kepada / Klinik</td>
                      <td className="font-bold uppercase">: {printReq.requester_name}</td>
                    </tr>
                    <tr>
                      <td className="font-semibold py-0.5">Alamat</td>
                      <td>: {printReq.destination}</td>
                    </tr>
                  </tbody>
                </table>
                <table className="w-full">
                  <tbody>
                    <tr>
                      <td className="font-semibold py-0.5 w-32">No. Permintaan</td>
                      <td className="font-mono font-bold">: {printReq.request_number}</td>
                    </tr>
                    <tr>
                      <td className="font-semibold py-0.5">Ref. No. DO</td>
                      <td className="font-mono font-bold">: {printReq.do_number || '- (Tidak terbentuk DO)'}</td>
                    </tr>
                    <tr>
                      <td className="font-semibold py-0.5">Tanggal</td>
                      <td>: {format(new Date(printReq.request_date), 'dd MMMM yyyy')}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <p className="text-[11px] mb-2">
                Dengan hormat, bersama surat ini kami sampaikan bahwa item berikut pada permintaan di atas tidak dapat dipenuhi seluruhnya atau sebagian dikarenakan stok gudang tidak mencukupi / kosong:
              </p>

              <table className="w-full border-collapse border border-black text-[11px] mb-6">
                <thead>
                  <tr className="bg-slate-100 font-bold uppercase">
                    <th className="border border-black px-2 py-1 text-center w-8">No</th>
                    <th className="border border-black px-2 py-1 text-left w-28">Kode Item</th>
                    <th className="border border-black px-2 py-1 text-left">Nama Barang</th>
                    <th className="border border-black px-2 py-1 text-right w-20">Diminta</th>
                    <th className="border border-black px-2 py-1 text-right w-20">Dipenuhi</th>
                    <th className="border border-black px-2 py-1 text-right w-20">Ditolak</th>
                    <th className="border border-black px-2 py-1 text-center w-16">UOM</th>
                  </tr>
                </thead>
                <tbody>
                  {printReq.rejected_lines.map((rej, idx) => (
                    <tr key={idx} className="align-middle">
                      <td className="border border-black px-2 py-1 text-center font-mono">{idx + 1}</td>
                      <td className="border border-black px-2 py-1 font-mono">{rej.item_code}</td>
                      <td className={`border border-black px-2 py-1 uppercase ${rej.is_ccp ? 'font-bold' : 'font-medium'}`}>
                        {rej.item_name}{rej.is_ccp ? ' *' : ''}
                      </td>
                      <td className="border border-black px-2 py-1 text-right font-mono">{rej.qty_requested}</td>
                      <td className="border border-black px-2 py-1 text-right font-mono">{rej.qty_allocated}</td>
                      <td className="border border-black px-2 py-1 text-right font-mono font-bold text-red-700">
                        {rej.qty_rejected}
                      </td>
                      <td className="border border-black px-2 py-1 text-center uppercase">{rej.uom}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="grid grid-cols-2 gap-12 text-center text-[11px] mt-6 break-inside-avoid">
                <div>
                  <p className="font-semibold mb-[80px]">Hormat Kami,</p>
                  {(() => {
                    const isAlkesRej = printReq.rejected_lines.every(
                      (l) => (l.item_category || '').trim().toUpperCase() === 'ALKES'
                    )
                    return isAlkesRej ? (
                      <>
                        <p className="border-t border-black pt-1 mx-10 font-bold">
                          {warehouseConfig.pjt_alkes_name || warehouseConfig.apj_name}
                        </p>
                        <p className="text-[10px] text-slate-600">
                          Penanggung Jawab Alkes · SIPA: {warehouseConfig.pjt_alkes_sip || warehouseConfig.apj_sipa}
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="border-t border-black pt-1 mx-10 font-bold">{warehouseConfig.apj_name}</p>
                        <p className="text-[10px] text-slate-600">
                          Apoteker · STRA: {warehouseConfig.apj_stra || warehouseConfig.apj_sipa}
                        </p>
                      </>
                    )
                  })()}
                </div>
                <div>
                  <p className="font-semibold mb-[80px]">Diterima / Mengetahui (Customer),</p>
                  <p className="border-t border-black pt-1 mx-10 font-bold">( ........................................ )</p>
                  <p className="text-[10px] text-slate-600">{printReq.requester_name}</p>
                </div>
              </div>
            </div>
          )}
        </div>
        </>
        )
      })()}
      {/* MODAL TOLAK PERMINTAAN BARANG */}
      <Dialog
        open={!!rejectTargetReq}
        onOpenChange={(open) => {
          if (!open) setRejectTargetReq(null)
        }}
      >
        <DialogContent className="max-w-md" onClose={() => setRejectTargetReq(null)}>
          <form onSubmit={handleConfirmRejectRequest} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Tolak Permintaan — {rejectTargetReq?.request_number}</DialogTitle>
            </DialogHeader>
            {rejectTargetReq && (
              <div className="space-y-3 text-xs">
                <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
                  <div>
                    <span className="text-slate-500">Customer: </span>
                    <strong className="text-slate-900">{rejectTargetReq.requester_name}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Jumlah Item: </span>
                    <strong>{rejectTargetReq.items.length} SKU</strong>
                  </div>
                </div>
                <p className="text-slate-600">
                  Permintaan yang ditolak akan dipindahkan ke tab <strong>History</strong> dengan status{' '}
                  <strong>REJECTED</strong> dan <strong>tidak</strong> dihitung sebagai kekurangan stok gudang.
                </p>
                <div>
                  <Label htmlFor="reject_req_reason">Alasan Penolakan (Wajib)</Label>
                  <Input
                    id="reject_req_reason"
                    autoFocus
                    required
                    placeholder="Contoh: Izin Operasional Klinik kadaluarsa / dibatalkan faskes"
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    className="mt-1"
                  />
                </div>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRejectTargetReq(null)}>
                Batal
              </Button>
              <Button type="submit" variant="destructive" disabled={rejectingReq || rejectReason.trim().length < 3}>
                {rejectingReq ? 'Memproses...' : 'Konfirmasi Tolak'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
