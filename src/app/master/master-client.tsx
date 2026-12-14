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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import {
  createStorageLocation,
  updateStorageLocation,
  toggleStorageLocationActive,
  createMasterItem,
  updateMasterItem,
  toggleMasterItemActive,
} from '@/lib/actions'
import {
  ITEM_CATEGORY_OPTIONS,
  getItemCategoryLabel,
  type ItemCategory,
} from '@/lib/import-types'
import {
  DRUG_CLASS_OPTIONS,
  getDrugClassLabel,
  type DrugClass,
} from '@/lib/cdob-types'
import { PageSizeSelect, TablePaginationFooter, usePagination } from '@/components/table-pagination'
import {
  Plus,
  Search,
  Download,
  CheckCircle2,
  AlertCircle,
  Pencil,
  Power,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'

interface LocationData {
  id: number
  zone_code: string
  zone_name: string
  bin_code: string
  is_salable: boolean
  is_dedicated_outbound?: boolean
  is_active?: boolean
  description: string | null
  _count: { inventoryBatches: number }
}

interface ItemData {
  id: number
  item_code: string
  item_name: string
  category: string
  drug_class: string
  uom: string
  default_zone_code: string
  min_stock: number
  max_stock?: number
  lead_time_days?: number
  moq?: number
  pack_size?: number
  return_window_days: number
  sale_price: number
  is_active: boolean
  total_qty?: number
  _count: { inventoryBatches: number }
}

interface ZoneOption {
  code: string
  name: string
  is_salable: boolean
  is_dedicated_outbound?: boolean
}

const BASE_ZONE_PRESETS: ZoneOption[] = [
  { code: '01', name: 'Cold Chain / Barang Dingin (2°C–8°C)', is_salable: true, is_dedicated_outbound: false },
  { code: '02', name: 'Cool Storage / Barang Sejuk (8°C–15°C)', is_salable: true, is_dedicated_outbound: false },
  { code: '03', name: 'Ambient / Barang Suhu Ruang (15°C–30°C)', is_salable: true, is_dedicated_outbound: false },
  { code: '23', name: 'Return / Barang Retur', is_salable: false, is_dedicated_outbound: false },
  { code: '25', name: 'Expired / Barang Kedaluwarsa', is_salable: false, is_dedicated_outbound: false },
  { code: '27', name: 'Quarantine / Karantina', is_salable: false, is_dedicated_outbound: false },
  { code: '31', name: 'RAB / Stok Khusus Opening Klinik', is_salable: false, is_dedicated_outbound: true },
]

const ITEM_PAGE_SIZE_OPTIONS = [10, 25, 50] as const
type ItemPageSizeOption = (typeof ITEM_PAGE_SIZE_OPTIONS)[number]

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

function getCategoryBadge(category: string) {
  const key = (category || '').trim().toUpperCase()
  if (key === 'OBAT') {
    return (
      <Badge variant="outline" className="text-blue-700 border-blue-300 bg-blue-50">
        Obat
      </Badge>
    )
  }
  if (key === 'ALKES') {
    return <Badge variant="warning">Alkes</Badge>
  }
  if (key === 'KOSMETIKA') {
    return (
      <Badge variant="outline" className="text-purple-700 border-purple-300 bg-purple-50">
        Kosmetika
      </Badge>
    )
  }
  return (
    <Badge variant="outline" className="text-slate-600 border-slate-300 bg-slate-50">
      Lainnya
    </Badge>
  )
}

export default function MasterClient({
  initialLocations,
  initialItems,
  canEditMaster = true,
  canToggleStatus = true,
}: {
  initialLocations: LocationData[]
  initialItems: ItemData[]
  canEditMaster?: boolean
  canToggleStatus?: boolean
}) {
  const router = useRouter()
  const locations = initialLocations
  const items = initialItems

  const [locSearch, setLocSearch] = useState('')
  const [itemSearch, setItemSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | ItemCategory>('ALL')
  const [itemStatusFilter, setItemStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL')
  const [itemPageSize, setItemPageSize] = useState<ItemPageSizeOption>(10)
  const [itemPage, setItemPage] = useState(1)

  // Modals
  const [openLocModal, setOpenLocModal] = useState(false)
  const [openItemModal, setOpenItemModal] = useState(false)
  const [editingItem, setEditingItem] = useState<ItemData | null>(null)
  const [togglingItemId, setTogglingItemId] = useState<number | null>(null)

  // Merge base zone presets with any custom zones already saved in DB
  const zoneMap = new Map<string, ZoneOption>()
  for (const preset of BASE_ZONE_PRESETS) {
    zoneMap.set(preset.code, preset)
  }
  for (const loc of locations) {
    const code = loc.zone_code.trim().toUpperCase()
    if (!zoneMap.has(code)) {
      zoneMap.set(code, {
        code,
        name: loc.zone_name,
        is_salable: loc.is_salable,
        is_dedicated_outbound: Boolean(loc.is_dedicated_outbound),
      })
    }
  }
  const availableZones = Array.from(zoneMap.values())

  // Location form states
  const [locPresetKey, setLocPresetKey] = useState<string>('03')
  const [locForm, setLocForm] = useState({
    zone_code: '03',
    zone_name: BASE_ZONE_PRESETS[2].name,
    bin_code: '',
    is_salable: true,
    is_dedicated_outbound: false,
    description: '',
  })
  const [editingLoc, setEditingLoc] = useState<LocationData | null>(null)
  const [editLocDesc, setEditLocDesc] = useState('')
  const [editLocZoneName, setEditLocZoneName] = useState('')
  const [togglingLocId, setTogglingLocId] = useState<number | null>(null)
  const [locStatusFilter, setLocStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL')

  // Item form states
  const [itemZoneMode, setItemZoneMode] = useState<'PRESET' | 'CUSTOM'>('PRESET')
  const [itemForm, setItemForm] = useState<{
    item_code: string
    item_name: string
    category: ItemCategory
    drug_class: DrugClass
    uom: string
    default_zone_code: string
    min_stock: number
    max_stock: number
    lead_time_days: number
    moq: number
    pack_size: number
    return_window_days: number
    sale_price: number
    is_active: boolean
  }>({
    item_code: '',
    item_name: '',
    category: 'OBAT',
    drug_class: 'REGULER',
    uom: 'Tablet',
    default_zone_code: '03',
    min_stock: 100,
    max_stock: 0,
    lead_time_days: 7,
    moq: 1,
    pack_size: 1,
    return_window_days: 90,
    sale_price: 1500,
    is_active: true,
  })

  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const handleZonePresetSelect = (selected: string) => {
    setLocPresetKey(selected)
    if (selected === '__CUSTOM__') {
      setLocForm({
        ...locForm,
        zone_code: '',
        zone_name: '',
        is_salable: true,
        is_dedicated_outbound: false,
      })
      return
    }
    const found = zoneMap.get(selected)
    if (found) {
      setLocForm({
        ...locForm,
        zone_code: found.code,
        zone_name: found.name,
        is_salable: found.is_salable,
        is_dedicated_outbound: Boolean(found.is_dedicated_outbound),
      })
    }
  }

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setErrorMsg(null)
    setSuccessMsg(null)

    const res = await createStorageLocation(locForm)
    if (res.success && res.data) {
      setSuccessMsg(`Lokasi ${res.data.bin_code} berhasil ditambahkan!`)
      setOpenLocModal(false)
      setLocPresetKey('03')
      setLocForm({
        zone_code: '03',
        zone_name: BASE_ZONE_PRESETS[2].name,
        bin_code: '',
        is_salable: true,
        is_dedicated_outbound: false,
        description: '',
      })
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal menyimpan lokasi')
    }
    setLoading(false)
  }

  const openCreateItemModal = () => {
    setEditingItem(null)
    setErrorMsg(null)
    setItemZoneMode('PRESET')
    setItemForm({
      item_code: '',
      item_name: '',
      category: 'OBAT',
      drug_class: 'REGULER',
      uom: 'Tablet',
      default_zone_code: '03',
      min_stock: 100,
      max_stock: 0,
      lead_time_days: 7,
      moq: 1,
      pack_size: 1,
      return_window_days: 90,
      sale_price: 1500,
      is_active: true,
    })
    setOpenItemModal(true)
  }

  const openEditItemModal = (item: ItemData) => {
    setEditingItem(item)
    setErrorMsg(null)
    const upperCat = (item.category || '').trim().toUpperCase()
    const mappedCat: ItemCategory =
      upperCat === 'OBAT' || upperCat === 'ALKES' || upperCat === 'KOSMETIKA' || upperCat === 'LAINNYA'
        ? (upperCat as ItemCategory)
        : 'LAINNYA'
    const upperDC = (item.drug_class || 'REGULER').trim().toUpperCase()
    const mappedDC: DrugClass =
      upperDC === 'PREKURSOR' ||
      upperDC === 'PSIKOTROPIKA' ||
      upperDC === 'OOT' ||
      upperDC === 'NARKOTIKA'
        ? (upperDC as DrugClass)
        : 'REGULER'
    const zoneCode = item.default_zone_code.trim().toUpperCase()
    setItemZoneMode(zoneMap.has(zoneCode) ? 'PRESET' : 'CUSTOM')
    setItemForm({
      item_code: item.item_code,
      item_name: item.item_name,
      category: mappedCat,
      drug_class: mappedDC,
      uom: item.uom,
      default_zone_code: zoneCode,
      min_stock: item.min_stock,
      max_stock: item.max_stock ?? 0,
      lead_time_days: item.lead_time_days ?? 7,
      moq: item.moq ?? 1,
      pack_size: item.pack_size ?? 1,
      return_window_days: item.return_window_days ?? 90,
      sale_price: item.sale_price,
      is_active: item.is_active,
    })
    setOpenItemModal(true)
  }

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setErrorMsg(null)
    setSuccessMsg(null)

    if (editingItem) {
      const res = await updateMasterItem(editingItem.id, itemForm)
      if (res.success && res.data) {
        setSuccessMsg(`Item ${res.data.item_code} (${res.data.item_name}) berhasil diperbarui!`)
        setOpenItemModal(false)
        setEditingItem(null)
        router.refresh()
      } else {
        setErrorMsg(res.error || 'Gagal memperbarui item')
      }
    } else {
      const res = await createMasterItem(itemForm)
      if (res.success && res.data) {
        setSuccessMsg(`Item ${res.data.item_code} berhasil ditambahkan!`)
        setOpenItemModal(false)
        setItemZoneMode('PRESET')
        setItemForm({
          item_code: '',
          item_name: '',
          category: 'OBAT',
          drug_class: 'REGULER',
          uom: 'Tablet',
          default_zone_code: '03',
          min_stock: 100,
          max_stock: 0,
          lead_time_days: 7,
          moq: 1,
          pack_size: 1,
          return_window_days: 90,
          sale_price: 1500,
          is_active: true,
        })
        router.refresh()
      } else {
        setErrorMsg(res.error || 'Gagal menyimpan item')
      }
    }
    setLoading(false)
  }

  const handleToggleItemActive = async (item: ItemData) => {
    const nextState = !item.is_active
    setTogglingItemId(item.id)
    setErrorMsg(null)
    setSuccessMsg(null)

    const res = await toggleMasterItemActive(item.id, nextState)
    if (res.success && res.data) {
      setSuccessMsg(
        `Item ${res.data.item_name} (${res.data.item_code}) berhasil ${
          nextState ? 'diaktifkan kembali' : 'dinonaktifkan'
        }.`
      )
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal mengubah status item')
    }
    setTogglingItemId(null)
  }

  const handleToggleLocationActive = async (loc: LocationData) => {
    const currentlyActive = loc.is_active !== false
    const nextState = !currentlyActive
    setTogglingLocId(loc.id)
    setErrorMsg(null)
    setSuccessMsg(null)

    const res = await toggleStorageLocationActive(loc.id, nextState)
    if (res.success && res.data) {
      setSuccessMsg(
        `Lokasi rak ${res.data.bin_code} berhasil ${nextState ? 'diaktifkan kembali' : 'dinonaktifkan'}.`
      )
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal mengubah status lokasi rak')
    }
    setTogglingLocId(null)
  }

  const filteredLocations = locations.filter((l) => {
    const isAct = l.is_active !== false
    if (locStatusFilter === 'ACTIVE' && !isAct) return false
    if (locStatusFilter === 'INACTIVE' && isAct) return false
    const q = locSearch.toLowerCase()
    return (
      l.bin_code.toLowerCase().includes(q) ||
      l.zone_name.toLowerCase().includes(q) ||
      l.zone_code.toLowerCase().includes(q) ||
      (l.description || '').toLowerCase().includes(q)
    )
  })
  const locPag = usePagination(filteredLocations, 10)

  const filteredItems = items.filter(
    (i) =>
      (categoryFilter === 'ALL' || (i.category || 'LAINNYA').toUpperCase() === categoryFilter) &&
      (itemStatusFilter === 'ALL' || (itemStatusFilter === 'ACTIVE' ? i.is_active : !i.is_active)) &&
      (i.item_code.toLowerCase().includes(itemSearch.toLowerCase()) ||
        i.item_name.toLowerCase().includes(itemSearch.toLowerCase()) ||
        getItemCategoryLabel(i.category).toLowerCase().includes(itemSearch.toLowerCase()))
  )

  const totalItemPages = Math.max(1, Math.ceil(filteredItems.length / itemPageSize))
  const safeItemPage = Math.min(itemPage, totalItemPages)
  const itemStartIndex = (safeItemPage - 1) * itemPageSize
  const itemEndIndex = Math.min(itemStartIndex + itemPageSize, filteredItems.length)
  const paginatedItems = filteredItems.slice(itemStartIndex, itemStartIndex + itemPageSize)
  const itemPaginationPages = getPaginationPages(safeItemPage, totalItemPages)

  const activeItemsCount = items.filter((i) => i.is_active).length
  const inactiveItemsCount = items.length - activeItemsCount

  const formatZoneBadgeLabel = (zoneCode: string) => {
    const z = zoneMap.get(zoneCode.trim().toUpperCase())
    if (!z) return `Zona ${zoneCode}`
    const shortName = z.name.split('/')[0].split('(')[0].trim()
    return `Zona ${zoneCode} (${shortName})`
  }

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Master Item & Manajemen Lokasi
          </h1>
          <p className="text-sm text-slate-500">
            Kelola master lokasi penyimpanan hirarki 2-tier (Ruangan + Rak) dan master item.
          </p>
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

      <Tabs defaultValue="locations">
        <TabsList className="mb-4">
          <TabsTrigger value="locations">Lokasi Penyimpanan (Rak/Ruangan)</TabsTrigger>
          <TabsTrigger value="items">Master Item</TabsTrigger>
        </TabsList>

        {/* TAB 1: LOCATIONS */}
        <TabsContent value="locations" className="space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-72">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  placeholder="Cari kode bin, zona, keterangan..."
                  className="pl-9"
                  value={locSearch}
                  onChange={(e) => setLocSearch(e.target.value)}
                />
              </div>
              <select
                aria-label="Filter Status Lokasi"
                className="border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-10"
                value={locStatusFilter}
                onChange={(e) => setLocStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}
              >
                <option value="ALL">Semua Status</option>
                <option value="ACTIVE">Hanya Aktif</option>
                <option value="INACTIVE">Hanya Nonaktif</option>
              </select>
            </div>
            <Button
              onClick={() => {
                setErrorMsg(null)
                setOpenLocModal(true)
              }}
              className="flex items-center gap-2"
            >
              <Plus className="h-4 w-4" /> Tambah Lokasi Rak
            </Button>
          </div>

          <Card>
            <CardHeader className="pb-2 flex flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">
                Daftar Rak / Lokasi Penyimpanan ({filteredLocations.length})
              </CardTitle>
              <PageSizeSelect
                id="loc-page-size"
                value={locPag.pageSize}
                onChange={locPag.setPageSize}
              />
            </CardHeader>
            <CardContent>
              <div className="border rounded-lg overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Kode Rak (Bin)</TableHead>
                      <TableHead>Kode Zona</TableHead>
                      <TableHead>Kategori Ruangan</TableHead>
                      <TableHead>Status Salable / FEFO</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Deskripsi</TableHead>
                      <TableHead className="text-right">Total Batch Aktif</TableHead>
                      <TableHead className="text-right">Aksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {locPag.paginatedItems.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center py-8 text-slate-400">
                          Tidak ada data rak / lokasi yang sesuai filter.
                        </TableCell>
                      </TableRow>
                    ) : (
                      locPag.paginatedItems.map((loc) => {
                        const isActiveLoc = loc.is_active !== false
                        return (
                        <TableRow key={loc.id} className={!isActiveLoc ? 'bg-slate-50/70 opacity-75' : undefined}>
                          <TableCell className="font-bold text-slate-900 font-mono">
                            {loc.bin_code}
                          </TableCell>
                          <TableCell className="font-mono text-xs">{loc.zone_code}</TableCell>
                          <TableCell className="text-sm font-medium">{loc.zone_name}</TableCell>
                          <TableCell>
                            {loc.is_dedicated_outbound ? (
                              <Badge className="bg-indigo-100 text-indigo-800 border-indigo-200 hover:bg-indigo-100">
                                DEDICATED / RAB
                              </Badge>
                            ) : loc.is_salable ? (
                              <Badge variant="success">SALABLE / PICKABLE</Badge>
                            ) : (
                              <Badge variant="danger">NON-SALABLE (BLOCKED)</Badge>
                            )}
                          </TableCell>
                          <TableCell>
                            {isActiveLoc ? (
                              <Badge variant="success" className="text-[10px]">Aktif</Badge>
                            ) : (
                              <Badge variant="secondary" className="text-[10px] text-slate-600">Nonaktif</Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-slate-600">
                            {loc.description || '-'}
                          </TableCell>
                          <TableCell className="text-right font-mono font-medium">
                            {loc._count.inventoryBatches}
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1">
                              {canEditMaster && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setEditingLoc(loc)
                                    setEditLocZoneName(loc.zone_name)
                                    setEditLocDesc(loc.description || '')
                                    setErrorMsg(null)
                                  }}
                                  className="h-7 px-2 text-xs gap-1"
                                >
                                  <Pencil className="h-3 w-3" /> Edit
                                </Button>
                              )}
                              {canToggleStatus && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={togglingLocId === loc.id}
                                  onClick={() => handleToggleLocationActive(loc)}
                                  className={`h-7 px-2 text-xs gap-1 ${
                                    isActiveLoc
                                      ? 'text-rose-700 border-rose-200 hover:bg-rose-50'
                                      : 'text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                                  }`}
                                >
                                  <Power className="h-3 w-3" />
                                  {togglingLocId === loc.id
                                    ? '...'
                                    : isActiveLoc
                                    ? 'Nonaktifkan'
                                    : 'Aktifkan'}
                                </Button>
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
                totalItems={locPag.totalItems}
                pageSize={locPag.pageSize}
                currentPage={locPag.currentPage}
                onPageChange={locPag.setCurrentPage}
                itemLabel="lokasi"
              />
            </CardContent>
          </Card>

          {/* Modal Edit Keterangan / Nama Slot Lokasi (misal rename RAB 31-A..31-E per klinik opening) */}
          <Dialog open={!!editingLoc} onOpenChange={(o) => !o && setEditingLoc(null)}>
            <DialogContent className="max-w-md" onClose={() => setEditingLoc(null)}>
              {editingLoc && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault()
                    setLoading(true)
                    setErrorMsg(null)
                    setSuccessMsg(null)
                    const res = await updateStorageLocation(editingLoc.id, {
                      zone_name: editLocZoneName,
                      description: editLocDesc,
                    })
                    if (res.success) {
                      setSuccessMsg(`Keterangan lokasi ${editingLoc.bin_code} berhasil diperbarui!`)
                      setEditingLoc(null)
                      router.refresh()
                    } else {
                      setErrorMsg(res.error || 'Gagal memperbarui lokasi')
                    }
                    setLoading(false)
                  }}
                >
                  <DialogHeader>
                    <DialogTitle>Edit Lokasi {editingLoc.bin_code} (Zona {editingLoc.zone_code})</DialogTitle>
                  </DialogHeader>
                  <div className="space-y-3 py-3">
                    <div>
                      <Label htmlFor="edit_loc_zone_name">Nama Kategori Zona</Label>
                      <Input
                        id="edit_loc_zone_name"
                        required
                        value={editLocZoneName}
                        onChange={(e) => setEditLocZoneName(e.target.value)}
                        className="mt-1 text-xs"
                      />
                    </div>
                    <div>
                      <Label htmlFor="edit_loc_desc">Keterangan / Nama Slot Klinik</Label>
                      <Input
                        id="edit_loc_desc"
                        autoFocus
                        placeholder="Contoh: RAB Opening — Klinik Bintaro"
                        value={editLocDesc}
                        onChange={(e) => setEditLocDesc(e.target.value)}
                        className="mt-1 text-xs"
                      />
                    </div>
                  </div>
                  <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setEditingLoc(null)}>
                      Batal
                    </Button>
                    <Button type="submit" disabled={loading}>
                      {loading ? 'Menyimpan...' : 'Simpan Perubahan'}
                    </Button>
                  </DialogFooter>
                </form>
              )}
            </DialogContent>
          </Dialog>
        </TabsContent>

        {/* TAB 2: MASTER ITEM */}
        <TabsContent value="items" className="space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-72">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                <Input
                  placeholder="Cari kode item, nama, kategori..."
                  className="pl-9"
                  value={itemSearch}
                  onChange={(e) => {
                    setItemSearch(e.target.value)
                    setItemPage(1)
                  }}
                />
              </div>
              <select
                aria-label="Filter kategori item"
                className="border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-9"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value as 'ALL' | ItemCategory)
                  setItemPage(1)
                }}
              >
                <option value="ALL">Semua Kategori ({items.length})</option>
                {ITEM_CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter status item"
                className="border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-9"
                value={itemStatusFilter}
                onChange={(e) => {
                  setItemStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')
                  setItemPage(1)
                }}
              >
                <option value="ALL">Semua Status ({items.length})</option>
                <option value="ACTIVE">Active ({activeItemsCount})</option>
                <option value="INACTIVE">Inactive ({inactiveItemsCount})</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  const rows = filteredItems.map((i) => ({
                    item_code: i.item_code,
                    item_name: i.item_name,
                    category: i.category,
                    status: i.is_active ? 'ACTIVE' : 'INACTIVE',
                    uom: i.uom,
                    default_zone_code: i.default_zone_code,
                    harga: i.sale_price,
                    min_stock: i.min_stock,
                    quantity: i.total_qty ?? 0,
                  }))
                  const ws = XLSX.utils.json_to_sheet(rows)
                  const wb = XLSX.utils.book_new()
                  XLSX.utils.book_append_sheet(wb, ws, 'Master_Items')
                  XLSX.writeFile(wb, 'master_items.xlsx')
                }}
                className="flex items-center gap-2 text-xs"
              >
                <Download className="h-4 w-4" /> Export Master Item Excel
              </Button>
              <Button onClick={openCreateItemModal} className="flex items-center gap-2">
                <Plus className="h-4 w-4" /> Tambah Master Item
              </Button>
            </div>
          </div>

          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
              <CardTitle className="text-base">Daftar Master Item ({filteredItems.length})</CardTitle>
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <label htmlFor="master-items-page-size" className="whitespace-nowrap">
                  Tampilkan
                </label>
                <select
                  id="master-items-page-size"
                  aria-label="Jumlah baris item per halaman"
                  className="border border-slate-300 rounded-md px-2 py-1 text-xs bg-white h-8 font-medium text-slate-700"
                  value={itemPageSize}
                  onChange={(e) => {
                    setItemPageSize(Number(e.target.value) as ItemPageSizeOption)
                    setItemPage(1)
                  }}
                >
                  {ITEM_PAGE_SIZE_OPTIONS.map((size) => (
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
                      <TableHead>Kode Item</TableHead>
                      <TableHead>Nama Item</TableHead>
                      <TableHead>Kategori</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Satuan</TableHead>
                      <TableHead>Zona Standar</TableHead>
                      <TableHead className="text-right">Harga</TableHead>
                      <TableHead className="text-right">Min. Stock</TableHead>
                      <TableHead className="text-right">Total Qty</TableHead>
                      <TableHead className="text-center">Aksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredItems.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={10} className="text-center py-6 text-slate-400">
                          Tidak ada data item yang cocok
                        </TableCell>
                      </TableRow>
                    ) : (
                      paginatedItems.map((item) => (
                        <TableRow
                          key={item.id}
                          className={!item.is_active ? 'bg-slate-50/80 opacity-75' : ''}
                        >
                          <TableCell className="font-bold text-slate-900 font-mono text-xs">
                            {item.item_code}
                          </TableCell>
                          <TableCell className="text-sm font-semibold">{item.item_name}</TableCell>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-1">
                              {getCategoryBadge(item.category)}
                              {item.category === 'OBAT' &&
                                item.drug_class &&
                                item.drug_class !== 'REGULER' && (
                                  <Badge variant="danger" className="text-[10px]">
                                    {getDrugClassLabel(item.drug_class)}
                                  </Badge>
                                )}
                            </div>
                          </TableCell>
                          <TableCell>
                            {item.is_active ? (
                              <Badge variant="success">ACTIVE</Badge>
                            ) : (
                              <Badge variant="danger">INACTIVE</Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">{item.uom}</TableCell>
                          <TableCell>
                            <Badge variant="outline">
                              {formatZoneBadgeLabel(item.default_zone_code)}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs text-emerald-700 font-semibold">
                            Rp {item.sale_price.toLocaleString('id-ID')}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs">
                            {item.min_stock}
                          </TableCell>
                          <TableCell className="text-right font-mono font-medium">
                            {(item.total_qty ?? 0).toLocaleString('id-ID')}
                          </TableCell>
                          <TableCell className="text-right space-x-1.5 whitespace-nowrap">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={!canEditMaster}
                              onClick={() => openEditItemModal(item)}
                              title={!canEditMaster ? 'Hanya Admin/APJ/Kepala Gudang' : undefined}
                              className="h-8 gap-1 text-xs"
                            >
                              <Pencil className="h-3.5 w-3.5" /> Edit
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={togglingItemId === item.id || !canToggleStatus}
                              onClick={() => handleToggleItemActive(item)}
                              title={!canToggleStatus ? 'Hanya Admin/APJ yang dapat mengubah status' : undefined}
                              className={`h-8 gap-1 text-xs ${
                                item.is_active
                                  ? 'text-rose-600 border-rose-200 hover:bg-rose-50'
                                  : 'text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                              }`}
                            >
                              <Power className="h-3.5 w-3.5" />
                              {togglingItemId === item.id
                                ? 'Menyimpan...'
                                : item.is_active
                                ? 'Nonaktifkan'
                                : 'Aktifkan'}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
              <TablePaginationFooter
                totalItems={filteredItems.length}
                pageSize={itemPageSize}
                currentPage={safeItemPage}
                onPageChange={setItemPage}
                itemLabel="item"
              />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* MODAL TAMBAH LOKASI */}
      <Dialog open={openLocModal} onOpenChange={setOpenLocModal}>
        <DialogContent onClose={() => setOpenLocModal(false)}>
          <form onSubmit={handleSaveLocation}>
            <DialogHeader>
              <DialogTitle>Tambah Lokasi Penyimpanan (Rak/Bin)</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div>
                <Label htmlFor="zone_code">Kategori Ruangan / Zona</Label>
                <select
                  id="zone_code"
                  className="w-full mt-1 border border-slate-300 rounded-md p-2 text-sm bg-white"
                  value={locPresetKey}
                  onChange={(e) => handleZonePresetSelect(e.target.value)}
                >
                  {availableZones.map((z) => (
                    <option key={z.code} value={z.code}>
                      {z.code} — {z.name} [
                      {z.is_dedicated_outbound ? 'Dedicated / RAB' : z.is_salable ? 'Salable' : 'Non-Salable'}]
                    </option>
                  ))}
                  <option value="__CUSTOM__">+ Tambah Kategori / Zona Baru (Custom)</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="zone_code_input">Kode Zona</Label>
                  <Input
                    id="zone_code_input"
                    required
                    placeholder="e.g. 04, 31, RAB"
                    value={locForm.zone_code}
                    onChange={(e) => {
                      const nextCode = e.target.value.toUpperCase()
                      setLocForm({ ...locForm, zone_code: nextCode })
                      setLocPresetKey(zoneMap.has(nextCode) ? nextCode : '__CUSTOM__')
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="zone_salable_select">Peruntukan Rak / FEFO</Label>
                  <select
                    id="zone_salable_select"
                    className="w-full mt-1 border border-slate-300 rounded-md p-2 text-sm bg-white"
                    value={
                      locForm.is_dedicated_outbound
                        ? 'DEDICATED'
                        : locForm.is_salable
                        ? 'SALABLE'
                        : 'BLOCKED'
                    }
                    onChange={(e) => {
                      const mode = e.target.value
                      setLocForm({
                        ...locForm,
                        is_salable: mode === 'SALABLE',
                        is_dedicated_outbound: mode === 'DEDICATED',
                      })
                    }}
                  >
                    <option value="SALABLE">Reguler / Salable (FEFO Umum)</option>
                    <option value="DEDICATED">Khusus Proyek / RAB (Dedicated Outbound)</option>
                    <option value="BLOCKED">Non-Salable / Blocked (Karantina, Retur, ED)</option>
                  </select>
                </div>
              </div>

              <div>
                <Label htmlFor="zone_name_input">Nama Kategori Ruangan / Zona</Label>
                <Input
                  id="zone_name_input"
                  required
                  placeholder="e.g. Ruang Kosmetika / Suhu Khusus"
                  value={locForm.zone_name}
                  onChange={(e) => setLocForm({ ...locForm, zone_name: e.target.value })}
                />
              </div>

              <div>
                <Label htmlFor="bin_code">
                  Kode Bin / Rak (Harus Unik, contoh: {locForm.zone_code || '04'}-A)
                </Label>
                <Input
                  id="bin_code"
                  required
                  placeholder={`e.g. ${locForm.zone_code || '04'}-A`}
                  value={locForm.bin_code}
                  onChange={(e) => setLocForm({ ...locForm, bin_code: e.target.value })}
                />
              </div>

              <div>
                <Label htmlFor="description">Keterangan / Posisi Rak</Label>
                <Input
                  id="description"
                  placeholder="e.g. Rak Tingkat 2 Sebelah Kiri"
                  value={locForm.description}
                  onChange={(e) => setLocForm({ ...locForm, description: e.target.value })}
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpenLocModal(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={loading}>
                {loading ? 'Menyimpan...' : 'Simpan Lokasi'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL TAMBAH / EDIT MASTER ITEM */}
      <Dialog open={openItemModal} onOpenChange={setOpenItemModal}>
        <DialogContent onClose={() => setOpenItemModal(false)}>
          <form onSubmit={handleSaveItem}>
            <DialogHeader>
              <DialogTitle>
                {editingItem
                  ? `Edit Master Item: ${editingItem.item_code}`
                  : 'Tambah Master Item'}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="item_code">Kode Item (Unik)</Label>
                  <Input
                    id="item_code"
                    required
                    placeholder="e.g. ITM-011"
                    value={itemForm.item_code}
                    onChange={(e) => setItemForm({ ...itemForm, item_code: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="item_category">Kategori Item</Label>
                  <select
                    id="item_category"
                    className="w-full mt-1 border border-slate-300 rounded-md p-2 text-sm bg-white"
                    value={itemForm.category}
                    onChange={(e) => {
                      const nextCat = e.target.value as ItemCategory
                      setItemForm({
                        ...itemForm,
                        category: nextCat,
                        drug_class: nextCat === 'OBAT' ? itemForm.drug_class : 'REGULER',
                      })
                    }}
                  >
                    {ITEM_CATEGORY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {itemForm.category === 'OBAT' && (
                <div>
                  <Label htmlFor="item_drug_class">Golongan Obat (Pemisahan PO / Surat Pesanan)</Label>
                  <select
                    id="item_drug_class"
                    className="w-full mt-1 border border-slate-300 rounded-md p-2 text-sm bg-white"
                    value={itemForm.drug_class}
                    onChange={(e) =>
                      setItemForm({ ...itemForm, drug_class: e.target.value as DrugClass })
                    }
                  >
                    {DRUG_CLASS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <Label htmlFor="item_name">Nama Item Lengkap</Label>
                <Input
                  id="item_name"
                  required
                  placeholder="e.g. Serum Vitamin C 20ml"
                  value={itemForm.item_name}
                  onChange={(e) => setItemForm({ ...itemForm, item_name: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <Label htmlFor="uom">Satuan (UOM)</Label>
                  <Input
                    id="uom"
                    required
                    placeholder="e.g. Box, Pcs, Botol"
                    value={itemForm.uom}
                    onChange={(e) => setItemForm({ ...itemForm, uom: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="sale_price">Harga (Rp)</Label>
                  <Input
                    id="sale_price"
                    type="number"
                    min={0}
                    step="any"
                    required
                    value={itemForm.sale_price}
                    onChange={(e) =>
                      setItemForm({ ...itemForm, sale_price: Number(e.target.value) })
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="min_stock">Minimal Stok</Label>
                  <Input
                    id="min_stock"
                    type="number"
                    min={0}
                    required
                    value={itemForm.min_stock}
                    onChange={(e) =>
                      setItemForm({ ...itemForm, min_stock: Number(e.target.value) })
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="return_window_days">Batas Retur (Hari)</Label>
                  <Input
                    id="return_window_days"
                    type="number"
                    min={0}
                    required
                    value={itemForm.return_window_days}
                    onChange={(e) =>
                      setItemForm({
                        ...itemForm,
                        return_window_days: Number(e.target.value),
                      })
                    }
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <Label htmlFor="max_stock">Max Stok (Planner)</Label>
                  <Input
                    id="max_stock"
                    type="number"
                    min={0}
                    value={itemForm.max_stock}
                    onChange={(e) =>
                      setItemForm({ ...itemForm, max_stock: Number(e.target.value) })
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="lead_time_days">Lead Time (Hari)</Label>
                  <Input
                    id="lead_time_days"
                    type="number"
                    min={0}
                    value={itemForm.lead_time_days}
                    onChange={(e) =>
                      setItemForm({ ...itemForm, lead_time_days: Number(e.target.value) })
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="moq">MOQ</Label>
                  <Input
                    id="moq"
                    type="number"
                    min={1}
                    value={itemForm.moq}
                    onChange={(e) =>
                      setItemForm({ ...itemForm, moq: Math.max(1, Number(e.target.value) || 1) })
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="pack_size">Pack Size</Label>
                  <Input
                    id="pack_size"
                    type="number"
                    min={1}
                    value={itemForm.pack_size}
                    onChange={(e) =>
                      setItemForm({ ...itemForm, pack_size: Math.max(1, Number(e.target.value) || 1) })
                    }
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="default_zone">Zona Penyimpanan Standar</Label>
                <select
                  id="default_zone"
                  className="w-full mt-1 border border-slate-300 rounded-md p-2 text-sm bg-white"
                  value={itemZoneMode === 'CUSTOM' ? '__CUSTOM__' : itemForm.default_zone_code}
                  onChange={(e) => {
                    if (e.target.value === '__CUSTOM__') {
                      setItemZoneMode('CUSTOM')
                    } else {
                      setItemZoneMode('PRESET')
                      setItemForm({ ...itemForm, default_zone_code: e.target.value })
                    }
                  }}
                >
                  {availableZones.map((z) => (
                    <option key={z.code} value={z.code}>
                      {z.code} — {z.name}
                    </option>
                  ))}
                  <option value="__CUSTOM__">+ Zona Lainnya (Custom)</option>
                </select>
                {itemZoneMode === 'CUSTOM' && (
                  <Input
                    id="default_zone_custom"
                    required
                    placeholder="Masukkan kode zona standar (contoh: 04)"
                    className="mt-2"
                    value={itemForm.default_zone_code}
                    onChange={(e) =>
                      setItemForm({
                        ...itemForm,
                        default_zone_code: e.target.value.toUpperCase(),
                      })
                    }
                  />
                )}
              </div>

              {editingItem && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    id="item_is_active"
                    type="checkbox"
                    checked={itemForm.is_active}
                    onChange={(e) => setItemForm({ ...itemForm, is_active: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <Label htmlFor="item_is_active" className="text-sm font-normal">
                    Status Item Aktif (tampil di daftar pilihan operasional)
                  </Label>
                </div>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpenItemModal(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={loading}>
                {loading
                  ? 'Menyimpan...'
                  : editingItem
                  ? 'Simpan Perubahan'
                  : 'Simpan Item'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
