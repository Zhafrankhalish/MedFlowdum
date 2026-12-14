'use client'

import React, { useState } from 'react'
import { useRouter } from 'next/navigation'
import { format } from 'date-fns'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { PageSizeSelect, TablePaginationFooter, usePagination } from '@/components/table-pagination'
import { exportSheetWithHeaders } from '@/lib/excel-export'
import { createDraftPOFromPlanner } from '@/lib/actions'
import { Search, Download, ShoppingCart, CheckCircle2, AlertCircle, TrendingUp } from 'lucide-react'

interface PlanningRow {
  id: number
  item_code: string
  item_name: string
  uom: string
  min_stock: number
  max_stock: number
  lead_time_days: number
  moq: number
  pack_size: number
  salable_available: number
  quarantine_qty: number
  on_order_qty: number
  nearest_eta: string | null
  open_demand_qty: number
  avg_daily_demand: number
  doi_days: number | null
  projected_stock: number
  reorder_point: number
  suggested_qty: number
  status: 'CRITICAL' | 'REORDER' | 'OVERSTOCK' | 'SAFE'
}

interface SupplierOption {
  id: number
  contact_code: string
  name: string
}

export default function PlanningClient({
  rows,
  suppliers,
  canCreateDraftPO = true,
}: {
  rows: PlanningRow[]
  suppliers: SupplierOption[]
  canCreateDraftPO?: boolean
}) {
  const router = useRouter()
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'CRITICAL' | 'REORDER' | 'SAFE' | 'OVERSTOCK'>('ALL')
  const [selectedQty, setSelectedQty] = useState<Record<number, number>>({})
  const [openModal, setOpenModal] = useState(false)
  const [vendorName, setVendorName] = useState(suppliers[0]?.name || '')
  const [expectedDate, setExpectedDate] = useState('')
  const [paymentTerms, setPaymentTerms] = useState('NET 30')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const filtered = rows.filter((r) => {
    if (statusFilter !== 'ALL' && r.status !== statusFilter) return false
    if (!search.trim()) return true
    const q = search.toLowerCase()
    return r.item_code.toLowerCase().includes(q) || r.item_name.toLowerCase().includes(q)
  })

  const pag = usePagination(filtered, 10)

  const criticalCount = rows.filter((r) => r.status === 'CRITICAL').length
  const reorderCount = rows.filter((r) => r.status === 'REORDER').length
  const onOrderSkus = rows.filter((r) => r.on_order_qty > 0).length
  const selectedIds = Object.keys(selectedQty)
    .map(Number)
    .filter((id) => (selectedQty[id] || 0) > 0)

  const toggleSelect = (r: PlanningRow) => {
    setSelectedQty((prev) => {
      const next = { ...prev }
      if (next[r.id]) {
        delete next[r.id]
      } else {
        next[r.id] = r.suggested_qty > 0 ? r.suggested_qty : Math.max(r.moq || 1, r.pack_size || 1)
      }
      return next
    })
  }

  const handleSubmitDraftPO = async (e: React.FormEvent) => {
    e.preventDefault()
    if (selectedIds.length === 0) return
    setSaving(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    const res = await createDraftPOFromPlanner({
      vendor_name: vendorName,
      expected_date: expectedDate || undefined,
      payment_terms: paymentTerms || undefined,
      notes: notes || undefined,
      items: selectedIds.map((id) => ({ item_id: id, qty_ordered: selectedQty[id] })),
    })
    if (res.success && res.po_numbers) {
      setSuccessMsg(`Draft PO berhasil dibuat (${res.po_numbers.join(', ')}) dan menunggu approval Procurement.`)
      setSelectedQty({})
      setOpenModal(false)
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal membuat Draft PO')
    }
    setSaving(false)
  }

  const statusBadge = (s: PlanningRow['status']) => {
    if (s === 'CRITICAL') return <Badge variant="danger">CRITICAL</Badge>
    if (s === 'REORDER') return <Badge variant="warning">REORDER</Badge>
    if (s === 'OVERSTOCK') return <Badge variant="secondary">OVERSTOCK</Badge>
    return <Badge variant="success">SAFE</Badge>
  }

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <TrendingUp className="h-6 w-6 text-blue-600" />
            Perencanaan Stok &amp; Reorder (Supply Planner)
          </h1>
          <p className="text-sm text-slate-500">
            Pantau DOI (Days of Inventory), stok proyeksi, PO berjalan (On-Order), dan buat Draft PO restock otomatis.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="outline"
            onClick={() => {
              const excelRows = filtered.map((r) => ({
                Kode_Item: r.item_code,
                Nama_Barang: r.item_name,
                UOM: r.uom,
                Stok_Salable: r.salable_available,
                Karantina: r.quarantine_qty,
                On_Order_PO: r.on_order_qty,
                ETA_Terdekat: r.nearest_eta ? format(new Date(r.nearest_eta), 'yyyy-MM-dd') : '-',
                Open_Demand: r.open_demand_qty,
                Proyeksi_Stok: r.projected_stock,
                Avg_Keluar_Harian: r.avg_daily_demand,
                DOI_Hari: r.doi_days ?? '-',
                Min_Stok: r.min_stock,
                Max_Stok: r.max_stock,
                Lead_Time_Hari: r.lead_time_days,
                MOQ: r.moq,
                Rekomendasi_Order: r.suggested_qty,
                Status: r.status,
              }))
              exportSheetWithHeaders(
                excelRows,
                ['Kode_Item', 'Nama_Barang', 'UOM', 'Stok_Salable', 'Karantina', 'On_Order_PO', 'ETA_Terdekat', 'Open_Demand', 'Proyeksi_Stok', 'Avg_Keluar_Harian', 'DOI_Hari', 'Min_Stok', 'Max_Stok', 'Lead_Time_Hari', 'MOQ', 'Rekomendasi_Order', 'Status'],
                'Supply_Planning',
                'supply_planning',
                'active'
              )
            }}
            className="gap-1.5 text-xs"
          >
            <Download className="h-4 w-4" /> Export Excel
          </Button>
          {canCreateDraftPO && (
            <Button
              disabled={selectedIds.length === 0}
              onClick={() => {
                setErrorMsg(null)
                setOpenModal(true)
              }}
              className="gap-1.5"
            >
              <ShoppingCart className="h-4 w-4" /> Buat Draft PO ({selectedIds.length} SKU)
            </Button>
          )}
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

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
        <Card>
          <CardContent className="p-3">
            <div className="text-slate-500">Total SKU Aktif</div>
            <div className="text-lg font-bold font-mono">{rows.length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <div className="text-slate-500">SKU Kritis (&le; Min Stok)</div>
            <div className="text-lg font-bold font-mono text-rose-700">{criticalCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <div className="text-slate-500">Perlu Reorder</div>
            <div className="text-lg font-bold font-mono text-amber-700">{reorderCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3">
            <div className="text-slate-500">SKU On-Order (PO Berjalan)</div>
            <div className="text-lg font-bold font-mono text-blue-700">{onOrderSkus}</div>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-3 bg-slate-50 p-3 rounded-lg border">
        <div className="relative w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            placeholder="Cari kode atau nama SKU..."
            className="pl-9 bg-white h-9 text-xs"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              pag.setCurrentPage(1)
            }}
          />
        </div>
        <select
          aria-label="Filter Status Planning"
          className="border border-slate-300 rounded-md px-3 py-1.5 text-xs bg-white h-9"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as typeof statusFilter)
            pag.setCurrentPage(1)
          }}
        >
          <option value="ALL">Semua Status</option>
          <option value="CRITICAL">CRITICAL</option>
          <option value="REORDER">REORDER</option>
          <option value="SAFE">SAFE</option>
          <option value="OVERSTOCK">OVERSTOCK</option>
        </select>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
          <CardTitle className="text-base">Matriks Proyeksi Stok &amp; DOI ({filtered.length} SKU)</CardTitle>
          <PageSizeSelect id="planning-page-size" value={pag.pageSize} onChange={pag.setPageSize} />
        </CardHeader>
        <CardContent>
          <div className="border rounded-lg overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {canCreateDraftPO && <TableHead className="w-10 text-center">Pilih</TableHead>}
                  <TableHead>SKU</TableHead>
                  <TableHead className="text-right">Salable</TableHead>
                  <TableHead className="text-right">On-Order PO</TableHead>
                  <TableHead className="text-right">Open Demand</TableHead>
                  <TableHead className="text-right">Proyeksi</TableHead>
                  <TableHead className="text-right">Avg/Hari</TableHead>
                  <TableHead className="text-center">DOI</TableHead>
                  <TableHead className="text-right">Min / Max</TableHead>
                  <TableHead className="text-right">Saran Order</TableHead>
                  <TableHead className="text-center">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pag.paginatedItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={canCreateDraftPO ? 11 : 10} className="text-center py-8 text-slate-400">
                      Tidak ada SKU yang sesuai filter
                    </TableCell>
                  </TableRow>
                ) : (
                  pag.paginatedItems.map((r) => {
                    const isChecked = Boolean(selectedQty[r.id])
                    return (
                      <TableRow key={r.id}>
                        {canCreateDraftPO && (
                          <TableCell className="text-center">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleSelect(r)}
                              className="h-4 w-4 rounded border-slate-300"
                            />
                          </TableCell>
                        )}
                        <TableCell>
                          <div className="font-mono text-xs font-bold text-blue-700">{r.item_code}</div>
                          <div className="text-xs font-medium text-slate-800">{r.item_name}</div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs font-semibold">
                          {r.salable_available.toLocaleString('id-ID')} {r.uom}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          <div className="text-blue-700 font-semibold">{r.on_order_qty.toLocaleString('id-ID')}</div>
                          {r.nearest_eta && (
                            <div className="text-[10px] text-slate-400">
                              ETA {format(new Date(r.nearest_eta), 'dd/MM')}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs text-amber-700">
                          {r.open_demand_qty.toLocaleString('id-ID')}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs font-bold">
                          {r.projected_stock.toLocaleString('id-ID')}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">{r.avg_daily_demand}</TableCell>
                        <TableCell className="text-center font-mono text-xs">
                          {r.doi_days === null ? '-' : `${r.doi_days} hr`}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs text-slate-500">
                          {r.min_stock} / {r.max_stock || '-'}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs font-bold text-emerald-700">
                          {r.suggested_qty > 0 ? r.suggested_qty.toLocaleString('id-ID') : '-'}
                        </TableCell>
                        <TableCell className="text-center">{statusBadge(r.status)}</TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>
          <TablePaginationFooter
            totalItems={pag.totalItems}
            pageSize={pag.pageSize}
            currentPage={pag.currentPage}
            onPageChange={pag.setCurrentPage}
            itemLabel="SKU"
          />
        </CardContent>
      </Card>

      <Dialog open={openModal} onOpenChange={setOpenModal}>
        <DialogContent className="max-w-xl" onClose={() => setOpenModal(false)}>
          <form onSubmit={handleSubmitDraftPO} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Buat Draft PO dari Supply Planner ({selectedIds.length} SKU)</DialogTitle>
            </DialogHeader>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <Label>Vendor / Supplier</Label>
                <select
                  required
                  className="w-full mt-1 border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-10"
                  value={vendorName}
                  onChange={(e) => setVendorName(e.target.value)}
                >
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.contact_code} — {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label>TOP (Payment Terms)</Label>
                <Input
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(e.target.value)}
                  placeholder="NET 30"
                  className="mt-1 h-10 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label>Estimasi Tiba (ETA) — Opsional</Label>
                <Input
                  type="date"
                  value={expectedDate}
                  onChange={(e) => setExpectedDate(e.target.value)}
                  className="mt-1 h-10 text-xs"
                />
              </div>
              <div>
                <Label>Catatan Planner</Label>
                <Input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Restock berdasarkan ROP/DOI"
                  className="mt-1 h-10 text-xs"
                />
              </div>
            </div>
            <div className="max-h-48 overflow-y-auto border rounded-md p-2 space-y-1.5 text-xs">
              {selectedIds.map((id) => {
                const row = rows.find((x) => x.id === id)
                if (!row) return null
                return (
                  <div key={id} className="flex items-center justify-between gap-2 bg-slate-50 px-2 py-1.5 rounded">
                    <span className="truncate font-medium">
                      {row.item_code} — {row.item_name}
                    </span>
                    <Input
                      type="number"
                      min={1}
                      value={selectedQty[id]}
                      onChange={(e) =>
                        setSelectedQty((prev) => ({
                          ...prev,
                          [id]: Math.max(1, Number(e.target.value) || 1),
                        }))
                      }
                      className="w-24 h-8 text-xs text-right font-mono bg-white"
                    />
                  </div>
                )
              })}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpenModal(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={saving || !vendorName}>
                {saving ? 'Menyimpan...' : 'Kirim ke Procurement (Pending Approval)'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
