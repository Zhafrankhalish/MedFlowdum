import { prisma } from '@/lib/prisma'
import { requirePageModule } from '@/lib/auth'
import { hasModuleAction } from '@/lib/auth-types'
import { getWarehouseConfig } from '@/lib/actions'
import ModuleAccessDenied from '@/components/module-access-denied'
import ClinicReturnClient from './clinic-return-client'

export const dynamic = 'force-dynamic'

export default async function ClinicReturnPage() {
  const access = await requirePageModule('RETURNS_CLINIC')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="RETURNS_CLINIC" user={access.user} />
  }

  const [returns, masterItems, locations, allCustomers, warehouseConfig] = await Promise.all([
    prisma.returnOrder.findMany({
      where: { return_type: 'CLINIC' },
      orderBy: { createdAt: 'desc' },
      include: {
        contact: true,
        item: true,
        location: true,
      },
    }),
    prisma.masterItem.findMany({
      orderBy: { item_name: 'asc' },
    }),
    prisma.storageLocation.findMany({
      orderBy: { bin_code: 'asc' },
    }),
    prisma.contact.findMany({
      where: { type: 'CUSTOMER' },
      orderBy: { name: 'asc' },
    }),
    getWarehouseConfig(),
  ])

  const customerMap = new Map(allCustomers.map((c) => [c.name.trim().toLowerCase(), c]))
  const safeReturns = returns.map(({ contact, ...r }) => {
    const matched = contact ?? customerMap.get(r.partner_name.trim().toLowerCase())
    return {
      ...r,
      partner_name: matched?.name || r.partner_name,
      partner_address: matched?.address || null,
    }
  })

  return (
    <ClinicReturnClient
      initialReturns={safeReturns}
      masterItems={masterItems.filter((i) => i.is_active)}
      locations={locations}
      customers={allCustomers.filter((c) => c.is_active)}
      warehouseConfig={warehouseConfig}
      currentUserName={access.user.full_name}
      canCreate={hasModuleAction(access.user, 'RETURNS_CLINIC', 'CREATE')}
    />
  )
}
