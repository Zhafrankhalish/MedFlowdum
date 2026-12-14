import { prisma } from '@/lib/prisma'
import { getWarehouseConfig } from '@/lib/actions'
import { requirePageModule } from '@/lib/auth'
import { getUserRoleLabel, hasModuleAction } from '@/lib/auth-types'
import { resolveHistoryWindowParams } from '@/lib/query-limits'
import ModuleAccessDenied from '@/components/module-access-denied'
import TransferClient from './transfer-client'

export const dynamic = 'force-dynamic'

const TRANSFER_INCLUDE = {
  item: true,
  fromLocation: true,
  toLocation: true,
} as const

export default async function TransfersPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const access = await requirePageModule('TRANSFERS')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="TRANSFERS" user={access.user} />
  }

  const { cutoffDate, takeLimit } = resolveHistoryWindowParams(await searchParams)

  const [pendingTransfers, historyTransfers, batches, locations, warehouseConfig, users, roleDefs] =
    await Promise.all([
      prisma.stockTransfer.findMany({
        where: { status: 'PENDING_APPROVAL' },
        orderBy: { createdAt: 'desc' },
        include: TRANSFER_INCLUDE,
      }),
      prisma.stockTransfer.findMany({
        where: {
          status: { not: 'PENDING_APPROVAL' },
          ...(cutoffDate ? { createdAt: { gte: cutoffDate } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: takeLimit,
        include: TRANSFER_INCLUDE,
      }),
      prisma.inventoryBatch.findMany({
        where: {
          qty_available: { gt: 0 },
        },
        include: {
          item: true,
          location: true,
        },
        orderBy: [
          { location: { bin_code: 'asc' } },
          { item: { item_name: 'asc' } },
        ],
      }),
      prisma.storageLocation.findMany({
        where: { is_active: true },
        orderBy: { bin_code: 'asc' },
      }),
      getWarehouseConfig(),
      prisma.user.findMany({
        select: { full_name: true, role: true },
      }),
      prisma.roleDefinition.findMany({
        select: { code: true, name: true },
      }),
    ])

  const transfers = [...pendingTransfers, ...historyTransfers].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
  )

  const roleDefMap = new Map(roleDefs.map((r) => [r.code, r.name]))
  const userRoleByName: Record<string, string> = {}
  for (const u of users) {
    const key = u.full_name.trim().toLowerCase()
    if (key) {
      userRoleByName[key] = roleDefMap.get(u.role) || getUserRoleLabel(u.role)
    }
  }

  return (
    <TransferClient
      initialTransfers={transfers}
      availableBatches={batches}
      locations={locations}
      warehouseConfig={warehouseConfig}
      currentUserName={access.user.full_name}
      currentUserRoleLabel={access.user.role_label}
      userRoleByName={userRoleByName}
      canCreateTransfer={hasModuleAction(access.user, 'TRANSFERS', 'CREATE')}
      canApproveTransfer={hasModuleAction(access.user, 'TRANSFERS', 'APPROVE')}
    />
  )
}
