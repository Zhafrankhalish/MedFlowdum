import { prisma } from '@/lib/prisma'
import { getWarehouseConfig } from '@/lib/actions'
import { requirePageModule } from '@/lib/auth'
import { hasModuleAction } from '@/lib/auth-types'
import ModuleAccessDenied from '@/components/module-access-denied'
import AdjustmentStockClient from './adjustment-stock-client'

export const dynamic = 'force-dynamic'

export default async function AdjustmentStockPage() {
  const access = await requirePageModule('EXPIRY')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="EXPIRY" user={access.user} />
  }

  const [batches, locations, config] = await Promise.all([
    prisma.inventoryBatch.findMany({
      where: { qty_physical: { gt: 0 } },
      include: {
        item: {
          select: {
            id: true,
            item_code: true,
            item_name: true,
            uom: true,
            return_window_days: true,
          },
        },
        location: {
          select: {
            id: true,
            bin_code: true,
            zone_code: true,
            zone_name: true,
            is_salable: true,
            is_dedicated_outbound: true,
          },
        },
      },
      orderBy: { expired_date: 'asc' },
    }),
    prisma.storageLocation.findMany({
      orderBy: { bin_code: 'asc' },
    }),
    getWarehouseConfig(),
  ])

  const serializedBatches = batches.map((b) => ({
    id: b.id,
    item_id: b.item_id,
    location_id: b.location_id,
    batch_number: b.batch_number,
    expired_date: b.expired_date.toISOString(),
    qty_physical: b.qty_physical,
    qty_reserved: b.qty_reserved,
    qty_available: b.qty_available,
    item: b.item,
    location: b.location,
  }))

  return (
    <AdjustmentStockClient
      initialBatches={serializedBatches}
      locations={locations}
      minOutboundMonths={config.min_ed_months_outbound}
      defaultReturnWindowDays={config.default_return_window_days}
      canApprove={hasModuleAction(access.user, 'EXPIRY', 'APPROVE')}
    />
  )
}
