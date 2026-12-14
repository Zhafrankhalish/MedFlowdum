import { prisma } from '@/lib/prisma'
import { getAllRoles, requirePageModule } from '@/lib/auth'
import {
  DEFAULT_HISTORY_DAYS,
  MAX_HISTORY_TAKE,
  MAX_REPORT_MOVEMENTS_TAKE,
  computeWindowedMovementsBalanceDesc,
  formatIsoDay,
  getHistoryCutoffDate,
  parseIsoDateParam,
} from '@/lib/query-limits'
import { getEffectivePOStatus } from '@/lib/cdob-types'
import ModuleAccessDenied from '@/components/module-access-denied'
import ReportsClient from './reports-client'

export const dynamic = 'force-dynamic'

const VALID_REPORT_TABS = new Set([
  'stock',
  'movements',
  'inbound',
  'shipping',
  'rejected-requests',
  'discrepancy',
])

export default async function ReportsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const access = await requirePageModule('REPORTS')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="REPORTS" user={access.user} />
  }

  const params = await searchParams
  const rawTab = typeof params?.tab === 'string' ? params.tab : 'stock'
  const activeTab = VALID_REPORT_TABS.has(rawTab) ? rawTab : 'stock'

  const now = new Date()
  const defaultFrom = formatIsoDay(getHistoryCutoffDate(DEFAULT_HISTORY_DAYS, now))
  const defaultTo = formatIsoDay(now)

  const serverFrom = parseIsoDateParam(params?.from) || defaultFrom
  const serverTo = parseIsoDateParam(params?.to) || defaultTo
  const rawItemId = typeof params?.itemId === 'string' ? parseInt(params.itemId, 10) : NaN
  const selectedItemId = Number.isInteger(rawItemId) && rawItemId > 0 ? rawItemId : null
  const serverSearch = typeof params?.q === 'string' ? params.q.trim() : ''
  const windowStart = new Date(`${serverFrom}T00:00:00`)
  const windowEnd = new Date(`${serverTo}T23:59:59.999`)

  const matchedItemIds =
    activeTab === 'movements' && !selectedItemId && serverSearch
      ? (
          await prisma.masterItem.findMany({
            where: {
              OR: [
                { item_name: { contains: serverSearch } },
                { item_code: { contains: serverSearch } },
              ],
            },
            select: { id: true },
            take: 50,
          })
        ).map((m) => m.id)
      : []

  const movItemScope = selectedItemId
    ? { item_id: selectedItemId }
    : matchedItemIds.length > 0
      ? { item_id: { in: matchedItemIds } }
      : serverSearch
        ? {
            OR: [
              { reference_no: { contains: serverSearch } },
              { batch_number: { contains: serverSearch } },
              { bin_code: { contains: serverSearch } },
              { actor_name: { contains: serverSearch } },
              { actor_username: { contains: serverSearch } },
            ],
          }
        : {}

  const batchItemScope = selectedItemId
    ? { item_id: selectedItemId }
    : matchedItemIds.length > 0
      ? { item_id: { in: matchedItemIds } }
      : {}

  const [
    batches,
    closingMovementSums,
    movements,
    pos,
    shipments,
    locations,
    masterItems,
    roles,
    processedRequests,
    deliveryDiscrepancies,
  ] = await Promise.all([
    // 1. Active Stock by Room & Batch (needed by tab=stock and tab=movements summary KPIs)
    activeTab === 'stock' || activeTab === 'movements'
      ? prisma.inventoryBatch.findMany({
          where: {
            qty_physical: { gt: 0 },
            ...(activeTab === 'movements' ? batchItemScope : {}),
          },
          include: { item: true, location: true },
          orderBy: [{ location: { bin_code: 'asc' } }, { expired_date: 'asc' }],
        })
      : Promise.resolve([]),
    // 2a. Closing balance per item up to windowEnd (only when tab=movements)
    activeTab === 'movements'
      ? prisma.stockMovement.groupBy({
          by: ['item_id'],
          where: {
            createdAt: { lte: windowEnd },
            movement_type: { notIn: ['RESERVE', 'RESERVE_RELEASE'] },
            ...(selectedItemId
              ? { item_id: selectedItemId }
              : matchedItemIds.length > 0
                ? { item_id: { in: matchedItemIds } }
                : {}),
          },
          _sum: { qty_change: true },
        })
      : Promise.resolve([]),
    // 2b. Windowed Stock Movements newest-first (only when tab=movements)
    activeTab === 'movements'
      ? prisma.stockMovement.findMany({
          where: {
            createdAt: { gte: windowStart, lte: windowEnd },
            ...movItemScope,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: MAX_REPORT_MOVEMENTS_TAKE,
          include: { item: true },
        })
      : Promise.resolve([]),
    // 3. Purchase Orders & GRNs (only when tab=inbound)
    activeTab === 'inbound'
      ? prisma.purchaseOrder.findMany({
          where: {
            OR: [
              { status: { in: ['OPEN', 'PARTIAL'] }, approval_status: 'APPROVED' },
              { order_date: { gte: windowStart, lte: windowEnd } },
            ],
          },
          orderBy: { order_date: 'desc' },
          take: MAX_HISTORY_TAKE,
          include: {
            contact: true,
            items: { include: { item: true } },
            goodsReceipts: true,
          },
        })
      : Promise.resolve([]),
    // 4. Shipments (only when tab=shipping)
    activeTab === 'shipping'
      ? prisma.shipment.findMany({
          where: { shipped_at: { gte: windowStart, lte: windowEnd } },
          orderBy: { shipped_at: 'desc' },
          take: MAX_HISTORY_TAKE,
          include: {
            outbound: {
              include: {
                contact: true,
                allocations: { include: { item: true } },
              },
            },
            consolidatedOrders: {
              select: {
                id: true,
                do_number: true,
                allocations: { include: { item: true } },
              },
            },
          },
        })
      : Promise.resolve([]),
    // Filter lookup: locations (only needed by stock)
    activeTab === 'stock'
      ? prisma.storageLocation.findMany({
          orderBy: [{ zone_code: 'asc' }, { bin_code: 'asc' }],
          select: { id: true, zone_code: true, zone_name: true, bin_code: true, is_salable: true },
        })
      : Promise.resolve([]),
    // Filter lookup: masterItems (only needed by movements)
    activeTab === 'movements'
      ? prisma.masterItem.findMany({
          where: { is_active: true },
          orderBy: { item_code: 'asc' },
        })
      : Promise.resolve([]),
    // Filter lookup: roles (only needed by movements)
    activeTab === 'movements' ? getAllRoles() : Promise.resolve([]),
    // 5. Rejected / Short-Fulfilled Requests (only when tab=rejected-requests)
    activeTab === 'rejected-requests'
      ? prisma.itemRequest.findMany({
          where: {
            status: { in: ['PROCESSED', 'REJECTED'] },
            request_date: { gte: windowStart, lte: windowEnd },
          },
          orderBy: { request_date: 'desc' },
          take: MAX_HISTORY_TAKE,
          include: {
            contact: true,
            items: { include: { item: true } },
          },
        })
      : Promise.resolve([]),
    // 6. Delivery Discrepancies (only when tab=discrepancy)
    activeTab === 'discrepancy'
      ? prisma.deliveryDiscrepancy.findMany({
          where: {
            OR: [
              { status: { in: ['OPEN', 'PENDING_APJ'] } },
              { createdAt: { gte: windowStart, lte: windowEnd } },
            ],
          },
          orderBy: { createdAt: 'desc' },
          take: MAX_HISTORY_TAKE,
          include: {
            item: { select: { item_code: true, item_name: true, uom: true } },
            shipment: {
              select: {
                shipment_number: true,
                courier_name: true,
                tracking_number: true,
                outbound: {
                  select: {
                    do_number: true,
                    destination: true,
                    contact: { select: { name: true } },
                  },
                },
              },
            },
          },
        })
      : Promise.resolve([]),
  ])

  const referencedDoNumbers = Array.from(
    new Set(
      processedRequests
        .flatMap((r) => (r.do_number || '').split(','))
        .map((s) => s.trim())
        .filter(Boolean)
    )
  )

  const outbounds =
    activeTab === 'rejected-requests' && referencedDoNumbers.length > 0
      ? await prisma.outboundOrder.findMany({
          where: { do_number: { in: referencedDoNumbers } },
          select: {
            do_number: true,
            allocations: { select: { item_id: true, qty_allocated: true } },
          },
        })
      : []

  const safePOs = pos.map(({ contact, ...po }) => ({
    ...po,
    status: getEffectivePOStatus(po),
    vendor_name: contact?.name || po.vendor_name,
  }))

  const safeShipments = shipments.map((s) => {
    const { contact, ...outboundRest } = s.outbound
    // Merge allocations from primary outbound + all consolidated multi-DO orders (dedup by allocation id)
    const allocById = new Map<number, (typeof outboundRest.allocations)[number]>()
    for (const a of outboundRest.allocations) {
      allocById.set(a.id, a)
    }
    for (const co of s.consolidatedOrders || []) {
      for (const a of co.allocations || []) {
        allocById.set(a.id, a)
      }
    }
    return {
      ...s,
      total_weight_kg: Number(s.total_weight_kg),
      consolidatedOrders: (s.consolidatedOrders || []).map((co) => ({
        id: co.id,
        do_number: co.do_number,
      })),
      outbound: {
        ...outboundRest,
        allocations: Array.from(allocById.values()),
        customer_name: contact?.name || outboundRest.customer_name,
        destination: contact?.address || outboundRest.destination,
      },
    }
  })

  const closingMap = new Map<number, number>()
  for (const row of closingMovementSums) {
    closingMap.set(row.item_id, row._sum.qty_change ?? 0)
  }

  const latestMovements =
    activeTab === 'movements' ? computeWindowedMovementsBalanceDesc(movements, closingMap) : []

  const doAllocMap = new Map<string, Map<number, number>>()
  for (const o of outbounds) {
    const m = new Map<number, number>()
    for (const a of o.allocations) {
      m.set(a.item_id, (m.get(a.item_id) || 0) + a.qty_allocated)
    }
    doAllocMap.set(o.do_number, m)
  }

  const rejectedRequestRows = processedRequests.flatMap((req): {
    id: string
    request_number: string
    request_date: Date
    requester_name: string
    do_number: string | null
    item_code: string
    item_name: string
    uom: string
    qty_requested: number
    qty_allocated: number
    qty_rejected: number
    rejection_category: 'SHORTFALL' | 'REJECTED_ADMIN'
    rejection_reason: string
  }[] => {
    const customerName = req.contact?.name || req.requester_name
    if (req.status === 'REJECTED') {
      const cleanedReason =
        (req.notes || '').replace(/^\[Ditolak[^\]]*\]:?\s*/i, '').trim() ||
        'Ditolak (Izin / Administrasi)'
      return req.items.map((line) => ({
        id: `${req.id}-${line.id}`,
        request_number: req.request_number,
        request_date: req.request_date,
        requester_name: customerName,
        do_number: null,
        item_code: line.item.item_code,
        item_name: line.item.item_name,
        uom: line.item.uom,
        qty_requested: line.qty_requested,
        qty_allocated: 0,
        qty_rejected: line.qty_requested,
        rejection_category: 'REJECTED_ADMIN' as const,
        rejection_reason: cleanedReason,
      }))
    }

    const reqDoNumbers = (req.do_number || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const allocMap = new Map<number, number>()
    for (const dn of reqDoNumbers) {
      const m = doAllocMap.get(dn)
      if (!m) continue
      for (const [itemId, qty] of m.entries()) {
        allocMap.set(itemId, (allocMap.get(itemId) || 0) + qty)
      }
    }
    return req.items
      .map((line) => {
        const allocated = allocMap.get(line.item_id) || 0
        const rejected = Math.max(0, line.qty_requested - allocated)
        return {
          id: `${req.id}-${line.id}`,
          request_number: req.request_number,
          request_date: req.request_date,
          requester_name: customerName,
          do_number: req.do_number,
          item_code: line.item.item_code,
          item_name: line.item.item_name,
          uom: line.item.uom,
          qty_requested: line.qty_requested,
          qty_allocated: allocated,
          qty_rejected: rejected,
          rejection_category: 'SHORTFALL' as const,
          rejection_reason: allocated === 0 ? 'Stok Kosong' : 'Stok Kurang (Alokasi Parsial)',
        }
      })
      .filter((r) => r.qty_rejected > 0)
  })

  const discrepancyReportRows = deliveryDiscrepancies.map((d) => ({
    id: d.id,
    discrepancy_number: d.discrepancy_number,
    created_at: d.createdAt.toISOString(),
    shipment_number: d.shipment.shipment_number,
    do_number: d.shipment.outbound?.do_number || '-',
    customer_name: d.shipment.outbound?.contact?.name || d.shipment.outbound?.destination || '-',
    courier_name: d.shipment.courier_name,
    item_code: d.item.item_code,
    item_name: d.item.item_name,
    uom: d.item.uom,
    batch_number: d.batch_number,
    discrepancy_type: d.discrepancy_type,
    qty_shipped: d.qty_shipped,
    qty_received: d.qty_received,
    qty_discrepancy: d.qty_discrepancy,
    status: d.status,
    resolution_type: d.resolution_type,
    linked_doc_number: d.linked_doc_number,
    kg_approved_by: d.kg_approved_by,
    apj_approved_by: d.apj_approved_by,
    notes: d.notes,
  }))

  return (
    <ReportsClient
      batches={batches}
      movements={latestMovements}
      pos={safePOs}
      shipments={safeShipments}
      rejectedRequests={rejectedRequestRows}
      discrepancies={discrepancyReportRows}
      locations={locations}
      masterItems={masterItems}
      roles={roles}
      serverFrom={serverFrom}
      serverTo={serverTo}
      initialTab={activeTab}
      initialMovItemId={selectedItemId ? String(selectedItemId) : 'ALL'}
      initialMovSearch={serverSearch}
    />
  )
}
