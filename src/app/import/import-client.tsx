'use client'

import React, { useState } from 'react'
import * as XLSX from 'xlsx'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  bulkImportLocations,
  bulkImportItems,
  bulkImportOpeningStock,
  bulkImportContacts,
  validateImportRows,
  LocationImportRow,
  ItemImportRow,
  OpeningStockImportRow,
  ContactImportRow,
} from '@/lib/actions'
import {
  type ImportValidationSummary,
  type QuarantinedRow,
  parseContactImportRow,
  stripEmptyExcelRows,
} from '@/lib/import-types'
import {
  ImportPreviewQuarantineBanner,
  ImportQuarantineResultPanel,
} from '@/components/import-quarantine-panel'
import { Download, Upload, CheckCircle2, AlertCircle, FileSpreadsheet, RefreshCw } from 'lucide-react'

const TAB_META = {
  locations: { label: 'Lokasi Rak', prefix: 'import_lokasi' },
  items: { label: 'Master Item', prefix: 'import_master_item' },
  stock: { label: 'Saldo Awal Batch', prefix: 'import_saldo_awal' },
  contacts: { label: 'Master Kontak', prefix: 'import_kontak' },
} as const

type ImportTab = keyof typeof TAB_META

function pickImportIdentifier(
  tab: ImportTab,
  row: Record<string, unknown>,
  idx: number
): string {
  const s = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim())
  if (tab === 'locations') return s(row.bin_code) || `Baris ${idx + 1}`
  if (tab === 'items') return s(row.item_code || row['*ItemCode'] || row.ItemCode) || `Baris ${idx + 1}`
  if (tab === 'contacts') {
    const p = parseContactImportRow(row)
    return p.code && p.name ? `${p.code} / ${p.name}` : p.code || p.name || `Baris ${idx + 1}`
  }
  return `${s(row.item_code)} / ${s(row.bin_code)} / ${s(row.batch_number)}` || `Baris ${idx + 1}`
}

export default function ImportClient() {
  const [activeTab, setActiveTab] = useState<ImportTab>('locations')
  const [parsedData, setParsedData] = useState<unknown[]>([])
  const [fileName, setFileName] = useState<string>('')
  const [validationSummary, setValidationSummary] = useState<ImportValidationSummary | null>(null)
  const [quarantinedResult, setQuarantinedResult] = useState<{
    entity: ImportTab
    title: string
    processedCount: number
    rows: QuarantinedRow[]
    prefix: string
  } | null>(null)
  const [isValidating, setIsValidating] = useState(false)
  const [isProcessing, setIsProcessing] = useState(false)
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  // Download Excel template generators
  const downloadTemplate = (type: ImportTab) => {
    let rows: Record<string, unknown>[] = []
    let sheetName = 'Data'
    let filename = ''

    if (type === 'locations') {
      rows = [
        { zone_code: '01', zone_name: 'Cold Chain (2C-8C)', bin_code: '01-C', is_salable: 'YA', description: 'Cold Room Section C' },
        { zone_code: '03', zone_name: 'Ambient (15C-30C)', bin_code: '03-C', is_salable: 'YA', description: 'Ambient Section C' },
        { zone_code: '04', zone_name: 'Ruang Kosmetika', bin_code: '04-A', is_salable: 'YA', description: 'Rak Kosmetika Custom' },
        { zone_code: '27', zone_name: 'Quarantine', bin_code: '27-B', is_salable: 'TIDAK', description: 'Holding Area B' },
      ]
      sheetName = 'Storage_Locations'
      filename = 'template_storage_locations.xlsx'
    } else if (type === 'items') {
      rows = [
        {
          item_code: 'ITM-009',
          item_name: 'Paracetamol 500mg Tablet',
          category: 'OBAT',
          drug_class: 'REGULER',
          uom: 'Tablet',
          default_zone_code: '03',
          harga: 500,
          min_stock: 500,
          return_window_days: 90,
        },
        {
          item_code: 'ITM-010',
          item_name: 'Pseudoephedrine 60mg Tablet',
          category: 'OBAT',
          drug_class: 'PREKURSOR',
          uom: 'Box',
          default_zone_code: '03',
          harga: 85000,
          min_stock: 15,
          return_window_days: 120,
        },
        {
          item_code: 'ITM-011',
          item_name: 'Serum Vitamin C 20ml',
          category: 'KOSMETIKA',
          drug_class: 'REGULER',
          uom: 'Botol',
          default_zone_code: '02',
          harga: 150000,
          min_stock: 20,
          return_window_days: 90,
        },
      ]
      sheetName = 'Master_Items'
      filename = 'template_master_items.xlsx'
    } else if (type === 'stock') {
      rows = [
        { item_code: 'ITM-001', bin_code: '03-A', batch_number: 'AMX-SAMPLE-01', expired_date: '2027-12-31', qty_physical: 150 },
        { item_code: 'ITM-002', bin_code: '01-A', batch_number: 'INS-SAMPLE-01', expired_date: '2027-08-15', qty_physical: 60 },
      ]
      sheetName = 'Opening_Stock'
      filename = 'template_opening_stock.xlsx'
    } else if (type === 'contacts') {
      rows = [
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
      sheetName = 'Master_Contacts'
      filename = 'template_master_kontak.xlsx'
    }

    const ws = XLSX.utils.json_to_sheet(rows)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, sheetName)
    XLSX.writeFile(wb, filename)
  }

  // Handle file upload
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setFileName(file.name)
    setStatusMessage(null)
    setValidationSummary(null)
    setQuarantinedResult(null)

    const reader = new FileReader()
    reader.onload = async (evt) => {
      try {
        const buf = evt.target?.result
        const wb = XLSX.read(new Uint8Array(buf as ArrayBuffer), { type: 'array' })
        const wsname = wb.SheetNames[0]
        const ws = wb.Sheets[wsname]
        const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' })
        const data = JSON.parse(JSON.stringify(stripEmptyExcelRows(raw))) as Record<string, unknown>[]
        setParsedData(data)
        if (data.length > 0) {
          setIsValidating(true)
          const validation = await validateImportRows(activeTab, data)
          setValidationSummary(validation)
          setIsValidating(false)
        } else {
          setStatusMessage({ type: 'error', text: 'File Excel kosong atau tidak memiliki baris data.' })
        }
      } catch (err: unknown) {
        setIsValidating(false)
        setStatusMessage({
          type: 'error',
          text: `Gagal membaca/memvalidasi file Excel: ${(err as Error).message || 'Pastikan format valid (.xlsx).'}`,
        })
      }
    }
    reader.readAsArrayBuffer(file)
    e.target.value = ''
  }

  // Execute partial/quarantined bulk import
  const handleExecuteImport = async () => {
    if (parsedData.length === 0) return
    setIsProcessing(true)
    setStatusMessage(null)

    try {
      const meta = TAB_META[activeTab]
      const res =
        activeTab === 'locations'
          ? await bulkImportLocations(parsedData as unknown as LocationImportRow[])
          : activeTab === 'items'
          ? await bulkImportItems(parsedData as unknown as ItemImportRow[])
          : activeTab === 'contacts'
          ? await bulkImportContacts(parsedData as unknown as ContactImportRow[])
          : await bulkImportOpeningStock(parsedData as unknown as OpeningStockImportRow[])

      if (res.success) {
        const importedCount = res.count ?? 0
        const quarantinedCount = res.quarantinedCount ?? 0
        if (importedCount > 0 && quarantinedCount > 0) {
          setStatusMessage({
            type: 'success',
            text: `Berhasil memproses ${importedCount} ${meta.label}; ${quarantinedCount} baris sudah ada/duplikat/tidak valid dikarantina.`,
          })
        } else if (importedCount === 0 && quarantinedCount > 0) {
          const hasExisting = res.quarantined?.some((q) => q.category === 'ALREADY_EXISTS')
          setStatusMessage({
            type: 'error',
            text: hasExisting
              ? `Semua ${quarantinedCount} baris masuk ke karantina sementara. Silakan review perbedaan, Update data yang berbeda, atau Hapus baris yang tidak dipakai.`
              : `Semua ${quarantinedCount} baris dikarantina (duplikat/tidak valid). Tidak ada data baru diproses.`,
          })
        } else {
          setStatusMessage({
            type: 'success',
            text: `Berhasil mengimpor ${importedCount} ${meta.label}!`,
          })
        }

        if (res.quarantined && res.quarantined.length > 0) {
          setQuarantinedResult({
            entity: activeTab,
            title: `Karantina ${meta.label}`,
            processedCount: res.processedRows ?? importedCount,
            rows: res.quarantined,
            prefix: meta.prefix,
          })
        } else {
          setQuarantinedResult(null)
        }

        setParsedData([])
        setValidationSummary(null)
        setFileName('')
      } else {
        setStatusMessage({ type: 'error', text: res.error || 'Terjadi kesalahan saat import' })
      }
    } catch (err: unknown) {
      setStatusMessage({ type: 'error', text: (err as Error).message })
    } finally {
      setIsProcessing(false)
    }
  }

  const quarantinedCount = validationSummary?.quarantinedCount ?? 0
  const existingCount = validationSummary?.existingCount ?? 0
  const updatableDiffCount =
    validationSummary?.details.filter(
      (d) =>
        d.status === 'QUARANTINE' &&
        d.category === 'ALREADY_EXISTS' &&
        d.canUpdate &&
        (d.changes?.length ?? 0) > 0
    ).length ?? 0
  const validCount = validationSummary ? validationSummary.validCount : parsedData.length

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Import Data Awal (Bulk Data Center)
        </h1>
        <p className="text-sm text-slate-500">
          Impor data master lokasi rak, master item/obat, saldo awal stok batch, dan master kontak (Supplier, Customer, Ekspedisi) via Excel (.xlsx).
        </p>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(v) => {
          setActiveTab(v as ImportTab)
          setParsedData([])
          setValidationSummary(null)
          setQuarantinedResult(null)
          setIsValidating(false)
          setFileName('')
          setStatusMessage(null)
        }}
      >
        <TabsList className="mb-4">
          <TabsTrigger value="locations">1. Master Lokasi & Rak</TabsTrigger>
          <TabsTrigger value="items">2. Master Item</TabsTrigger>
          <TabsTrigger value="stock">3. Saldo Awal per Batch</TabsTrigger>
          <TabsTrigger value="contacts">4. Master Kontak</TabsTrigger>
        </TabsList>

        <TabsContent value="locations">
          <Card>
            <CardHeader>
              <CardTitle>Import Lokasi Rak (Ruangan & Bin)</CardTitle>
              <CardDescription>
                Format kolom: <code className="text-xs bg-slate-100 p-1 rounded font-mono">zone_code, zone_name, bin_code, is_salable, description</code>.
                Mendukung zona standar (01, 02, 03 Salable; 23, 25, 27 Non-Salable) maupun kategori zona baru lainnya dengan kolom opsional <code className="text-xs bg-slate-100 px-1 rounded font-mono">is_salable</code> (YA/TIDAK).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-4">
                <Button
                  variant="outline"
                  onClick={() => downloadTemplate('locations')}
                  className="flex items-center gap-2"
                >
                  <Download className="h-4 w-4" /> Download Template Excel
                </Button>
                <label className="flex items-center gap-2 px-4 py-2 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-md cursor-pointer text-sm font-medium border border-blue-200">
                  <Upload className="h-4 w-4" /> Pilih File Excel (.xlsx)
                  <input
                    type="file"
                    accept=".xlsx, .xls"
                    className="hidden"
                    onChange={handleFileUpload}
                  />
                </label>
                {fileName && (
                  <span className="text-sm text-slate-600 flex items-center gap-1">
                    <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> {fileName}
                  </span>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="items">
          <Card>
            <CardHeader>
              <CardTitle>Import Master Item</CardTitle>
              <CardDescription>
                Format kolom: <code className="text-xs bg-slate-100 p-1 rounded font-mono">item_code, item_name, category, drug_class, uom, default_zone_code, harga, min_stock, return_window_days</code>.
                Kategori mendukung <code className="text-xs bg-slate-100 px-1 rounded font-mono">OBAT</code>, <code className="text-xs bg-slate-100 px-1 rounded font-mono">ALKES</code>, <code className="text-xs bg-slate-100 px-1 rounded font-mono">KOSMETIKA</code>, dan <code className="text-xs bg-slate-100 px-1 rounded font-mono">LAINNYA</code>;
                <code className="text-xs bg-slate-100 px-1 rounded font-mono ml-1">drug_class</code> mendukung <code className="text-xs bg-slate-100 px-1 rounded font-mono">REGULER</code> / <code className="text-xs bg-slate-100 px-1 rounded font-mono">PREKURSOR</code> / <code className="text-xs bg-slate-100 px-1 rounded font-mono">PSIKOTROPIKA</code> / <code className="text-xs bg-slate-100 px-1 rounded font-mono">OOT</code> / <code className="text-xs bg-slate-100 px-1 rounded font-mono">NARKOTIKA</code>.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-4">
                <Button
                  variant="outline"
                  onClick={() => downloadTemplate('items')}
                  className="flex items-center gap-2"
                >
                  <Download className="h-4 w-4" /> Download Template Excel
                </Button>
                <label className="flex items-center gap-2 px-4 py-2 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-md cursor-pointer text-sm font-medium border border-blue-200">
                  <Upload className="h-4 w-4" /> Pilih File Excel (.xlsx)
                  <input
                    type="file"
                    accept=".xlsx, .xls"
                    className="hidden"
                    onChange={handleFileUpload}
                  />
                </label>
                {fileName && (
                  <span className="text-sm text-slate-600 flex items-center gap-1">
                    <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> {fileName}
                  </span>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="stock">
          <Card>
            <CardHeader>
              <CardTitle>Import Saldo Awal (Opening Stock Batch)</CardTitle>
              <CardDescription>
                Format kolom: <code className="text-xs bg-slate-100 p-1 rounded font-mono">item_code, bin_code, batch_number, expired_date (YYYY-MM-DD), qty_physical</code>.
                Otomatis membuat InventoryBatch dan mencatat mutasi awal di Kartu Stok.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-4">
                <Button
                  variant="outline"
                  onClick={() => downloadTemplate('stock')}
                  className="flex items-center gap-2"
                >
                  <Download className="h-4 w-4" /> Download Template Excel
                </Button>
                <label className="flex items-center gap-2 px-4 py-2 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-md cursor-pointer text-sm font-medium border border-blue-200">
                  <Upload className="h-4 w-4" /> Pilih File Excel (.xlsx)
                  <input
                    type="file"
                    accept=".xlsx, .xls"
                    className="hidden"
                    onChange={handleFileUpload}
                  />
                </label>
                {fileName && (
                  <span className="text-sm text-slate-600 flex items-center gap-1">
                    <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> {fileName}
                  </span>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="contacts">
          <Card>
            <CardHeader>
              <CardTitle>Import Master Kontak (Supplier, Customer, Ekspedisi)</CardTitle>
              <CardDescription>
                Format kolom:{' '}
                <code className="text-xs bg-slate-100 p-1 rounded font-mono">
                  contact_code, name, type, pic_name, phone, email, address
                </code>
                . Kolom <strong>type</strong> mendukung{' '}
                <code className="text-xs bg-slate-100 px-1 rounded font-mono">SUPPLIER</code>,{' '}
                <code className="text-xs bg-slate-100 px-1 rounded font-mono">CUSTOMER</code>, atau{' '}
                <code className="text-xs bg-slate-100 px-1 rounded font-mono">EXPEDITION</code> /{' '}
                <code className="text-xs bg-slate-100 px-1 rounded font-mono">EKSPEDISI</code>.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-4">
                <Button
                  variant="outline"
                  onClick={() => downloadTemplate('contacts')}
                  className="flex items-center gap-2"
                >
                  <Download className="h-4 w-4" /> Download Template Excel
                </Button>
                <label className="flex items-center gap-2 px-4 py-2 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-md cursor-pointer text-sm font-medium border border-blue-200">
                  <Upload className="h-4 w-4" /> Pilih File Excel (.xlsx)
                  <input
                    type="file"
                    accept=".xlsx, .xls"
                    className="hidden"
                    onChange={handleFileUpload}
                  />
                </label>
                {fileName && (
                  <span className="text-sm text-slate-600 flex items-center gap-1">
                    <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> {fileName}
                  </span>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Status banner */}
      {statusMessage && (
        <div
          className={`p-4 rounded-lg flex items-center gap-3 ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-rose-50 text-rose-800 border border-rose-200'
          }`}
        >
          {statusMessage.type === 'success' ? (
            <CheckCircle2 className="h-5 w-5 text-emerald-600 flex-shrink-0" />
          ) : (
            <AlertCircle className="h-5 w-5 text-rose-600 flex-shrink-0" />
          )}
          <span className="text-sm font-medium">{statusMessage.text}</span>
        </div>
      )}

      {quarantinedResult && (
        <ImportQuarantineResultPanel
          entity={quarantinedResult.entity}
          title={quarantinedResult.title}
          processedCount={quarantinedResult.processedCount}
          quarantined={quarantinedResult.rows}
          exportPrefix={quarantinedResult.prefix}
          onUpdateRows={(nextRows) =>
            setQuarantinedResult((prev) =>
              prev && nextRows.length > 0 ? { ...prev, rows: nextRows } : null
            )
          }
          onAfterUpdate={(msg) => setStatusMessage({ type: 'success', text: msg })}
          onDismiss={() => {
            setQuarantinedResult(null)
            setStatusMessage((prev) => (prev?.type === 'error' ? null : prev))
          }}
        />
      )}

      {/* Preview table */}
      {parsedData.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <CardTitle className="text-base">Pratinjau Data ({parsedData.length} Baris)</CardTitle>
                {!isValidating && (
                  <>
                    <Badge variant="success" className="text-[11px]">
                      {validCount} Valid
                    </Badge>
                    {quarantinedCount > 0 && (
                      <Badge variant="warning" className="text-[11px]">
                        {quarantinedCount} Karantina
                      </Badge>
                    )}
                  </>
                )}
              </div>
              <CardDescription>
                Baris duplikat, sudah ada di database, atau tidak valid otomatis dikarantina; baris valid tetap diproses.
              </CardDescription>
            </div>
            <Button
              onClick={handleExecuteImport}
              disabled={isProcessing || isValidating || (validCount === 0 && existingCount === 0)}
              className="flex items-center gap-2"
            >
              {(isProcessing || isValidating) && <RefreshCw className="h-4 w-4 animate-spin" />}
              {isValidating
                ? 'Memvalidasi...'
                : isProcessing
                ? 'Memproses...'
                : validCount === 0 && existingCount > 0
                ? `Review Karantina (${quarantinedCount} Baris${updatableDiffCount > 0 ? ` — ${updatableDiffCount} Berbeda` : ''})`
                : `Proses Import (${validCount} Valid${quarantinedCount > 0 ? ` — ${quarantinedCount} Karantina` : ''})`}
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {validationSummary && !isValidating && (
              <ImportPreviewQuarantineBanner
                summary={validationSummary}
                rows={parsedData as Record<string, unknown>[]}
                pickIdentifier={(row, idx) => pickImportIdentifier(activeTab, row, idx)}
                exportPrefix={TAB_META[activeTab].prefix}
              />
            )}
            <div className="max-h-96 overflow-auto border rounded-lg">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">#</TableHead>
                    {Object.keys(parsedData[0] as object).map((col) => (
                      <TableHead key={col}>{col}</TableHead>
                    ))}
                    <TableHead>Validasi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {parsedData.slice(0, 50).map((row, idx) => {
                    const detail = validationSummary?.details[idx]
                    const isQuarantined = detail?.status === 'QUARANTINE'
                    const cols = Object.keys(parsedData[0] as object)
                    const rowObj = row as Record<string, unknown>
                    return (
                      <TableRow
                        key={idx}
                        className={
                          isQuarantined
                            ? detail?.category === 'INVALID'
                              ? 'bg-rose-50/60'
                              : 'bg-amber-50/70'
                            : ''
                        }
                      >
                        <TableCell className="font-mono text-xs">{idx + 1}</TableCell>
                        {cols.map((col, cIdx) => (
                          <TableCell key={cIdx} className="font-mono text-xs">
                            {String(rowObj[col] ?? '')}
                          </TableCell>
                        ))}
                        <TableCell>
                          {isValidating ? (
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
            {parsedData.length > 50 && (
              <p className="text-xs text-slate-500 mt-2 text-center">
                Menampilkan 50 baris pertama dari {parsedData.length} total baris.
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
