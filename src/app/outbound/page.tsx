import { prisma } from '@/lib/prisma'
import { getWarehouseConfig } from '@/lib/actions'
import { requirePageModule } from '@/lib/auth'
import { hasModuleAction } from '@/lib/auth-types'
import {
  CONTACT_LICENSE_METADATA_SELECT,
  resolveHistoryWindowParams,
} from '@/lib/query-limits'
import ModuleAccessDenied from '@/components/module-access-denied'
import OutboundClient from './outbound-client'

export const dynamic = 'force-dynamic'

const OUTBOUND_INCLUDE = {
  contact: true,
  allocations: {
    include: {
      item: true,
    },
  },
  shipments: {
    select: { id: true, shipment_number: true },
  },
  consolidatedShipment: {
    select: { id: true, shipment_number: true },
  },
} as const

export default async function OutboundPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const access = await requirePageModule('OUTBOUND')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="OUTBOUND" user={access.user} />
  }

  const { cutoffDate, takeLimit } = resolveHistoryWindowParams(await searchParams)

  const [activeOutbounds, historyOutbounds, masterItems, allCustomers, warehouseConfig] =
    await Promise.all([
      prisma.outboundOrder.findMany({
        where: { status: { in: ['ALLOCATED', 'PICKING', 'PACKED'] } },
        orderBy: { createdAt: 'desc' },
        include: OUTBOUND_INCLUDE,
      }),
      prisma.outboundOrder.findMany({
        where: {
          status: { notIn: ['ALLOCATED', 'PICKING', 'PACKED'] },
          ...(cutoffDate ? { createdAt: { gte: cutoffDate } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: takeLimit,
        include: OUTBOUND_INCLUDE,
      }),
      prisma.masterItem.findMany({
        orderBy: { item_name: 'asc' },
      }),
      prisma.contact.findMany({
        where: { type: 'CUSTOMER' },
        include: {
          licenses: {
            select: CONTACT_LICENSE_METADATA_SELECT,
            orderBy: { expiry_date: 'asc' },
          },
        },
        orderBy: { name: 'asc' },
      }),
      getWarehouseConfig(),
    ])

  const outbounds = [...activeOutbounds, ...historyOutbounds].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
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

  const safeOutbounds = outbounds.map(({ contact, consolidatedShipment, ...o }) => {
    const matchedCustomer =
      contact ??
      customerMap.get(o.customer_name.trim().toLowerCase()) ??
      addressMap.get((o.destination || '').trim().toLowerCase())
    const mergedShipmentsMap = new Map<number, { id: number; shipment_number: string }>()
    for (const s of o.shipments) mergedShipmentsMap.set(s.id, { id: s.id, shipment_number: s.shipment_number })
    if (consolidatedShipment) {
      mergedShipmentsMap.set(consolidatedShipment.id, {
        id: consolidatedShipment.id,
        shipment_number: consolidatedShipment.shipment_number,
      })
    }
    return {
      ...o,
      customer_name: matchedCustomer?.name || o.customer_name,
      destination: matchedCustomer?.address || o.destination,
      shipments: Array.from(mergedShipmentsMap.values()),
    }
  })

  return (
    <OutboundClient
      initialOutbounds={safeOutbounds}
      masterItems={masterItems.filter((i) => i.is_active)}
      customers={allCustomers
        .filter((c) => c.is_active)
        .map((c) => ({
          id: c.id,
          contact_code: c.contact_code,
          name: c.name,
          address: c.address,
          licenses: c.licenses.map((l) => ({
            id: l.id,
            contact_id: l.contact_id,
            license_type: l.license_type,
            license_number: l.license_number,
            issued_date: l.issued_date ? l.issued_date.toISOString() : null,
            expiry_date: l.expiry_date.toISOString(),
            attachment_name: l.attachment_name,
            attachment_data: null,
            notes: l.notes,
          })),
        }))}
      warehouseConfig={warehouseConfig}
      canOperate={hasModuleAction(access.user, 'OUTBOUND', 'CREATE')}
      canCancel={hasModuleAction(access.user, 'OUTBOUND', 'CANCEL')}
    />
  )
}
