import { prisma } from '@/lib/prisma'
import { getAllRoles, requirePageModule } from '@/lib/auth'
import {
  hasModuleAction,
  isCustomModuleSet,
  normalizeUserRole,
  resolveUserModuleActions,
  resolveUserModules,
} from '@/lib/auth-types'
import ModuleAccessDenied from '@/components/module-access-denied'
import UsersClient from './users-client'

export const dynamic = 'force-dynamic'

export default async function UsersPage() {
  const access = await requirePageModule('USERS')
  if (!access.allowed || !hasModuleAction(access.user, 'USERS', 'MANAGE')) {
    return <ModuleAccessDenied moduleKey="USERS" user={access.user} />
  }

  const [users, roles] = await Promise.all([
    prisma.user.findMany({
      orderBy: [{ is_active: 'desc' }, { role: 'asc' }, { username: 'asc' }],
      select: {
        id: true,
        username: true,
        full_name: true,
        role: true,
        allowed_modules: true,
        module_actions: true,
        is_active: true,
        last_login_at: true,
        createdAt: true,
      },
    }),
    getAllRoles(),
  ])

  const roleMap = new Map(roles.map((r) => [r.code, r]))

  return (
    <UsersClient
      initialUsers={users.map((u) => {
        const roleCode = normalizeUserRole(u.role)
        const roleDef = roleMap.get(roleCode)
        const defaultMods = roleDef?.default_modules
        const resolved = resolveUserModules(roleCode, u.allowed_modules, defaultMods)
        const resolvedActions = resolveUserModuleActions(
          roleCode,
          u.module_actions,
          roleDef?.module_actions,
          roleDef?.permissions || [],
          resolved
        )
        return {
          id: u.id,
          username: u.username,
          full_name: u.full_name,
          role: roleCode,
          allowed_modules: resolved,
          is_custom_modules: isCustomModuleSet(roleCode, resolved, defaultMods),
          module_actions: resolvedActions,
          is_custom_actions: Boolean(u.module_actions),
          is_active: u.is_active,
          last_login_at: u.last_login_at ? u.last_login_at.toISOString() : null,
          createdAt: u.createdAt.toISOString(),
        }
      })}
      initialRoles={roles}
      currentUserId={access.user.id}
    />
  )
}
