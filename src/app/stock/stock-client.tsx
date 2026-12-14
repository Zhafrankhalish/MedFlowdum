'use client'

import React, { useState } from 'react'
import * as XLSX from 'xlsx'
import { format } from 'date-fns'
import { Search, Eye, ChevronDown, ChevronRight, Download } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { PageSizeSelect, TablePaginationFooter, usePagination } from '@/components/table-pagination'

interface Bin {
  bin_code: string
  zone_code: string
  zone_name: string
  is_salable: boolean
  is_dedicated_outbound?: boolean
}

interface BatchDetail {
  id: number
  batch_number: string
  expired_date: string
  qty_physical: number
  qty_reserved: number
  qty_available: number
}

interface StockRow extends Bin {
  item_code: string
  item_name: string
  uom: string
  min_stock?: number
  batch_count: number
  qty_physical: number
  qty_reserved: number
  qty_available: number
  nearest_ed: string
  batches: BatchDetail[]
}

export default function StockClient({ bins, rows }: { bins: Bin[]; rows: StockRow[] }) {
  const [selectedBin, setSelectedBin] = useState<string>('ALL')
  const [salableFilter, setSalableFilter] = useState<'ALL' | 'SALABLE' | 'BLOCKED'>('ALL')
  const [roomFilter, setRoomFilter] = useState<string>('ALL')
  const [conditionFilter, setConditionFilter] = useState<'ALL' | 'LOW_STOCK' | 'NEAR_ED'>('ALL')
  const [search, setSearch] = useState('')
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({})
  const [detailRow, setDetailRow] = useState<StockRow | null>(null)

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const nearEdThreshold = new Date()
  nearEdThreshold.setDate(nearEdThreshold.getDate() + 180)

  const totals = (bin: string) =>
    rows
      .filter((r) => r.bin_code === bin)
      .reduce(
        (a, r) => ({
          items: a.items + 1,
          available: a.available + r.qty_available,
        }),
        { items: 0, available: 0 }
      )

  const roomOptions = bins.filter((b) => {
    if (salableFilter === 'SALABLE') return b.is_salable
    if (salableFilter === 'BLOCKED') return !b.is_salable
    return true
  })

  const filtered = rows.filter((r) => {
    if (selectedBin !== 'ALL' && r.bin_code !== selectedBin) return false
    if (salableFilter === 'SALABLE' && !r.is_salable) return false
    if (salableFilter === 'BLOCKED' && r.is_salable) return false
    if (roomFilter !== 'ALL' && r.bin_code !== roomFilter) return false
    if (conditionFilter === 'LOW_STOCK' && r.qty_available > (r.min_stock ?? 0)) return false
    if (conditionFilter === 'NEAR_ED' && new Date(r.nearest_ed) > nearEdThreshold) return false
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return (
      r.item_code.toLowerCase().includes(q) ||
      r.item_name.toLowerCase().includes(q) ||
      r.batches.some((b) => b.batch_number.toLowerCase().includes(q))
    )
  })

  const stockPag = usePagination(filtered, 10)

  const exportStockExcel = () => {
    const excelRows = filtered.flatMap((r) =>
      r.batches.map((b) => ({
        'Lokasi Bin': r.bin_code,
        'Zona': r.zone_name.split('/')[0].trim(),
        'Status Rak': r.is_dedicated_outbound
          ? 'DEDICATED / RAB'
          : r.is_salable
          ? 'SALABLE'
          : 'BLOCKED',
        'Kode Item': r.item_code,
        'Nama Barang': r.item_name,
        'No. Batch': b.batch_number,
        'Expired Date': format(new Date(b.expired_date), 'dd/MM/yyyy'),
        'Fisik': b.qty_physical,
        'Reservasi': b.qty_reserved,
        'Tersedia': b.qty_available,
        'UOM': r.uom,
      }))
    )
    const ws = XLSX.utils.json_to_sheet(excelRows, {
      header: ['Lokasi Bin', 'Zona', 'Status Rak', 'Kode Item', 'Nama Barang', 'No. Batch', 'Expired Date', 'Fisik', 'Reservasi', 'Tersedia', 'UOM'],
    })
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Stok_Barang')
    XLSX.writeFile(wb, `${format(new Date(), 'yyMMdd')}_stok_barang.xlsx`)
  }

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Stok Barang</h1>
        <p className="text-sm text-slate-500">
          Stok tersedia (fisik dikurangi reservasi) untuk setiap lokasi rak. Klik kartu lokasi untuk memfilter, atau klik baris / tombol Detail untuk melihat rincian per Batch & Expired Date.
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setSelectedBin('ALL')}
          className={`text-left rounded-xl border p-4 transition-colors ${
            selectedBin === 'ALL' ? 'border-blue-600 bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50'
          }`}
        >
          <div className="text-xs text-slate-500">Semua Lokasi</div>
          <div className="text-xl font-bold font-mono">
            {rows.reduce((a, r) => a + r.qty_available, 0).toLocaleString('id-ID')}
          </div>
          <div className="text-xs text-slate-500">tersedia</div>
        </button>
        {bins.map((b) => {
          const t = totals(b.bin_code)
          return (
            <button
              key={b.bin_code}
              type="button"
              onClick={() => setSelectedBin(b.bin_code)}
              className={`text-left rounded-xl border p-4 transition-colors ${
                selectedBin === b.bin_code
                  ? 'border-blue-600 bg-blue-50'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-slate-900">{b.bin_code}</span>
                {b.is_dedicated_outbound ? (
                  <Badge className="text-[10px] bg-indigo-100 text-indigo-800 border-indigo-200 hover:bg-indigo-100">
                    RAB / DEDICATED
                  </Badge>
                ) : (
                  <Badge variant={b.is_salable ? 'success' : 'danger'} className="text-[10px]">
                    {b.is_salable ? 'SALABLE' : 'BLOCKED'}
                  </Badge>
                )}
              </div>
              <div className="text-xs text-slate-500 truncate">{b.zone_name.split('/')[0]}</div>
              <div className="text-xl font-bold font-mono mt-1">{t.available.toLocaleString('id-ID')}</div>
              <div className="text-xs text-slate-500">{t.items} item</div>
            </button>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-80">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Cari kode, nama barang, atau no. batch..."
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            aria-label="Filter Status Rak Stok"
            className="border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-10"
            value={salableFilter}
            onChange={(e) => {
              setSalableFilter(e.target.value as 'ALL' | 'SALABLE' | 'BLOCKED')
              setRoomFilter('ALL')
            }}
          >
            <option value="ALL">Semua Status</option>
            <option value="SALABLE">Salable</option>
            <option value="BLOCKED">Non-Salable</option>
          </select>
          <select
            aria-label="Filter Ruangan atau Lokasi Rak"
            className="border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-10"
            value={roomFilter}
            onChange={(e) => setRoomFilter(e.target.value)}
          >
            <option value="ALL">
              {salableFilter === 'SALABLE'
                ? 'Semua Lokasi Salable'
                : salableFilter === 'BLOCKED'
                  ? 'Semua Lokasi Non-Salable'
                  : 'Semua Lokasi'}
            </option>
            {roomOptions.map((b) => (
              <option key={b.bin_code} value={b.bin_code}>
                {b.bin_code} — {b.zone_name.split('/')[0].trim()}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter Kondisi Stok"
            className="border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-10"
            value={conditionFilter}
            onChange={(e) => setConditionFilter(e.target.value as 'ALL' | 'LOW_STOCK' | 'NEAR_ED')}
          >
            <option value="ALL">Semua Kondisi Stok</option>
            <option value="LOW_STOCK">Stok Menipis (&le; Min Stock)</option>
            <option value="NEAR_ED">ED Dekat (&le; 180 Hari / Expired)</option>
          </select>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={exportStockExcel}
          disabled={filtered.length === 0}
          className="h-10 gap-1.5 text-xs"
        >
          <Download className="h-4 w-4" /> Export Excel (.xlsx)
        </Button>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base">
            Stok per Lokasi {selectedBin !== 'ALL' && `— ${selectedBin}`} ({filtered.length} baris)
          </CardTitle>
          <PageSizeSelect id="stock-page-size" value={stockPag.pageSize} onChange={stockPag.setPageSize} />
        </CardHeader>
        <CardContent>
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8"></TableHead>
                  <TableHead>Lokasi</TableHead>
                  <TableHead>Kode Item</TableHead>
                  <TableHead>Nama Barang</TableHead>
                  <TableHead className="text-center">Jumlah Batch</TableHead>
                  <TableHead className="text-center">ED Terdekat</TableHead>
                  <TableHead className="text-right">Fisik</TableHead>
                  <TableHead className="text-right">Reservasi</TableHead>
                  <TableHead className="text-right">Tersedia</TableHead>
                  <TableHead className="text-center">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {stockPag.paginatedItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={10} className="text-center py-6 text-slate-400">
                      Tidak ada stok
                    </TableCell>
                  </TableRow>
                ) : (
                  stockPag.paginatedItems.map((r) => {
                    const rowKey = `${r.bin_code}-${r.item_code}`
                    const isExpanded = !!expandedKeys[rowKey]
                    return (
                      <React.Fragment key={rowKey}>
                        <TableRow
                          className="cursor-pointer hover:bg-slate-50"
                          onClick={() => toggleExpand(rowKey)}
                        >
                          <TableCell className="text-slate-400 pr-0">
                            {isExpanded ? (
                              <ChevronDown className="h-4 w-4 text-blue-600" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </TableCell>
                          <TableCell className="font-mono font-bold">{r.bin_code}</TableCell>
                          <TableCell className="font-mono text-xs">{r.item_code}</TableCell>
                          <TableCell className="text-xs font-semibold">{r.item_name}</TableCell>
                          <TableCell className="text-center font-mono text-xs">
                            <Badge variant="secondary">{r.batch_count} Batch</Badge>
                          </TableCell>
                          <TableCell className="text-center font-mono text-xs">
                            {format(new Date(r.nearest_ed), 'dd/MM/yyyy')}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs">
                            {r.qty_physical.toLocaleString('id-ID')}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs text-amber-700">
                            {r.qty_reserved.toLocaleString('id-ID')}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs font-bold text-emerald-700">
                            {r.qty_available.toLocaleString('id-ID')} {r.uom}
                          </TableCell>
                          <TableCell
                            className="text-right"
                            onClick={(e) => {
                              e.stopPropagation()
                              setDetailRow(r)
                            }}
                          >
                            <Button variant="outline" size="sm" className="h-7 gap-1 text-xs">
                              <Eye className="h-3.5 w-3.5" /> Detail
                            </Button>
                          </TableCell>
                        </TableRow>

                        {/* Inline Expandable Batch Breakdown */}
                        {isExpanded && (
                          <TableRow className="bg-slate-50/80">
                            <TableCell colSpan={10} className="p-3 pl-10">
                              <div className="rounded-md border border-slate-200 bg-white overflow-hidden">
                                <div className="bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 flex justify-between">
                                  <span>
                                    Rincian Batch — {r.item_name} ({r.item_code}) di Rak {r.bin_code}
                                  </span>
                                  <span className="font-mono text-[11px] text-slate-500">
                                    Diurutkan berdasar FEFO (ED Terdekat)
                                  </span>
                                </div>
                                <Table>
                                  <TableHeader>
                                    <TableRow>
                                      <TableHead className="text-xs h-8">No. Batch</TableHead>
                                      <TableHead className="text-xs h-8 text-center">Expired Date (ED)</TableHead>
                                      <TableHead className="text-xs h-8 text-right">Qty Fisik</TableHead>
                                      <TableHead className="text-xs h-8 text-right">Qty Reservasi</TableHead>
                                      <TableHead className="text-xs h-8 text-right">Qty Tersedia</TableHead>
                                    </TableRow>
                                  </TableHeader>
                                  <TableBody>
                                    {r.batches.map((b) => (
                                      <TableRow key={b.id}>
                                        <TableCell className="font-mono text-xs font-bold py-2">
                                          {b.batch_number}
                                        </TableCell>
                                        <TableCell className="font-mono text-xs text-center py-2">
                                          {format(new Date(b.expired_date), 'dd/MM/yyyy')}
                                        </TableCell>
                                        <TableCell className="font-mono text-xs text-right py-2">
                                          {b.qty_physical.toLocaleString('id-ID')} {r.uom}
                                        </TableCell>
                                        <TableCell className="font-mono text-xs text-right text-amber-700 py-2">
                                          {b.qty_reserved.toLocaleString('id-ID')} {r.uom}
                                        </TableCell>
                                        <TableCell className="font-mono text-xs text-right font-bold text-emerald-700 py-2">
                                          {b.qty_available.toLocaleString('id-ID')} {r.uom}
                                        </TableCell>
                                      </TableRow>
                                    ))}
                                  </TableBody>
                                </Table>
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </React.Fragment>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>
          <TablePaginationFooter
            totalItems={stockPag.totalItems}
            pageSize={stockPag.pageSize}
            currentPage={stockPag.currentPage}
            onPageChange={stockPag.setCurrentPage}
            itemLabel="baris stok"
          />
        </CardContent>
      </Card>

      {/* DETAIL BATCH MODAL */}
      <Dialog open={!!detailRow} onOpenChange={(open) => !open && setDetailRow(null)}>
        <DialogContent className="max-w-2xl" onClose={() => setDetailRow(null)}>
          {detailRow && (
            <div>
              <DialogHeader>
                <div className="flex items-center justify-between pr-6">
                  <DialogTitle>
                    Detail Batch Stok: {detailRow.item_name}
                  </DialogTitle>
                  {detailRow.is_dedicated_outbound ? (
                    <Badge className="bg-indigo-100 text-indigo-800 border-indigo-200 hover:bg-indigo-100">
                      Rak {detailRow.bin_code} (DEDICATED / RAB)
                    </Badge>
                  ) : (
                    <Badge variant={detailRow.is_salable ? 'success' : 'danger'}>
                      Rak {detailRow.bin_code} ({detailRow.is_salable ? 'SALABLE' : 'BLOCKED'})
                    </Badge>
                  )}
                </div>
              </DialogHeader>

              <div className="grid grid-cols-3 gap-2 text-xs bg-slate-50 p-3 rounded-md mb-4 border">
                <div>
                  <span className="text-slate-500">Kode Item: </span>
                  <strong className="font-mono text-slate-900">{detailRow.item_code}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Ruangan: </span>
                  <strong className="text-slate-800">{detailRow.zone_name.split('/')[0]}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Total Tersedia: </span>
                  <strong className="font-mono text-emerald-700">
                    {detailRow.qty_available.toLocaleString('id-ID')} {detailRow.uom}
                  </strong>
                </div>
              </div>

              <div className="border rounded-md overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>No. Batch</TableHead>
                      <TableHead className="text-center">Expired Date (ED)</TableHead>
                      <TableHead className="text-right">Qty Fisik</TableHead>
                      <TableHead className="text-right">Qty Reservasi</TableHead>
                      <TableHead className="text-right">Qty Tersedia</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {detailRow.batches.map((b) => (
                      <TableRow key={b.id}>
                        <TableCell className="font-mono text-xs font-bold text-slate-900">
                          {b.batch_number}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-center">
                          {format(new Date(b.expired_date), 'dd/MM/yyyy')}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-right">
                          {b.qty_physical.toLocaleString('id-ID')} {detailRow.uom}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-right text-amber-700">
                          {b.qty_reserved.toLocaleString('id-ID')} {detailRow.uom}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-right font-bold text-emerald-700">
                          {b.qty_available.toLocaleString('id-ID')} {detailRow.uom}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={() => setDetailRow(null)}>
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
