import { prisma } from '@/lib/prisma'
import { requirePageModule } from '@/lib/auth'
import ModuleAccessDenied from '@/components/module-access-denied'
import StockClient from './stock-client'

export const dynamic = 'force-dynamic'

export default async function StockPage() {
  const access = await requirePageModule('STOCK')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="STOCK" user={access.user} />
  }

  const locations = await prisma.storageLocation.findMany({
    orderBy: { bin_code: 'asc' },
    include: {
      inventoryBatches: {
        where: { qty_physical: { gt: 0 } },
        include: { item: true },
        orderBy: { expired_date: 'asc' },
      },
    },
  })

  const rows = locations.flatMap((loc) => {
    const byItem = new Map<
      number,
      {
        bin_code: string
        zone_code: string
        zone_name: string
        is_salable: boolean
        is_dedicated_outbound: boolean
        item_code: string
        item_name: string
        uom: string
        min_stock: number
        batch_count: number
        qty_physical: number
        qty_reserved: number
        qty_available: number
        nearest_ed: string
        batches: {
          id: number
          batch_number: string
          expired_date: string
          qty_physical: number
          qty_reserved: number
          qty_available: number
        }[]
      }
    >()
    for (const b of loc.inventoryBatches) {
      const normalizedBatchNo = b.batch_number.trim().toUpperCase()
      const batchEntry = {
        id: b.id,
        batch_number: normalizedBatchNo,
        expired_date: b.expired_date.toISOString(),
        qty_physical: b.qty_physical,
        qty_reserved: b.qty_reserved,
        qty_available: b.qty_available,
      }
      const cur = byItem.get(b.item_id)
      if (cur) {
        cur.qty_physical += b.qty_physical
        cur.qty_reserved += b.qty_reserved
        cur.qty_available += b.qty_available
        const existingBatch = cur.batches.find(
          (x) => x.batch_number.toUpperCase() === normalizedBatchNo
        )
        if (existingBatch) {
          existingBatch.qty_physical += b.qty_physical
          existingBatch.qty_reserved += b.qty_reserved
          existingBatch.qty_available += b.qty_available
        } else {
          cur.batches.push(batchEntry)
          cur.batch_count = cur.batches.length
        }
      } else {
        byItem.set(b.item_id, {
          bin_code: loc.bin_code,
          zone_code: loc.zone_code,
          zone_name: loc.zone_name,
          is_salable: loc.is_salable,
          is_dedicated_outbound: loc.is_dedicated_outbound,
          item_code: b.item.item_code,
          item_name: b.item.item_name,
          uom: b.item.uom,
          min_stock: b.item.min_stock,
          batch_count: 1,
          qty_physical: b.qty_physical,
          qty_reserved: b.qty_reserved,
          qty_available: b.qty_available,
          nearest_ed: b.expired_date.toISOString(), // batches sorted by ED asc
          batches: [batchEntry],
        })
      }
    }
    return Array.from(byItem.values())
  })

  const bins = locations.map((l) => ({
    bin_code: l.bin_code,
    zone_code: l.zone_code,
    zone_name: l.zone_name,
    is_salable: l.is_salable,
    is_dedicated_outbound: l.is_dedicated_outbound,
  }))

  return <StockClient bins={bins} rows={rows} />
}
