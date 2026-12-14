import { prisma } from '@/lib/prisma'
import {
  getOpnameScheduleStatus,
  getStockOpnameList,
  getWarehouseConfig,
} from '@/lib/actions'
import { requirePageModule } from '@/lib/auth'
import { hasModuleAction } from '@/lib/auth-types'
import ModuleAccessDenied from '@/components/module-access-denied'
import StockOpnameClient from './stock-opname-client'

export const dynamic = 'force-dynamic'

export default async function StockOpnamePage() {
  const { allowed, user } = await requirePageModule('STOCK_OPNAME')
  if (!allowed) {
    return <ModuleAccessDenied moduleKey="STOCK_OPNAME" user={user} />
  }

  const scheduleStatus = await getOpnameScheduleStatus()
  const [sessions, config, items, locations] = await Promise.all([
    getStockOpnameList(),
    getWarehouseConfig(),
    prisma.masterItem.findMany({
      where: { is_active: true },
      select: { id: true, item_code: true, item_name: true, uom: true },
      orderBy: { item_name: 'asc' },
    }),
    prisma.storageLocation.findMany({
      select: { zone_code: true, zone_name: true },
      distinct: ['zone_code'],
      orderBy: { zone_code: 'asc' },
    }),
  ])

  const serializedSessions = sessions.map((s) => ({
    id: s.id,
    opname_number: s.opname_number,
    count_mode: s.count_mode as 'PERIODIC' | 'CYCLE_COUNT',
    schedule_slot: s.schedule_slot as '09:00' | '18:00' | null,
    scheduled_date: s.scheduled_date.toISOString(),
    scope_type: s.scope_type as 'ALL' | 'ZONE' | 'ITEMS',
    scope_zone_code: s.scope_zone_code,
    is_blind_count: s.is_blind_count,
    status: s.status as 'COUNTING' | 'COUNTED' | 'POSTED' | 'CANCELLED',
    notes: s.notes,
    counted_by: s.counted_by,
    counted_at: s.counted_at ? s.counted_at.toISOString() : null,
    posted_by: s.posted_by,
    posted_at: s.posted_at ? s.posted_at.toISOString() : null,
    created_by: s.created_by,
    createdAt: s.createdAt.toISOString(),
    total_lines: s._count.items,
    distinct_items: new Set(s.items.map((i) => i.item_id)).size,
    counted_lines: s.items.filter((i) => i.qty_counted !== null).length,
    variance_lines: s.items.filter((i) => i.variance !== 0).length,
  }))

  return (
    <StockOpnameClient
      initialSessions={serializedSessions}
      initialSchedule={scheduleStatus}
      warehouseConfig={config}
      items={items}
      zones={locations}
      canOperate={hasModuleAction(user, 'STOCK_OPNAME', 'CREATE')}
      canApprove={hasModuleAction(user, 'STOCK_OPNAME', 'APPROVE')}
      canEditConfig={hasModuleAction(user, 'STOCK_OPNAME', 'CONFIG')}
    />
  )
}
