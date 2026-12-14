import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getAllRoles, requirePageModule } from '@/lib/auth'
import { parseIsoDateParam } from '@/lib/query-limits'
import ModuleAccessDenied from '@/components/module-access-denied'
import AuditLogsClient from './audit-logs-client'

export const dynamic = 'force-dynamic'

const ALLOWED_PAGE_SIZES = new Set([10, 25, 50])

function getSingleParam(val: string | string[] | undefined): string {
  return (Array.isArray(val) ? val[0] : val || '').trim()
}

export default async function AuditLogsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const access = await requirePageModule('AUDIT_LOGS')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="AUDIT_LOGS" user={access.user} />
  }

  const params = await searchParams
  const rawPage = Number(getSingleParam(params?.page) || '1')
  const rawSize = Number(getSingleParam(params?.pageSize) || '25')
  const pageSize = (ALLOWED_PAGE_SIZES.has(rawSize) ? rawSize : 25) as 10 | 25 | 50
  const search = getSingleParam(params?.q)
  const roleFilter = getSingleParam(params?.role) || 'ALL'
  const entityFilter = getSingleParam(params?.entity) || 'ALL'
  const dateFrom = parseIsoDateParam(params?.from) || ''
  const dateTo = parseIsoDateParam(params?.to) || ''

  const where: Prisma.AuditLogWhereInput = {}
  if (roleFilter !== 'ALL') {
    where.user_role = roleFilter
  }
  if (entityFilter !== 'ALL') {
    where.entity_type = entityFilter
  }
  if (dateFrom || dateTo) {
    where.createdAt = {
      ...(dateFrom ? { gte: new Date(`${dateFrom}T00:00:00`) } : {}),
      ...(dateTo ? { lte: new Date(`${dateTo}T23:59:59.999`) } : {}),
    }
  }
  if (search) {
    where.OR = [
      { username: { contains: search } },
      { user_name: { contains: search } },
      { action: { contains: search } },
      { summary: { contains: search } },
      { entity_type: { contains: search } },
    ]
  }

  const [totalCount, entityGroups, roles] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.groupBy({ by: ['entity_type'] }),
    getAllRoles(),
  ])

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  const currentPage = Number.isFinite(rawPage) && rawPage >= 1 ? Math.min(Math.floor(rawPage), totalPages) : 1

  const logs = await prisma.auditLog.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: (currentPage - 1) * pageSize,
    take: pageSize,
  })

  const entityTypes = entityGroups.map((g) => g.entity_type).sort()

  return (
    <AuditLogsClient
      initialLogs={logs.map((l) => ({
        ...l,
        createdAt: l.createdAt.toISOString(),
      }))}
      totalCount={totalCount}
      currentPage={currentPage}
      pageSize={pageSize}
      entityTypes={entityTypes}
      initialFilters={{
        q: search,
        role: roleFilter,
        entity: entityFilter,
        from: dateFrom,
        to: dateTo,
      }}
      roles={roles}
    />
  )
}
