import { prisma } from '@/lib/prisma'
import { requirePageModule } from '@/lib/auth'
import { hasModuleAction } from '@/lib/auth-types'
import ModuleAccessDenied from '@/components/module-access-denied'
import MasterClient from './master-client'

export const dynamic = 'force-dynamic'

export default async function MasterPage() {
  const access = await requirePageModule('MASTER')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="MASTER" user={access.user} />
  }

  const currentUser = access.user
  const [locations, items] = await Promise.all([
    prisma.storageLocation.findMany({
      orderBy: { bin_code: 'asc' },
      include: {
        _count: {
          select: { inventoryBatches: true },
        },
      },
    }),
    prisma.masterItem.findMany({
      orderBy: { item_code: 'asc' },
      include: {
        _count: {
          select: { inventoryBatches: true },
        },
        inventoryBatches: {
          select: { qty_physical: true },
        },
      },
    }),
  ])

  const enrichedItems = items.map((item) => ({
    id: item.id,
    item_code: item.item_code,
    item_name: item.item_name,
    category: item.category,
    drug_class: item.drug_class,
    uom: item.uom,
    default_zone_code: item.default_zone_code,
    min_stock: item.min_stock,
    return_window_days: item.return_window_days,
    sale_price: item.sale_price,
    is_active: item.is_active,
    total_qty: item.inventoryBatches.reduce((s, b) => s + b.qty_physical, 0),
    _count: item._count,
  }))

  return (
    <MasterClient
      initialLocations={locations}
      initialItems={enrichedItems}
      canEditMaster={hasModuleAction(currentUser, 'MASTER', 'CREATE') || hasModuleAction(currentUser, 'MASTER', 'EDIT')}
      canToggleStatus={hasModuleAction(currentUser, 'MASTER', 'TOGGLE')}
    />
  )
}
