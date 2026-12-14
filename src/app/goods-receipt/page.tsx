import { prisma } from '@/lib/prisma'
import { getWarehouseConfig } from '@/lib/actions'
import { requirePageModule } from '@/lib/auth'
import { getUserRoleLabel, hasModuleAction } from '@/lib/auth-types'
import { resolveHistoryWindowParams } from '@/lib/query-limits'
import ModuleAccessDenied from '@/components/module-access-denied'
import GRNClient from './grn-client'

export const dynamic = 'force-dynamic'

export default async function GoodsReceiptPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const access = await requirePageModule('GOODS_RECEIPT')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="GOODS_RECEIPT" user={access.user} />
  }

  const { cutoffDate, takeLimit } = resolveHistoryWindowParams(await searchParams)

  const [grns, openPOs, locations, masterItems, allSuppliers, warehouseConfig, users, roleDefs] =
    await Promise.all([
      prisma.goodsReceipt.findMany({
        where: cutoffDate ? { createdAt: { gte: cutoffDate } } : undefined,
        orderBy: { createdAt: 'desc' },
        take: takeLimit,
        include: {
          po: {
            include: {
              contact: true,
            },
          },
          items: {
            include: {
              item: true,
              location: true,
            },
          },
        },
      }),
      prisma.purchaseOrder.findMany({
        where: {
          status: { in: ['OPEN', 'PARTIAL'] },
          approval_status: 'APPROVED',
        },
        include: {
          contact: true,
          items: {
            include: {
              item: true,
            },
          },
        },
        orderBy: { order_date: 'desc' },
      }),
      prisma.storageLocation.findMany({
        where: { is_active: true },
        orderBy: { bin_code: 'asc' },
      }),
      prisma.masterItem.findMany({
        orderBy: { item_name: 'asc' },
      }),
      prisma.contact.findMany({
        where: { type: 'SUPPLIER' },
        select: { id: true, name: true },
      }),
      getWarehouseConfig(),
      prisma.user.findMany({
        select: { full_name: true, role: true },
      }),
      prisma.roleDefinition.findMany({
        select: { code: true, name: true },
      }),
    ])

  const roleDefMap = new Map(roleDefs.map((r) => [r.code, r.name]))
  const userRoleByName: Record<string, string> = {}
  for (const u of users) {
    const key = u.full_name.trim().toLowerCase()
    if (key) {
      userRoleByName[key] = roleDefMap.get(u.role) || getUserRoleLabel(u.role)
    }
  }

  const supplierMap = new Map(allSuppliers.map((s) => [s.name.trim().toLowerCase(), s]))

  const safeGRNs = grns.map((g) => {
    const { contact, ...restPo } = g.po
    const matchedSupplier = contact ?? supplierMap.get(restPo.vendor_name.trim().toLowerCase())
    return {
      ...g,
      po: {
        ...restPo,
        vendor_name: matchedSupplier?.name || restPo.vendor_name,
      },
    }
  })

  const safeOpenPOs = openPOs.map(({ contact, ...po }) => {
    const matchedSupplier = contact ?? supplierMap.get(po.vendor_name.trim().toLowerCase())
    return {
      ...po,
      vendor_name: matchedSupplier?.name || po.vendor_name,
    }
  })

  return (
    <GRNClient
      initialGRNs={safeGRNs}
      openPOs={safeOpenPOs}
      locations={locations}
      masterItems={masterItems}
      warehouseConfig={warehouseConfig}
      currentUserName={access.user.full_name}
      currentUserRoleLabel={access.user.role_label}
      userRoleByName={userRoleByName}
      canCreate={hasModuleAction(access.user, 'GOODS_RECEIPT', 'CREATE')}
    />
  )
}
