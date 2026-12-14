import { prisma } from '@/lib/prisma'
import { getWarehouseConfig } from '@/lib/actions'
import { requirePageModule } from '@/lib/auth'
import { hasModuleAction } from '@/lib/auth-types'
import {
  CONTACT_LICENSE_METADATA_SELECT,
  resolveHistoryWindowParams,
} from '@/lib/query-limits'
import ModuleAccessDenied from '@/components/module-access-denied'
import POClient from './po-client'

export const dynamic = 'force-dynamic'

const PO_INCLUDE = {
  contact: true,
  sps: {
    orderBy: { id: 'asc' as const },
  },
  items: {
    include: {
      item: true,
      sp: true,
    },
  },
  goodsReceipts: true,
} as const

export default async function PurchaseOrdersPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const access = await requirePageModule('PURCHASE_ORDERS')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="PURCHASE_ORDERS" user={access.user} />
  }

  const { cutoffDate, takeLimit } = resolveHistoryWindowParams(await searchParams)

  const [activePOs, historyPOs, items, rawSuppliers, warehouseConfig] = await Promise.all([
    prisma.purchaseOrder.findMany({
      where: {
        OR: [
          { status: { in: ['OPEN', 'PARTIAL'] } },
          { approval_status: 'PENDING_APPROVAL' },
        ],
      },
      orderBy: { createdAt: 'desc' },
      include: PO_INCLUDE,
    }),
    prisma.purchaseOrder.findMany({
      where: {
        status: { notIn: ['OPEN', 'PARTIAL'] },
        approval_status: { not: 'PENDING_APPROVAL' },
        ...(cutoffDate ? { createdAt: { gte: cutoffDate } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: takeLimit,
      include: PO_INCLUDE,
    }),
    prisma.masterItem.findMany({
      orderBy: { item_name: 'asc' },
    }),
    prisma.contact.findMany({
      where: { type: 'SUPPLIER' },
      orderBy: { name: 'asc' },
      include: {
        licenses: {
          select: CONTACT_LICENSE_METADATA_SELECT,
          orderBy: { expiry_date: 'asc' },
        },
      },
    }),
    getWarehouseConfig(),
  ])

  const posMap = new Map<number, (typeof activePOs)[number]>()
  for (const po of activePOs) posMap.set(po.id, po)
  for (const po of historyPOs) if (!posMap.has(po.id)) posMap.set(po.id, po)
  const pos = Array.from(posMap.values()).sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
  )

  const allSuppliers = rawSuppliers.map((s) => ({
    ...s,
    licenses: s.licenses.map((l) => ({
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
  }))

  const supplierMap = new Map(allSuppliers.map((s) => [s.name.trim().toLowerCase(), s]))
  const safePOs = pos.map(({ contact, ...po }) => {
    const matchedSupplier = contact ?? supplierMap.get(po.vendor_name.trim().toLowerCase())
    return {
      ...po,
      vendor_name: matchedSupplier?.name || po.vendor_name,
    }
  })

  return (
    <POClient
      initialPOs={safePOs}
      masterItems={items.filter((i) => i.is_active)}
      suppliers={allSuppliers.filter((s) => s.is_active)}
      warehouseConfig={warehouseConfig}
      canCreate={hasModuleAction(access.user, 'PURCHASE_ORDERS', 'CREATE')}
      canEdit={hasModuleAction(access.user, 'PURCHASE_ORDERS', 'EDIT')}
      canApprove={hasModuleAction(access.user, 'PURCHASE_ORDERS', 'APPROVE')}
      canOverrideLicense={access.user.role === 'ADMIN' || access.user.role === 'APJ'}
    />
  )
}
