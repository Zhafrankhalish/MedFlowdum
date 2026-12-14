import { prisma } from '@/lib/prisma'
import { getWarehouseConfig } from '@/lib/actions'
import { requirePageModule } from '@/lib/auth'
import { hasModuleAction } from '@/lib/auth-types'
import { addMonths, isCCPItem } from '@/lib/cdob-types'
import {
  CONTACT_LICENSE_METADATA_SELECT,
  resolveHistoryWindowParams,
} from '@/lib/query-limits'
import ModuleAccessDenied from '@/components/module-access-denied'
import ItemRequestsClient from './item-requests-client'

export const dynamic = 'force-dynamic'

const REQUEST_INCLUDE = {
  contact: true,
  items: {
    include: {
      item: true,
    },
  },
} as const

export default async function ItemRequestsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const access = await requirePageModule('ITEM_REQUESTS')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="ITEM_REQUESTS" user={access.user} />
  }

  const { cutoffDate, takeLimit } = resolveHistoryWindowParams(await searchParams)

  const [
    openRequests,
    processedRequests,
    masterItems,
    allCustomers,
    salableBatches,
    dedicatedLocations,
    dedicatedBatches,
    warehouseConfig,
  ] = await Promise.all([
    prisma.itemRequest.findMany({
      where: { status: 'OPEN' },
      orderBy: { createdAt: 'desc' },
      include: REQUEST_INCLUDE,
    }),
    prisma.itemRequest.findMany({
      where: {
        status: { not: 'OPEN' },
        ...(cutoffDate ? { createdAt: { gte: cutoffDate } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: takeLimit,
      include: REQUEST_INCLUDE,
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
    prisma.inventoryBatch.findMany({
      where: {
        qty_available: { gt: 0 },
        location: { is_salable: true },
      },
      include: { location: true },
      orderBy: [{ expired_date: 'asc' }, { location: { bin_code: 'asc' } }],
    }),
    prisma.storageLocation.findMany({
      where: { is_dedicated_outbound: true, is_active: true },
      orderBy: [{ zone_code: 'asc' }, { bin_code: 'asc' }],
      select: { zone_code: true, zone_name: true, bin_code: true, description: true },
    }),
    prisma.inventoryBatch.findMany({
      where: {
        qty_available: { gt: 0 },
        location: { is_dedicated_outbound: true },
      },
      include: { location: true },
      orderBy: [{ expired_date: 'asc' }, { location: { bin_code: 'asc' } }],
    }),
    getWarehouseConfig(),
  ])

  const requests = [...openRequests, ...processedRequests].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
  )

  const referencedDoNumbers = Array.from(
    new Set(
      requests
        .flatMap((r) => (r.do_number || '').split(','))
        .map((s) => s.trim())
        .filter(Boolean)
    )
  )

  const outbounds =
    referencedDoNumbers.length > 0
      ? await prisma.outboundOrder.findMany({
          where: { do_number: { in: referencedDoNumbers } },
          include: {
            allocations: {
              include: { item: true },
            },
          },
        })
      : []

  const todayStart = new Date()
  todayStart.setHours(0, 0, 0, 0)
  const minOutboundEd = addMonths(todayStart, warehouseConfig.min_ed_months_outbound)
  const validSalableBatches = salableBatches.filter((b) => new Date(b.expired_date) > minOutboundEd)
  const atpByItemId: Record<number, number> = {}
  for (const b of validSalableBatches) {
    atpByItemId[b.item_id] = (atpByItemId[b.item_id] || 0) + b.qty_available
  }

  const dedicatedZones = dedicatedLocations.map((loc) => ({
    zone_code: loc.bin_code.trim().toUpperCase(),
    parent_zone_code: loc.zone_code.trim().toUpperCase(),
    zone_name: loc.description?.trim() || loc.zone_name,
    bins: [loc.bin_code.trim().toUpperCase()],
  }))

  const validDedicatedBatches = dedicatedBatches.filter((b) => new Date(b.expired_date) > minOutboundEd)
  const atpByZone: Record<string, Record<number, number>> = {}
  for (const loc of dedicatedLocations) {
    const bCode = loc.bin_code.trim().toUpperCase()
    const zCode = loc.zone_code.trim().toUpperCase()
    if (!atpByZone[bCode]) atpByZone[bCode] = {}
    if (!atpByZone[zCode]) atpByZone[zCode] = {}
  }
  for (const b of validDedicatedBatches) {
    const bCode = b.location.bin_code.trim().toUpperCase()
    const zCode = b.location.zone_code.trim().toUpperCase()
    if (!atpByZone[bCode]) atpByZone[bCode] = {}
    if (!atpByZone[zCode]) atpByZone[zCode] = {}
    atpByZone[bCode][b.item_id] = (atpByZone[bCode][b.item_id] || 0) + b.qty_available
    atpByZone[zCode][b.item_id] = (atpByZone[zCode][b.item_id] || 0) + b.qty_available
  }

  const doMap = new Map(outbounds.map((o) => [o.do_number, o]))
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

  // Enrich each request with live contact info and printLines (having exact BATCH, ED, LOCATOR)
  const enrichedRequests = requests.map(({ contact, ...req }) => {
    const reqDoNumbers = (req.do_number || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const matchedDOs = reqDoNumbers
      .map((dn) => doMap.get(dn))
      .filter((o): o is NonNullable<typeof o> => Boolean(o))
    const allMatchedAllocations = matchedDOs.flatMap((o) => o.allocations)
    const matchedCustomer =
      contact ??
      customerMap.get(req.requester_name.trim().toLowerCase()) ??
      addressMap.get((req.destination || '').trim().toLowerCase())
    const phone = matchedCustomer?.phone || ''

    const mapAllocToPrintLine = (alloc: (typeof allMatchedAllocations)[number]) => ({
      item_code: alloc.item.item_code,
      item_name: alloc.item.item_name,
      item_category: alloc.item.category,
      is_ccp: isCCPItem(alloc.bin_code, alloc.item.default_zone_code),
      qty: alloc.qty_allocated,
      uom: alloc.item.uom,
      batch_number: alloc.batch_number,
      expired_date: alloc.expired_date.toISOString(),
      locator: alloc.bin_code,
      unit_price: alloc.item.sale_price ?? 0,
    })

    const printDocs = matchedDOs.map((o) => ({
      do_number: o.do_number,
      lines: o.allocations.map(mapAllocToPrintLine),
    }))

    const printLines =
      matchedDOs.length > 0
        ? allMatchedAllocations.map(mapAllocToPrintLine)
        : req.items.map((line) => {
            const targetCode = req.source_zone_code?.trim().toUpperCase()
            const fefoBatch = targetCode
              ? validDedicatedBatches.find(
                  (b) =>
                    b.item_id === line.item_id &&
                    (b.location.bin_code.trim().toUpperCase() === targetCode ||
                      b.location.zone_code.trim().toUpperCase() === targetCode)
                )
              : validSalableBatches.find((b) => b.item_id === line.item_id)
            return {
              item_code: line.item.item_code,
              item_name: line.item.item_name,
              item_category: line.item.category,
              is_ccp: isCCPItem(fefoBatch?.location.bin_code, line.item.default_zone_code),
              qty: line.qty_requested,
              uom: line.item.uom,
              batch_number: fefoBatch?.batch_number || '-',
              expired_date: fefoBatch ? fefoBatch.expired_date.toISOString() : null,
              locator: fefoBatch?.location.bin_code || '-',
              unit_price: line.item.sale_price ?? 0,
            }
          })

    const allocatedByItem = new Map<number, number>()
    for (const alloc of allMatchedAllocations) {
      allocatedByItem.set(alloc.item_id, (allocatedByItem.get(alloc.item_id) || 0) + alloc.qty_allocated)
    }

    const rejectedLines =
      req.status === 'PROCESSED'
        ? req.items
            .map((line) => {
              const alloc = allocatedByItem.get(line.item_id) || 0
              const rej = Math.max(0, line.qty_requested - alloc)
              return {
                item_code: line.item.item_code,
                item_name: line.item.item_name,
                item_category: line.item.category,
                is_ccp: isCCPItem(null, line.item.default_zone_code),
                uom: line.item.uom,
                qty_requested: line.qty_requested,
                qty_allocated: alloc,
                qty_rejected: rej,
              }
            })
            .filter((x) => x.qty_rejected > 0)
        : []

    return {
      ...req,
      requester_name: matchedCustomer?.name || req.requester_name,
      destination: matchedCustomer?.address || req.destination,
      customer_phone: phone,
      print_lines: printLines,
      print_docs: printDocs,
      rejected_lines: rejectedLines,
    }
  })

  return (
    <ItemRequestsClient
      initialRequests={enrichedRequests}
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
            renewal_status: l.renewal_status || 'NONE',
            renewal_ref_no: l.renewal_ref_no || null,
            grace_until: l.grace_until ? l.grace_until.toISOString() : null,
            attachment_name: l.attachment_name,
            attachment_data: null,
            notes: l.notes,
          })),
        }))}
      warehouseConfig={warehouseConfig}
      atpByItemId={atpByItemId}
      dedicatedZones={dedicatedZones}
      atpByZone={atpByZone}
      canCreate={hasModuleAction(access.user, 'ITEM_REQUESTS', 'CREATE')}
      canEdit={hasModuleAction(access.user, 'ITEM_REQUESTS', 'EDIT')}
      canProcess={hasModuleAction(access.user, 'ITEM_REQUESTS', 'PROCESS')}
      canOverrideLicense={access.user.role === 'ADMIN' || access.user.role === 'APJ'}
    />
  )
}
