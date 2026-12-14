'use server'

import { cookies } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { prisma } from './prisma'
import {
  SESSION_COOKIE_NAME,
  computePasswordHashTag,
  signSessionToken,
} from './session-token'
import {
  getActionActor,
  getRoleDefinitionByCode,
  hashPassword,
  requirePermission,
  verifyPassword,
} from './auth'
import {
  deriveLegacyPermissionsFromModuleActions,
  deriveModuleActionsFromLegacy,
  normalizeRoleCode,
  parseAllowedModulesRaw,
  parsePermissionsRaw,
  resolveUserModules,
  sanitizeModuleActionsForRole,
  sanitizeModulesForRole,
  sanitizePermissionsForRole,
  type ModuleActionMap,
} from './auth-types'
import { recordAuditLog } from './audit'

function safeRevalidate(path: string, type?: 'page' | 'layout') {
  try {
    if (type) {
      revalidatePath(path, type)
    } else {
      revalidatePath(path)
    }
  } catch {
    // Safe outside Next.js request context
  }
}

export async function changeOwnPassword(data: {
  current_password: string
  new_password: string
  confirm_password: string
}) {
  try {
    const actor = await getActionActor()
    if (!actor) {
      return { success: false, error: 'Sesi login tidak valid. Silakan login ulang.' }
    }

    const currentPassword = data.current_password || ''
    const newPassword = data.new_password || ''
    const confirmPassword = data.confirm_password || ''

    if (!currentPassword) {
      return { success: false, error: 'Password saat ini wajib diisi' }
    }
    if (newPassword.length < 6) {
      return { success: false, error: 'Password baru minimal 6 karakter' }
    }
    if (newPassword !== confirmPassword) {
      return { success: false, error: 'Konfirmasi password baru tidak cocok' }
    }
    if (newPassword === currentPassword) {
      return { success: false, error: 'Password baru tidak boleh sama dengan password lama' }
    }
    const lowerNew = newPassword.trim().toLowerCase()
    const weakBlocklist = new Set([
      '123456',
      '1234567',
      '12345678',
      'password',
      'qwerty',
      '000000',
      '111111',
    ])
    if (weakBlocklist.has(lowerNew) || lowerNew === actor.username.trim().toLowerCase()) {
      return {
        success: false,
        error: 'Password baru terlalu lemah atau sama dengan username. Gunakan kombinasi yang lebih aman.',
      }
    }

    const userRow = await prisma.user.findUnique({ where: { id: actor.id } })
    if (!userRow || !userRow.is_active) {
      return { success: false, error: 'Akun pengguna tidak ditemukan atau nonaktif' }
    }
    if (!verifyPassword(currentPassword, userRow.password_hash)) {
      return { success: false, error: 'Password saat ini salah' }
    }

    const nextPasswordHash = hashPassword(newPassword)
    await prisma.user.update({
      where: { id: actor.id },
      data: { password_hash: nextPasswordHash },
    })

    // Refresh current session cookie with new password hash tag so active browser stays logged in
    // while all other existing sessions on other devices are immediately revoked.
    try {
      const cookieStore = await cookies()
      const nextPvh = await computePasswordHashTag(nextPasswordHash)
      const nextToken = await signSessionToken(actor.id, nextPvh)
      cookieStore.set({
        name: SESSION_COOKIE_NAME,
        value: nextToken,
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production',
      })
    } catch {
      // Safe outside Next.js request context
    }

    await recordAuditLog({
      actor,
      action: 'CHANGE_PASSWORD',
      entity_type: 'User',
      entity_id: actor.id,
      summary: `Pengguna ${actor.username} mengganti password akun sendiri`,
      after_data: { username: actor.username, updated: true },
    })

    safeRevalidate('/', 'layout')
    safeRevalidate('/audit-logs')
    return { success: true }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function createUserAccount(data: {
  username: string
  full_name: string
  role: string
  password: string
  allowed_modules?: string[] | null
  module_actions?: ModuleActionMap | null
}) {
  try {
    const guard = await requirePermission('MANAGE_USERS', 'USERS')
    if (!guard.ok) return { success: false, error: guard.error }

    const username = (data.username || '').trim().toLowerCase()
    const full_name = (data.full_name || '').trim()
    const roleRaw = normalizeRoleCode(data.role)
    const password = data.password || ''

    if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
      return {
        success: false,
        error: 'Username harus 3–32 karakter (huruf kecil, angka, titik, garis bawah, atau strip)',
      }
    }
    if (!full_name) {
      return { success: false, error: 'Nama lengkap wajib diisi' }
    }
    const roleDef = await getRoleDefinitionByCode(roleRaw)
    if (!roleDef) {
      return { success: false, error: 'Peran pengguna tidak ditemukan' }
    }
    if (password.length < 6) {
      return { success: false, error: 'Password awal minimal 6 karakter' }
    }

    const nextRole = roleDef.code
    let allowedModulesDb: string | null = null
    if (Array.isArray(data.allowed_modules)) {
      const rawUpper = data.allowed_modules.map((m) => String(m || '').trim().toUpperCase())
      if (nextRole !== 'ADMIN' && rawUpper.includes('USERS')) {
        return {
          success: false,
          error: 'Modul Manajemen Pengguna hanya dapat diberikan untuk peran Admin',
        }
      }
      const sanitized = sanitizeModulesForRole(nextRole, rawUpper)
      if (sanitized.length === 0) {
        return {
          success: false,
          error: 'Minimal 1 modul harus dipilih agar pengguna dapat mengakses sistem',
        }
      }
      if (nextRole === 'ADMIN' && !sanitized.includes('USERS')) {
        return {
          success: false,
          error: 'Peran Admin wajib memiliki akses ke modul Manajemen Pengguna',
        }
      }
      allowedModulesDb = JSON.stringify(sanitized)
    }

    const existing = await prisma.user.findUnique({ where: { username } })
    if (existing) {
      return { success: false, error: `Username "${username}" sudah digunakan` }
    }

    const resolvedModulesForActions = allowedModulesDb
      ? (JSON.parse(allowedModulesDb) as ReturnType<typeof resolveUserModules>)
      : roleDef.default_modules
    let moduleActionsDb: string | null = null
    if (data.module_actions && typeof data.module_actions === 'object') {
      const sanitizedActions = sanitizeModuleActionsForRole(
        nextRole,
        data.module_actions,
        resolvedModulesForActions
      )
      moduleActionsDb = JSON.stringify(sanitizedActions)
    }

    const created = await prisma.user.create({
      data: {
        username,
        full_name,
        role: nextRole,
        allowed_modules: allowedModulesDb,
        module_actions: moduleActionsDb,
        password_hash: hashPassword(password),
        is_active: true,
      },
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
    })

    const resolvedModules = resolveUserModules(
      created.role,
      created.allowed_modules,
      roleDef.default_modules
    )

    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_USER',
      entity_type: 'User',
      entity_id: created.id,
      summary: `Membuat akun pengguna ${created.username} (${created.role}, ${resolvedModules.length} modul)`,
      after_data: {
        username: created.username,
        full_name: created.full_name,
        role: created.role,
        is_active: created.is_active,
        allowed_modules: resolvedModules,
      },
    })

    safeRevalidate('/users')
    safeRevalidate('/audit-logs')
    safeRevalidate('/', 'layout')
    return { success: true, data: created }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function updateUserAccount(
  id: number,
  data: {
    full_name: string
    role: string
    allowed_modules?: string[] | null
    module_actions?: ModuleActionMap | null
  }
) {
  try {
    const guard = await requirePermission('MANAGE_USERS', 'USERS')
    if (!guard.ok) return { success: false, error: guard.error }

    const full_name = (data.full_name || '').trim()
    const roleRaw = normalizeRoleCode(data.role)
    if (!full_name) return { success: false, error: 'Nama lengkap wajib diisi' }
    const roleDef = await getRoleDefinitionByCode(roleRaw)
    if (!roleDef) {
      return { success: false, error: 'Peran pengguna tidak ditemukan' }
    }
    const nextRole = roleDef.code

    const before = await prisma.user.findUnique({ where: { id } })
    if (!before) return { success: false, error: 'Pengguna tidak ditemukan' }
    const beforeRoleDef = await getRoleDefinitionByCode(before.role)

    if (before.role === 'ADMIN' && nextRole !== 'ADMIN' && before.is_active) {
      const otherAdmins = await prisma.user.count({
        where: { role: 'ADMIN', is_active: true, id: { not: id } },
      })
      if (otherAdmins === 0) {
        return {
          success: false,
          error: 'Tidak dapat menurunkan peran Admin aktif terakhir di sistem',
        }
      }
    }

    let nextAllowedModulesDb: string | null = before.allowed_modules
    if (data.allowed_modules === null) {
      nextAllowedModulesDb = null
    } else if (Array.isArray(data.allowed_modules)) {
      const rawUpper = data.allowed_modules.map((m) => String(m || '').trim().toUpperCase())
      if (nextRole !== 'ADMIN' && rawUpper.includes('USERS')) {
        return {
          success: false,
          error: 'Modul Manajemen Pengguna hanya dapat diberikan untuk peran Admin',
        }
      }
      const sanitized = sanitizeModulesForRole(nextRole, rawUpper)
      if (sanitized.length === 0) {
        return {
          success: false,
          error: 'Minimal 1 modul harus dipilih agar pengguna dapat mengakses sistem',
        }
      }
      if (id === guard.actor.id && !sanitized.includes('USERS')) {
        return {
          success: false,
          error: 'Tidak dapat mencabut akses Manajemen Pengguna dari akun Anda sendiri',
        }
      }
      if (nextRole === 'ADMIN' && !sanitized.includes('USERS')) {
        const otherActiveAdmins = await prisma.user.findMany({
          where: { role: 'ADMIN', is_active: true, id: { not: id } },
          select: { id: true, allowed_modules: true },
        })
        const hasOtherAdminWithUsers = otherActiveAdmins.some((u) =>
          resolveUserModules('ADMIN', u.allowed_modules, roleDef.default_modules).includes('USERS')
        )
        if (!hasOtherAdminWithUsers) {
          return {
            success: false,
            error: 'Minimal harus tersisa 1 Admin aktif dengan akses Manajemen Pengguna',
          }
        }
      }
      nextAllowedModulesDb = JSON.stringify(sanitized)
    } else if (before.allowed_modules !== null) {
      const resanitized = sanitizeModulesForRole(
        nextRole,
        resolveUserModules(before.role, before.allowed_modules, beforeRoleDef?.default_modules)
      )
      nextAllowedModulesDb = resanitized.length > 0 ? JSON.stringify(resanitized) : null
    } else {
      nextAllowedModulesDb = null
    }

    const afterModulesResolved = resolveUserModules(
      nextRole,
      nextAllowedModulesDb,
      roleDef.default_modules
    )
    let nextModuleActionsDb: string | null = before.module_actions
    if (data.module_actions === null) {
      nextModuleActionsDb = null
    } else if (data.module_actions && typeof data.module_actions === 'object') {
      const sanitizedActions = sanitizeModuleActionsForRole(
        nextRole,
        data.module_actions,
        afterModulesResolved
      )
      nextModuleActionsDb = JSON.stringify(sanitizedActions)
    } else if (before.module_actions !== null) {
      try {
        const parsedBefore = JSON.parse(before.module_actions) as unknown
        const resanitizedActions = sanitizeModuleActionsForRole(
          nextRole,
          parsedBefore,
          afterModulesResolved
        )
        nextModuleActionsDb = JSON.stringify(resanitizedActions)
      } catch {
        nextModuleActionsDb = null
      }
    }

    const updated = await prisma.user.update({
      where: { id },
      data: {
        full_name,
        role: nextRole,
        allowed_modules: nextAllowedModulesDb,
        module_actions: nextModuleActionsDb,
      },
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
    })

    const beforeModules = resolveUserModules(
      before.role,
      before.allowed_modules,
      beforeRoleDef?.default_modules
    )
    const afterModules = resolveUserModules(
      updated.role,
      updated.allowed_modules,
      roleDef.default_modules
    )

    await recordAuditLog({
      actor: guard.actor,
      action: 'UPDATE_USER',
      entity_type: 'User',
      entity_id: id,
      summary: `Memperbarui profil/peran/modul pengguna ${updated.username} (${updated.role}, ${afterModules.length} modul)`,
      before_data: {
        username: before.username,
        full_name: before.full_name,
        role: before.role,
        allowed_modules: beforeModules,
      },
      after_data: {
        username: updated.username,
        full_name: updated.full_name,
        role: updated.role,
        allowed_modules: afterModules,
      },
    })

    safeRevalidate('/users')
    safeRevalidate('/audit-logs')
    safeRevalidate('/', 'layout')
    return { success: true, data: updated }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function toggleUserActive(id: number, is_active: boolean) {
  try {
    const guard = await requirePermission('MANAGE_USERS', 'USERS')
    if (!guard.ok) return { success: false, error: guard.error }

    if (!is_active && id === guard.actor.id) {
      return { success: false, error: 'Tidak dapat menonaktifkan akun Anda sendiri' }
    }

    const before = await prisma.user.findUnique({ where: { id } })
    if (!before) return { success: false, error: 'Pengguna tidak ditemukan' }

    if (!is_active && before.role === 'ADMIN' && before.is_active) {
      const otherAdmins = await prisma.user.count({
        where: { role: 'ADMIN', is_active: true, id: { not: id } },
      })
      if (otherAdmins === 0) {
        return { success: false, error: 'Minimal harus tersisa 1 Admin aktif di sistem' }
      }
    }

    const updated = await prisma.user.update({
      where: { id },
      data: { is_active },
      select: {
        id: true,
        username: true,
        full_name: true,
        role: true,
        is_active: true,
      },
    })

    await recordAuditLog({
      actor: guard.actor,
      action: is_active ? 'ACTIVATE_USER' : 'DEACTIVATE_USER',
      entity_type: 'User',
      entity_id: id,
      summary: `${is_active ? 'Mengaktifkan' : 'Menonaktifkan'} akun ${updated.username}`,
      before_data: { is_active: before.is_active },
      after_data: { is_active: updated.is_active },
    })

    safeRevalidate('/users')
    safeRevalidate('/audit-logs')
    safeRevalidate('/', 'layout')
    return { success: true, data: updated }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function resetUserPassword(id: number, new_password: string) {
  try {
    const guard = await requirePermission('MANAGE_USERS', 'USERS')
    if (!guard.ok) return { success: false, error: guard.error }

    const pw = new_password || ''
    if (pw.length < 6) {
      return { success: false, error: 'Password baru minimal 6 karakter' }
    }

    const userRow = await prisma.user.findUnique({ where: { id } })
    if (!userRow) return { success: false, error: 'Pengguna tidak ditemukan' }

    await prisma.user.update({
      where: { id },
      data: { password_hash: hashPassword(pw) },
    })

    await recordAuditLog({
      actor: guard.actor,
      action: 'RESET_USER_PASSWORD',
      entity_type: 'User',
      entity_id: id,
      summary: `Admin ${guard.actor.username} mereset password akun ${userRow.username}`,
      after_data: { username: userRow.username, password_reset: true },
    })

    safeRevalidate('/users')
    safeRevalidate('/audit-logs')
    return { success: true }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function createRoleDefinition(data: {
  name: string
  code?: string
  description?: string
  permissions: string[]
  default_modules: string[]
  module_actions?: ModuleActionMap
}) {
  try {
    const guard = await requirePermission('MANAGE_USERS', 'USERS')
    if (!guard.ok) return { success: false, error: guard.error }

    const name = (data.name || '').trim()
    if (name.length < 2 || name.length > 50) {
      return { success: false, error: 'Nama peran harus 2–50 karakter' }
    }

    const code = normalizeRoleCode(data.code?.trim() || name)
    if (!/^[A-Z][A-Z0-9_]{1,31}$/.test(code)) {
      return {
        success: false,
        error: 'Kode peran harus 2–32 karakter (huruf kapital, angka, atau underscore, diawali huruf)',
      }
    }

    const existing = await getRoleDefinitionByCode(code)
    if (existing) {
      return { success: false, error: `Kode peran "${code}" sudah digunakan` }
    }

    const rawPerms = (data.permissions || []).map((p) => String(p || '').trim().toUpperCase())
    if (rawPerms.includes('MANAGE_USERS')) {
      return { success: false, error: 'Izin Manajemen Pengguna hanya untuk peran Admin' }
    }
    const rawMods = (data.default_modules || []).map((m) => String(m || '').trim().toUpperCase())
    if (rawMods.includes('USERS')) {
      return {
        success: false,
        error: 'Modul Manajemen Pengguna hanya dapat diberikan untuk peran Admin',
      }
    }

    const default_modules = sanitizeModulesForRole(code, rawMods)
    if (default_modules.length === 0) {
      return { success: false, error: 'Minimal 1 modul default harus dipilih untuk peran ini' }
    }

    const basePermissions = sanitizePermissionsForRole(code, rawPerms)
    const module_actions = data.module_actions
      ? sanitizeModuleActionsForRole(code, data.module_actions, default_modules)
      : deriveModuleActionsFromLegacy(code, basePermissions, default_modules)
    const permissions = data.module_actions
      ? deriveLegacyPermissionsFromModuleActions(code, module_actions, basePermissions)
      : basePermissions

    const description = (data.description || '').trim()
    const created = await prisma.roleDefinition.create({
      data: {
        code,
        name,
        description,
        permissions: JSON.stringify(permissions),
        default_modules: JSON.stringify(default_modules),
        module_actions: JSON.stringify(module_actions),
        is_system: false,
      },
    })

    await recordAuditLog({
      actor: guard.actor,
      action: 'CREATE_ROLE',
      entity_type: 'RoleDefinition',
      entity_id: created.id,
      summary: `Membuat peran kustom "${created.name}" (${created.code}) dengan ${default_modules.length} modul default & ${permissions.length} izin`,
      after_data: {
        code: created.code,
        name: created.name,
        description: created.description,
        permissions,
        default_modules,
        is_system: created.is_system,
      },
    })

    safeRevalidate('/users')
    safeRevalidate('/audit-logs')
    safeRevalidate('/', 'layout')
    return {
      success: true,
      data: {
        id: created.id,
        code: created.code,
        name: created.name,
        description: created.description,
        permissions,
        default_modules,
        module_actions,
        is_system: created.is_system,
      },
    }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function updateRoleDefinition(
  id: number,
  data: {
    name: string
    description?: string
    permissions: string[]
    default_modules: string[]
    module_actions?: ModuleActionMap
  }
) {
  try {
    const guard = await requirePermission('MANAGE_USERS', 'USERS')
    if (!guard.ok) return { success: false, error: guard.error }

    const before = await prisma.roleDefinition.findUnique({ where: { id } })
    if (!before) return { success: false, error: 'Peran tidak ditemukan' }

    const name = (data.name || '').trim()
    if (name.length < 2 || name.length > 50) {
      return { success: false, error: 'Nama peran harus 2–50 karakter' }
    }

    const description = (data.description || '').trim()
    const rawPerms = (data.permissions || []).map((p) => String(p || '').trim().toUpperCase())
    const rawMods = (data.default_modules || []).map((m) => String(m || '').trim().toUpperCase())

    if (before.code === 'ADMIN') {
      if (!rawPerms.includes('MANAGE_USERS')) {
        return { success: false, error: 'Peran Admin wajib memiliki izin Manajemen Pengguna' }
      }
      if (!rawMods.includes('USERS')) {
        return {
          success: false,
          error: 'Peran Admin wajib memiliki akses modul Manajemen Pengguna',
        }
      }
    } else {
      if (rawPerms.includes('MANAGE_USERS')) {
        return { success: false, error: 'Izin Manajemen Pengguna hanya untuk peran Admin' }
      }
      if (rawMods.includes('USERS')) {
        return {
          success: false,
          error: 'Modul Manajemen Pengguna hanya dapat diberikan untuk peran Admin',
        }
      }
    }

    const default_modules = sanitizeModulesForRole(before.code, rawMods)
    if (default_modules.length === 0) {
      return { success: false, error: 'Minimal 1 modul default harus dipilih untuk peran ini' }
    }

    const basePermissions = sanitizePermissionsForRole(before.code, rawPerms)
    const module_actions = data.module_actions
      ? sanitizeModuleActionsForRole(before.code, data.module_actions, default_modules)
      : deriveModuleActionsFromLegacy(before.code, basePermissions, default_modules)
    const permissions = data.module_actions
      ? deriveLegacyPermissionsFromModuleActions(before.code, module_actions, basePermissions)
      : basePermissions

    const updated = await prisma.roleDefinition.update({
      where: { id },
      data: {
        name,
        description,
        permissions: JSON.stringify(permissions),
        default_modules: JSON.stringify(default_modules),
        module_actions: JSON.stringify(module_actions),
      },
    })

    const beforePerms = parsePermissionsRaw(before.permissions)
    const beforeMods = parseAllowedModulesRaw(before.default_modules) || []

    await recordAuditLog({
      actor: guard.actor,
      action: 'UPDATE_ROLE',
      entity_type: 'RoleDefinition',
      entity_id: id,
      summary: `Memperbarui peran "${updated.name}" (${updated.code}): ${default_modules.length} modul default & ${permissions.length} izin`,
      before_data: {
        code: before.code,
        name: before.name,
        description: before.description,
        permissions: beforePerms,
        default_modules: beforeMods,
      },
      after_data: {
        code: updated.code,
        name: updated.name,
        description: updated.description,
        permissions,
        default_modules,
      },
    })

    safeRevalidate('/users')
    safeRevalidate('/audit-logs')
    safeRevalidate('/', 'layout')
    return {
      success: true,
      data: {
        id: updated.id,
        code: updated.code,
        name: updated.name,
        description: updated.description,
        permissions,
        default_modules,
        module_actions,
        is_system: updated.is_system,
      },
    }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}

export async function deleteRoleDefinition(id: number) {
  try {
    const guard = await requirePermission('MANAGE_USERS', 'USERS')
    if (!guard.ok) return { success: false, error: guard.error }

    const before = await prisma.roleDefinition.findUnique({ where: { id } })
    if (!before) return { success: false, error: 'Peran tidak ditemukan' }

    if (before.is_system || before.code === 'ADMIN') {
      return { success: false, error: 'Peran bawaan sistem tidak dapat dihapus' }
    }

    const assignedCount = await prisma.user.count({ where: { role: before.code } })
    if (assignedCount > 0) {
      return {
        success: false,
        error: `Tidak dapat menghapus peran "${before.name}" karena masih digunakan oleh ${assignedCount} akun pengguna`,
      }
    }

    await prisma.roleDefinition.delete({ where: { id } })

    await recordAuditLog({
      actor: guard.actor,
      action: 'DELETE_ROLE',
      entity_type: 'RoleDefinition',
      entity_id: id,
      summary: `Menghapus peran kustom "${before.name}" (${before.code})`,
      before_data: {
        code: before.code,
        name: before.name,
        description: before.description,
        permissions: parsePermissionsRaw(before.permissions),
        default_modules: parseAllowedModulesRaw(before.default_modules) || [],
      },
    })

    safeRevalidate('/users')
    safeRevalidate('/audit-logs')
    safeRevalidate('/', 'layout')
    return { success: true }
  } catch (error: unknown) {
    return { success: false, error: (error as Error).message }
  }
}
