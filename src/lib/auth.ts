import crypto from 'node:crypto'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { prisma } from './prisma'
import {
  SESSION_COOKIE_NAME,
  computePasswordHashTag,
  verifySessionToken,
} from './session-token'
import {
  ALL_MODULE_KEYS,
  BUILTIN_ROLE_DEFINITIONS,
  MODULE_ACTION_DEFS,
  MODULE_ACTION_LABELS,
  ROLE_DEFAULT_MODULES,
  ROLE_PERMISSIONS,
  deriveModuleActionsFromLegacy,
  getModuleDef,
  getModuleLabel,
  getUserRoleLabel,
  hasModuleAccess,
  hasModuleAction,
  hasUserPermission,
  isBuiltinUserRole,
  normalizeRoleCode,
  normalizeUserRole,
  parseAllowedModulesRaw,
  parseModuleActionsRaw,
  parsePermissionsRaw,
  resolveUserModuleActions,
  resolveUserModules,
  sanitizeModuleActionsForRole,
  sanitizePermissionsForRole,
  type ModuleActionKey,
  type ModuleActionMap,
  type ModuleKey,
  type PermissionKey,
  type RoleDefinitionDTO,
  type SessionUserDTO,
  type UserRole,
} from './auth-types'

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex')
  return `${salt}:${derived}`
}

export function verifyPassword(plain: string, stored: string): boolean {
  const parts = (stored || '').split(':')
  if (parts.length !== 2) return false
  const [salt, hex] = parts
  if (!salt || !hex) return false
  try {
    const derived = crypto.scryptSync(plain, salt, 64)
    const expected = Buffer.from(hex, 'hex')
    if (derived.length !== expected.length) return false
    return crypto.timingSafeEqual(derived, expected)
  } catch {
    return false
  }
}

export const DEFAULT_SEED_USERS: {
  username: string
  full_name: string
  role: UserRole
  password: string
}[] = [
  { username: 'admin', full_name: 'Administrator Sistem', role: 'ADMIN', password: 'admin123' },
  { username: 'apj', full_name: 'apt. Budi Santoso, S.Farm', role: 'APJ', password: 'apj123' },
  { username: 'kepala', full_name: 'Bagus Pratama', role: 'KEPALA_GUDANG', password: 'kepala123' },
  { username: 'staff', full_name: 'Andi Wijaya', role: 'STAFF_GUDANG', password: 'staff123' },
]

export async function ensureDefaultRoles(): Promise<void> {
  const builtinCodes = BUILTIN_ROLE_DEFINITIONS.map((r) => r.code)
  const existing = await prisma.roleDefinition.findMany({
    where: { code: { in: builtinCodes } },
    select: { code: true },
  })
  if (existing.length >= BUILTIN_ROLE_DEFINITIONS.length) return

  const existingSet = new Set(existing.map((e) => e.code))
  for (const r of BUILTIN_ROLE_DEFINITIONS) {
    if (existingSet.has(r.code)) continue
    try {
      await prisma.roleDefinition.upsert({
        where: { code: r.code },
        update: {},
        create: {
          code: r.code,
          name: r.name,
          description: r.description,
          permissions: JSON.stringify(r.permissions),
          default_modules: JSON.stringify(r.default_modules),
          module_actions: r.module_actions ? JSON.stringify(r.module_actions) : null,
          is_system: true,
        },
      })
    } catch {
      // Safe on concurrent startup requests
    }
  }
}

const globalForAuth = globalThis as unknown as { __wmsDefaultUsersEnsured?: boolean }

export async function ensureDefaultUsers(): Promise<void> {
  if (globalForAuth.__wmsDefaultUsersEnsured) return
  await ensureDefaultRoles()
  const count = await prisma.user.count()
  if (count > 0) {
    globalForAuth.__wmsDefaultUsersEnsured = true
    return
  }

  for (const u of DEFAULT_SEED_USERS) {
    try {
      await prisma.user.upsert({
        where: { username: u.username },
        update: {},
        create: {
          username: u.username,
          full_name: u.full_name,
          role: u.role,
          password_hash: hashPassword(u.password),
          is_active: true,
        },
      })
    } catch {
      // Safe on concurrent startup requests
    }
  }
  globalForAuth.__wmsDefaultUsersEnsured = true
}

function mapRoleRowToDTO(
  row: {
    id: number
    code: string
    name: string
    description: string
    permissions: string
    default_modules: string
    module_actions?: string | null
    is_system: boolean
  },
  userCount?: number
): RoleDefinitionDTO {
  const code = normalizeUserRole(row.code)
  const rawPerms = parsePermissionsRaw(row.permissions)
  const sanitizedPerms = sanitizePermissionsForRole(code, rawPerms)
  const rawModules = parseAllowedModulesRaw(row.default_modules)
  const fallbackModules = isBuiltinUserRole(code)
    ? ROLE_DEFAULT_MODULES[code]
    : (['DASHBOARD'] as ModuleKey[])
  const resolvedDefaultModules =
    code === 'ADMIN'
      ? [...ALL_MODULE_KEYS]
      : resolveUserModules(code, rawModules || fallbackModules)
  const parsedActions = parseModuleActionsRaw(row.module_actions)
  let resolvedRoleActions = parsedActions
    ? sanitizeModuleActionsForRole(code, parsedActions, resolvedDefaultModules)
    : deriveModuleActionsFromLegacy(code, sanitizedPerms, resolvedDefaultModules)
  if (code === 'ADMIN') {
    const fullAdminActions: ModuleActionMap = {}
    for (const mKey of ALL_MODULE_KEYS) {
      fullAdminActions[mKey] = (MODULE_ACTION_DEFS[mKey] || [{ key: 'VIEW' as ModuleActionKey }]).map(
        (d) => d.key
      )
    }
    resolvedRoleActions = fullAdminActions
  }
  return {
    id: row.id,
    code,
    name: row.name,
    description: row.description,
    permissions: sanitizedPerms,
    default_modules: resolvedDefaultModules,
    module_actions: resolvedRoleActions,
    is_system: row.is_system,
    ...(userCount !== undefined ? { user_count: userCount } : {}),
  }
}

export async function getAllRoles(): Promise<RoleDefinitionDTO[]> {
  await ensureDefaultRoles()
  const [rows, counts] = await Promise.all([
    prisma.roleDefinition.findMany({
      orderBy: [{ is_system: 'desc' }, { id: 'asc' }],
    }),
    prisma.user.groupBy({
      by: ['role'],
      _count: { _all: true },
    }),
  ])

  const countMap = new Map<string, number>()
  for (const c of counts) {
    const code = normalizeRoleCode(c.role)
    if (code) countMap.set(code, (countMap.get(code) || 0) + c._count._all)
  }

  return rows.map((r) => mapRoleRowToDTO(r, countMap.get(normalizeRoleCode(r.code)) || 0))
}

export async function getRoleDefinitionByCode(code: string): Promise<RoleDefinitionDTO | null> {
  const norm = normalizeRoleCode(code)
  if (!norm) return null
  await ensureDefaultRoles()
  const row = await prisma.roleDefinition.findUnique({ where: { code: norm } })
  if (!row) return null
  return mapRoleRowToDTO(row)
}

const defaultPwHashCache = new Map<string, boolean>()

export function isUsingDefaultSeedPassword(passwordHash?: string | null): boolean {
  if (!passwordHash) return false
  const cached = defaultPwHashCache.get(passwordHash)
  if (cached !== undefined) return cached

  const matched = DEFAULT_SEED_USERS.some((seed) => verifyPassword(seed.password, passwordHash))
  if (defaultPwHashCache.size > 256) {
    defaultPwHashCache.clear()
  }
  defaultPwHashCache.set(passwordHash, matched)
  return matched
}

export function buildSessionDTO(
  user: {
    id: number
    username: string
    full_name: string
    role: string
    allowed_modules?: string | null
    module_actions?: string | null
    password_hash?: string | null
    is_active: boolean
  },
  roleDef: RoleDefinitionDTO | null
): SessionUserDTO {
  const normRole = normalizeUserRole(user.role)
  const fallbackPerms = isBuiltinUserRole(normRole) ? [...ROLE_PERMISSIONS[normRole]] : []
  const permissions = roleDef ? [...roleDef.permissions] : fallbackPerms
  const allowed_modules = resolveUserModules(normRole, user.allowed_modules, roleDef?.default_modules)
  const module_actions = resolveUserModuleActions(
    normRole,
    user.module_actions,
    roleDef?.module_actions,
    permissions,
    allowed_modules
  )
  return {
    id: user.id,
    username: user.username,
    full_name: user.full_name,
    role: normRole,
    role_label: roleDef?.name || getUserRoleLabel(normRole),
    permissions,
    is_active: user.is_active,
    allowed_modules,
    module_actions,
    using_default_password: isUsingDefaultSeedPassword(user.password_hash),
  }
}

export async function getCurrentUser(): Promise<SessionUserDTO | null> {
  try {
    const cookieStore = await cookies()
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value
    const payload = await verifySessionToken(token)
    if (!payload) return null

    const user = await prisma.user.findUnique({ where: { id: payload.uid } })
    if (!user || !user.is_active) return null
    const expectedPvh = await computePasswordHashTag(user.password_hash)
    if (!payload.pvh || payload.pvh !== expectedPvh) return null
    const roleDef = await getRoleDefinitionByCode(user.role)
    return buildSessionDTO(user, roleDef)
  } catch {
    return null
  }
}

export async function getActionActor(): Promise<SessionUserDTO | null> {
  try {
    const cookieStore = await cookies()
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value
    const payload = await verifySessionToken(token)
    if (!payload) return null
    const user = await prisma.user.findUnique({ where: { id: payload.uid } })
    if (!user || !user.is_active) return null
    const expectedPvh = await computePasswordHashTag(user.password_hash)
    if (!payload.pvh || payload.pvh !== expectedPvh) return null
    const roleDef = await getRoleDefinitionByCode(user.role)
    return buildSessionDTO(user, roleDef)
  } catch {
    // Only triggered outside Next.js request context (CLI scripts/tests)
    const cliUsername = process.env.WMS_CLI_ACTOR?.trim().toLowerCase()
    if (!cliUsername) return null
    await ensureDefaultUsers()
    const user = await prisma.user.findUnique({ where: { username: cliUsername } })
    if (!user || !user.is_active) return null
    const roleDef = await getRoleDefinitionByCode(user.role)
    return buildSessionDTO(user, roleDef)
  }
}

export async function requirePermission(
  perm: PermissionKey,
  moduleKey?: ModuleKey | ModuleKey[]
): Promise<{ ok: true; actor: SessionUserDTO } | { ok: false; error: string }> {
  const actor = await getActionActor()
  if (!actor) {
    return {
      ok: false,
      error: 'Sesi login tidak valid atau sudah berakhir. Silakan login ulang.',
    }
  }
  if (!hasUserPermission(actor, perm)) {
    return {
      ok: false,
      error: `Akses ditolak: peran "${actor.role_label}" (${actor.role}) tidak memiliki izin (${perm}) untuk melakukan aksi ini.`,
    }
  }
  if (moduleKey !== undefined) {
    const required = Array.isArray(moduleKey) ? moduleKey : [moduleKey]
    const hasAny = required.some((k) => hasModuleAccess(actor, k))
    if (!hasAny) {
      return {
        ok: false,
        error: `Akses ditolak: akun Anda tidak memiliki akses ke modul ${required.map(getModuleLabel).join(' / ')}.`,
      }
    }
  }
  return { ok: true, actor }
}

export async function requireModuleAction(
  moduleKey: ModuleKey,
  action: ModuleActionKey
): Promise<{ ok: true; actor: SessionUserDTO } | { ok: false; error: string }> {
  const actor = await getActionActor()
  if (!actor) {
    return {
      ok: false,
      error: 'Sesi login tidak valid atau sudah berakhir. Silakan login ulang.',
    }
  }
  if (!hasModuleAccess(actor, moduleKey)) {
    return {
      ok: false,
      error: `Akses ditolak: akun Anda tidak memiliki akses ke modul ${getModuleLabel(moduleKey)}.`,
    }
  }
  if (!hasModuleAction(actor, moduleKey, action)) {
    return {
      ok: false,
      error: `Akses ditolak: akun Anda tidak memiliki izin "${MODULE_ACTION_LABELS[action] || action}" pada modul ${getModuleLabel(moduleKey)}.`,
    }
  }
  return { ok: true, actor }
}

export async function requireAnyModuleAction(
  checks: { moduleKey: ModuleKey; action: ModuleActionKey }[]
): Promise<{ ok: true; actor: SessionUserDTO } | { ok: false; error: string }> {
  const actor = await getActionActor()
  if (!actor) {
    return {
      ok: false,
      error: 'Sesi login tidak valid atau sudah berakhir. Silakan login ulang.',
    }
  }
  const allowed = checks.some((c) => hasModuleAction(actor, c.moduleKey, c.action))
  if (!allowed) {
    const desc = checks
      .map((c) => `${getModuleLabel(c.moduleKey)} (${MODULE_ACTION_LABELS[c.action] || c.action})`)
      .join(' atau ')
    return {
      ok: false,
      error: `Akses ditolak: akun Anda tidak memiliki izin ${desc}.`,
    }
  }
  return { ok: true, actor }
}

export async function requirePageModule(
  moduleKey: ModuleKey
): Promise<{ allowed: true; user: SessionUserDTO } | { allowed: false; user: SessionUserDTO }> {
  await ensureDefaultUsers()
  const user = await getCurrentUser()
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(getModuleDef(moduleKey).href)}`)
  }
  return { allowed: hasModuleAccess(user, moduleKey), user }
}
