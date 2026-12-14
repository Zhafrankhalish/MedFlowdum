import { prisma } from '@/lib/prisma'
import { requirePageModule } from '@/lib/auth'
import { hasModuleAction } from '@/lib/auth-types'
import ModuleAccessDenied from '@/components/module-access-denied'
import PlanningClient from './planning-client'

export const dynamic = 'force-dynamic'

export default async function PlanningPage() {
  const access = await requirePageModule('PLANNING')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="PLANNING" user={access.user} />
  }

  const thirtyDaysAgo = new Date()
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)

  const [items, batches, openPOs, openRequests, outboundMovs, suppliers] = await Promise.all([
    prisma.masterItem.findMany({
      where: { is_active: true },
      orderBy: { item_code: 'asc' },
    }),
    prisma.inventoryBatch.findMany({
      where: { qty_physical: { gt: 0 } },
      include: { location: { select: { is_salable: true } } },
    }),
    prisma.purchaseOrder.findMany({
      where: {
        status: { in: ['OPEN', 'PARTIAL'] },
        approval_status: { not: 'REJECTED' },
      },
      include: { items: true },
      orderBy: { expected_date: 'asc' },
    }),
    prisma.itemRequest.findMany({
      where: { status: 'OPEN' },
      include: { items: true },
    }),
    prisma.stockMovement.findMany({
      where: {
        movement_type: 'OUTBOUND_SHIPPED',
        createdAt: { gte: thirtyDaysAgo },
      },
      select: { item_id: true, qty_change: true },
    }),
    prisma.contact.findMany({
      where: { type: 'SUPPLIER', is_active: true },
      orderBy: { name: 'asc' },
      select: { id: true, contact_code: true, name: true },
    }),
  ])

  const salableMap = new Map<number, number>()
  const quarantineMap = new Map<number, number>()
  for (const b of batches) {
    if (b.location.is_salable) {
      salableMap.set(b.item_id, (salableMap.get(b.item_id) || 0) + b.qty_available)
    } else {
      quarantineMap.set(b.item_id, (quarantineMap.get(b.item_id) || 0) + b.qty_physical)
    }
  }

  const onOrderMap = new Map<number, { qty: number; nearestEta: string | null }>()
  for (const po of openPOs) {
    const etaStr = po.expected_date ? po.expected_date.toISOString() : null
    for (const line of po.items) {
      const rem = Math.max(0, line.qty_ordered - line.qty_received)
      if (rem <= 0) continue
      const prev = onOrderMap.get(line.item_id) || { qty: 0, nearestEta: null }
      const nextEta =
        etaStr && (!prev.nearestEta || etaStr < prev.nearestEta) ? etaStr : prev.nearestEta
      onOrderMap.set(line.item_id, { qty: prev.qty + rem, nearestEta: nextEta })
    }
  }

  const demandMap = new Map<number, number>()
  for (const req of openRequests) {
    for (const line of req.items) {
      demandMap.set(line.item_id, (demandMap.get(line.item_id) || 0) + line.qty_requested)
    }
  }

  const out30Map = new Map<number, number>()
  for (const mv of outboundMovs) {
    out30Map.set(mv.item_id, (out30Map.get(mv.item_id) || 0) + Math.abs(mv.qty_change))
  }

  const rows = items.map((it) => {
    const salable_available = salableMap.get(it.id) || 0
    const quarantine_qty = quarantineMap.get(it.id) || 0
    const onOrder = onOrderMap.get(it.id) || { qty: 0, nearestEta: null }
    const open_demand_qty = demandMap.get(it.id) || 0
    const out30 = out30Map.get(it.id) || 0
    const avg_daily_demand = Number((out30 / 30).toFixed(2))
    const doi_days =
      avg_daily_demand > 0 ? Math.round(salable_available / avg_daily_demand) : null
    const projected_stock = salable_available + onOrder.qty - open_demand_qty

    const leadDemand = Math.ceil(avg_daily_demand * (it.lead_time_days || 7))
    const reorderPoint = Math.max(it.min_stock, leadDemand)
    const targetMax = it.max_stock > 0 ? it.max_stock : Math.max(reorderPoint * 2, it.min_stock)

    let suggested_qty = 0
    if (projected_stock <= reorderPoint) {
      const rawNeed = Math.max(1, targetMax - projected_stock)
      const pack = Math.max(1, it.pack_size || 1)
      const roundedPack = Math.ceil(rawNeed / pack) * pack
      suggested_qty = Math.max(it.moq || 1, roundedPack)
    }

    const status: 'CRITICAL' | 'REORDER' | 'OVERSTOCK' | 'SAFE' =
      projected_stock <= 0 || salable_available <= it.min_stock
        ? 'CRITICAL'
        : suggested_qty > 0
          ? 'REORDER'
          : it.max_stock > 0 && projected_stock > it.max_stock
            ? 'OVERSTOCK'
            : 'SAFE'

    return {
      id: it.id,
      item_code: it.item_code,
      item_name: it.item_name,
      uom: it.uom,
      min_stock: it.min_stock,
      max_stock: it.max_stock,
      lead_time_days: it.lead_time_days,
      moq: it.moq,
      pack_size: it.pack_size,
      salable_available,
      quarantine_qty,
      on_order_qty: onOrder.qty,
      nearest_eta: onOrder.nearestEta,
      open_demand_qty,
      avg_daily_demand,
      doi_days,
      projected_stock,
      reorder_point: reorderPoint,
      suggested_qty,
      status,
    }
  })

  return (
    <PlanningClient
      rows={rows}
      suppliers={suppliers}
      canCreateDraftPO={hasModuleAction(access.user, 'PLANNING', 'CREATE')}
    />
  )
}
