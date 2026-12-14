import { prisma } from '@/lib/prisma'
import { getWarehouseConfig } from '@/lib/actions'
import { requirePageModule } from '@/lib/auth'
import { hasModuleAction } from '@/lib/auth-types'
import { resolveHistoryWindowParams } from '@/lib/query-limits'
import ModuleAccessDenied from '@/components/module-access-denied'
import ShipmentClient from './shipment-client'

export const dynamic = 'force-dynamic'

const SHIPMENT_INCLUDE = {
  outbound: {
    include: {
      contact: true,
      allocations: {
        include: {
          item: true,
        },
      },
    },
  },
  consolidatedOrders: {
    include: {
      contact: true,
      allocations: {
        include: {
          item: true,
        },
      },
    },
  },
} as const

export default async function ShipmentPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const access = await requirePageModule('SHIPMENT')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="SHIPMENT" user={access.user} />
  }

  const { cutoffDate, takeLimit } = resolveHistoryWindowParams(await searchParams)

  const [activeShipments, deliveredShipments, allocatedOrders, allCustomers, allExpeditions, warehouseConfig] =
    await Promise.all([
      prisma.shipment.findMany({
        where: { status: 'SHIPPED' },
        orderBy: { shipped_at: 'desc' },
        include: SHIPMENT_INCLUDE,
      }),
      prisma.shipment.findMany({
        where: {
          status: { not: 'SHIPPED' },
          ...(cutoffDate ? { shipped_at: { gte: cutoffDate } } : {}),
        },
        orderBy: { shipped_at: 'desc' },
        take: takeLimit,
        include: SHIPMENT_INCLUDE,
      }),
      prisma.outboundOrder.findMany({
        where: {
          status: { in: ['ALLOCATED', 'PICKING', 'PACKED'] },
        },
        include: {
          contact: true,
          allocations: {
            include: {
              item: true,
            },
          },
        },
        orderBy: { order_date: 'desc' },
      }),
      prisma.contact.findMany({
        where: { type: 'CUSTOMER' },
        select: { id: true, name: true, address: true },
        orderBy: { name: 'asc' },
      }),
      prisma.contact.findMany({
        where: { type: 'EXPEDITION' },
        select: { id: true, contact_code: true, name: true, is_active: true },
        orderBy: { name: 'asc' },
      }),
      getWarehouseConfig(),
    ])

  const shipments = [...activeShipments, ...deliveredShipments].sort(
    (a, b) => b.shipped_at.getTime() - a.shipped_at.getTime()
  )

  const customerMap = new Map(allCustomers.map((c) => [c.name.trim().toLowerCase(), c]))
  const addressCounts = new Map<string, number>()
  const addressMap = new Map<string, (typeof allCustomers)[number]>()
  for (const c of allCustomers) {
    const addr = (c.address || '').trim().toLowerCase()
    if (!addr) continue
    addressCounts.set(addr, (addressCounts.get(addr) || 0) + 1)
    addressMap.set(addr, c)
  }
  for (const [addr, count] of addressCounts.entries()) {
    if (count > 1) addressMap.delete(addr)
  }

  const safeShipments = shipments.map((s) => {
    const { contact, ...outboundRest } = s.outbound
    const matchedCustomer =
      contact ??
      customerMap.get(outboundRest.customer_name.trim().toLowerCase()) ??
      addressMap.get((outboundRest.destination || '').trim().toLowerCase())
    const safeConsolidated = (s.consolidatedOrders || []).map(({ contact: cContact, ...coRest }) => {
      const coMatched =
        cContact ??
        customerMap.get(coRest.customer_name.trim().toLowerCase()) ??
        addressMap.get((coRest.destination || '').trim().toLowerCase())
      return {
        ...coRest,
        customer_name: coMatched?.name || coRest.customer_name,
        destination: coMatched?.address || coRest.destination,
      }
    })
    return {
      ...s,
      total_weight_kg: Number(s.total_weight_kg),
      outbound: {
        ...outboundRest,
        customer_name: matchedCustomer?.name || outboundRest.customer_name,
        destination: matchedCustomer?.address || outboundRest.destination,
      },
      consolidatedOrders: safeConsolidated,
    }
  })

  const safeAllocatedOrders = allocatedOrders.map(({ contact, ...o }) => {
    const matchedCustomer =
      contact ??
      customerMap.get(o.customer_name.trim().toLowerCase()) ??
      addressMap.get((o.destination || '').trim().toLowerCase())
    return {
      ...o,
      customer_name: matchedCustomer?.name || o.customer_name,
      destination: matchedCustomer?.address || o.destination,
    }
  })

  return (
    <ShipmentClient
      initialShipments={safeShipments}
      allocatedOrders={safeAllocatedOrders}
      expeditions={allExpeditions
        .filter((e) => e.is_active)
        .map((e) => ({ id: e.id, contact_code: e.contact_code, name: e.name }))}
      warehouseConfig={warehouseConfig}
      canCreate={hasModuleAction(access.user, 'SHIPMENT', 'CREATE')}
    />
  )
}
