'use client'

import React, { useState } from 'react'
import { useRouter } from 'next/navigation'
import { format } from 'date-fns'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import {
  APP_MODULES,
  DIVISION_ROLE_PRESETS,
  MODULE_ACTION_DEFS,
  MODULE_GROUP_LABELS,
  PERMISSION_OPTIONS,
  countModuleActions,
  deriveLegacyPermissionsFromModuleActions,
  deriveModuleActionsFromLegacy,
  getUserRoleLabel,
  isCustomModuleSet,
  normalizeRoleCode,
  sanitizeModuleActionsForRole,
  sanitizeModulesForRole,
  sanitizePermissionsForRole,
  type ModuleActionKey,
  type ModuleActionMap,
  type ModuleGroup,
  type ModuleKey,
  type PermissionKey,
  type RoleDefinitionDTO,
  type UserRole,
} from '@/lib/auth-types'
import {
  createUserAccount,
  updateUserAccount,
  toggleUserActive,
  resetUserPassword,
  createRoleDefinition,
  updateRoleDefinition,
  deleteRoleDefinition,
} from '@/lib/auth-actions'
import {
  Plus,
  Search,
  Edit3,
  KeyRound,
  UserCheck,
  UserX,
  CheckCircle2,
  AlertCircle,
  Shield,
  ShieldPlus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'

interface UserRow {
  id: number
  username: string
  full_name: string
  role: string
  allowed_modules: ModuleKey[]
  is_custom_modules: boolean
  module_actions: ModuleActionMap
  is_custom_actions: boolean
  is_active: boolean
  last_login_at: string | null
  createdAt: string
}

const MODULE_GROUPS: ModuleGroup[] = ['OPERASIONAL', 'RETUR', 'PENGATURAN']

function ModuleAccessPicker({
  role,
  defaultModules,
  value,
  onChange,
  isSelfAdmin = false,
  showDefaultButton = true,
  description = 'Pilih modul yang boleh dibuka akun ini di sidebar & halaman sistem.',
}: {
  role: UserRole
  defaultModules: ModuleKey[]
  value: ModuleKey[]
  onChange: (next: ModuleKey[]) => void
  isSelfAdmin?: boolean
  showDefaultButton?: boolean
  description?: string
}) {
  const selectedSet = new Set(value)

  const handleToggle = (key: ModuleKey) => {
    if (key === 'USERS' && (role !== 'ADMIN' || isSelfAdmin)) return
    const next = new Set(value)
    if (next.has(key)) {
      next.delete(key)
    } else {
      next.add(key)
    }
    onChange(sanitizeModulesForRole(role, Array.from(next)))
  }

  const handleApplyDefault = () => {
    onChange(sanitizeModulesForRole(role, defaultModules))
  }

  const handleSelectAll = () => {
    const allForRole = APP_MODULES.filter((m) => role === 'ADMIN' || !m.adminOnly).map((m) => m.key)
    onChange(allForRole)
  }

  const handleClearAll = () => {
    onChange(isSelfAdmin ? ['USERS'] : [])
  }

  return (
    <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-slate-800">
            Hak Akses Modul ({value.length} / {APP_MODULES.length} modul dipilih)
          </div>
          <p className="text-[11px] text-slate-500">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {showDefaultButton && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleApplyDefault}
              className="h-7 px-2 text-[11px]"
            >
              Default Peran
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleSelectAll}
            className="h-7 px-2 text-[11px]"
          >
            Pilih Semua
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleClearAll}
            className="h-7 px-2 text-[11px]"
          >
            Hapus Semua
          </Button>
        </div>
      </div>

      {value.length === 0 && (
        <div className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
          Minimal 1 modul harus dipilih agar pengguna dapat mengakses sistem.
        </div>
      )}

      <div className="max-h-64 overflow-y-auto space-y-3 pr-1">
        {MODULE_GROUPS.map((group) => {
          const items = APP_MODULES.filter((m) => m.group === group)
          return (
            <div key={group} className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {MODULE_GROUP_LABELS[group]}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {items.map((mod) => {
                  const nonAdminLocked = Boolean(mod.adminOnly && role !== 'ADMIN')
                  const selfAdminLocked = Boolean(mod.key === 'USERS' && isSelfAdmin)
                  const disabled = nonAdminLocked || selfAdminLocked
                  const checked = nonAdminLocked
                    ? false
                    : selfAdminLocked
                      ? true
                      : selectedSet.has(mod.key)

                  return (
                    <label
                      key={mod.key}
                      className={`flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                        disabled
                          ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                          : checked
                            ? 'bg-blue-50/70 border-blue-200 text-slate-900 cursor-pointer'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        checked={checked}
                        disabled={disabled}
                        onChange={() => handleToggle(mod.key)}
                      />
                      <span className="min-w-0 leading-tight">
                        <span className="block font-medium truncate">
                          {mod.label}
                          {nonAdminLocked && (
                            <span className="ml-1 text-[10px] font-normal text-slate-400">
                              (Khusus Admin)
                            </span>
                          )}
                          {selfAdminLocked && (
                            <span className="ml-1 text-[10px] font-normal text-blue-600">
                              (Wajib aktif)
                            </span>
                          )}
                        </span>
                        <span className="block font-mono text-[10px] text-slate-400 truncate">
                          {mod.href}
                        </span>
                      </span>
                    </label>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function ModuleActionMatrixPicker({
  roleCode,
  modules,
  value,
  onChange,
  onResetToRole,
  isCustom = false,
  title = 'Matriks Hak Aksi per Modul',
  description = 'Tentukan aksi spesifik (Lihat, Tambah, Edit, Proses, Approve) yang boleh dijalankan pada tiap modul aktif.',
}: {
  roleCode: string
  modules: ModuleKey[]
  value: ModuleActionMap
  onChange: (next: ModuleActionMap) => void
  onResetToRole?: () => void
  isCustom?: boolean
  title?: string
  description?: string
}) {
  const isAdminRole = roleCode === 'ADMIN'
  const activeModules = APP_MODULES.filter((m) => modules.includes(m.key))
  const totalActions = countModuleActions(value)

  const toggleAction = (modKey: ModuleKey, actKey: ModuleActionKey) => {
    if (actKey === 'VIEW') return
    if (modKey === 'USERS' && actKey === 'MANAGE' && isAdminRole) return
    const current = new Set<ModuleActionKey>(value[modKey] || ['VIEW'])
    current.add('VIEW')
    if (current.has(actKey)) {
      current.delete(actKey)
    } else {
      current.add(actKey)
    }
    const next = sanitizeModuleActionsForRole(
      roleCode || 'CUSTOM',
      { ...value, [modKey]: Array.from(current) },
      modules
    )
    onChange(next)
  }

  const setPreset = (mode: 'readonly' | 'full') => {
    const nextMap: ModuleActionMap = {}
    for (const m of activeModules) {
      const defs = MODULE_ACTION_DEFS[m.key] || [{ key: 'VIEW' as ModuleActionKey, label: 'Lihat' }]
      nextMap[m.key] = mode === 'readonly' ? ['VIEW'] : defs.map((d) => d.key)
    }
    onChange(sanitizeModuleActionsForRole(roleCode || 'CUSTOM', nextMap, modules))
  }

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-slate-800 flex items-center gap-2">
            <span>
              {title} ({totalActions} aksi aktif)
            </span>
            {isCustom && (
              <Badge variant="default" className="text-[10px] bg-blue-600 text-white">
                Override User
              </Badge>
            )}
          </div>
          <p className="text-[11px] text-slate-500">{description}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {onResetToRole && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2 text-[11px]"
              onClick={onResetToRole}
            >
              Ikuti Default Peran
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-[11px]"
            onClick={() => setPreset('readonly')}
          >
            Read-Only
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-[11px]"
            onClick={() => setPreset('full')}
          >
            Semua Aksi
          </Button>
        </div>
      </div>

      <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
        {activeModules.map((mod) => {
          const defs = MODULE_ACTION_DEFS[mod.key] || [{ key: 'VIEW' as ModuleActionKey, label: 'Lihat' }]
          const selected = new Set<ModuleActionKey>(value[mod.key] || ['VIEW'])
          selected.add('VIEW')
          return (
            <div
              key={mod.key}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs"
            >
              <span className="font-medium text-slate-800 shrink-0">{mod.label}</span>
              <div className="flex flex-wrap items-center gap-2">
                {defs.map((act) => {
                  const locked =
                    act.key === 'VIEW' || (mod.key === 'USERS' && act.key === 'MANAGE' && isAdminRole)
                  const checked = selected.has(act.key)
                  return (
                    <label
                      key={act.key}
                      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] ${
                        locked
                          ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
                          : checked
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900 cursor-pointer font-medium'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="h-3 w-3 rounded border-slate-300 text-emerald-600"
                        checked={checked}
                        disabled={locked}
                        onChange={() => toggleAction(mod.key, act.key)}
                      />
                      <span>{act.label}</span>
                    </label>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default function UsersClient({
  initialUsers,
  initialRoles,
  currentUserId,
}: {
  initialUsers: UserRow[]
  initialRoles: RoleDefinitionDTO[]
  currentUserId: number
}) {
  const router = useRouter()
  const users = initialUsers
  const roles = initialRoles
  const roleMap = new Map(roles.map((r) => [r.code, r]))

  const [activeTab, setActiveTab] = useState('users')
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('ALL')
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const defaultRoleForNewUser = roleMap.has('STAFF_GUDANG')
    ? 'STAFF_GUDANG'
    : roles[0]?.code || 'STAFF_GUDANG'
  const getRoleDefaults = (roleCode: string): ModuleKey[] =>
    [...(roleMap.get(roleCode)?.default_modules || ['DASHBOARD'])]
  const getRoleDefaultActions = (roleCode: string, modules?: ModuleKey[]): ModuleActionMap => {
    const r = roleMap.get(roleCode)
    const mods = modules || getRoleDefaults(roleCode)
    if (r?.module_actions) {
      return sanitizeModuleActionsForRole(roleCode, r.module_actions, mods)
    }
    return deriveModuleActionsFromLegacy(roleCode, r?.permissions || [], mods)
  }

  // Create User modal
  const [openCreate, setOpenCreate] = useState(false)
  const [createForm, setCreateForm] = useState<{
    username: string
    full_name: string
    role: UserRole
    password: string
    allowed_modules: ModuleKey[]
    module_actions: ModuleActionMap
    is_custom_actions: boolean
  }>({
    username: '',
    full_name: '',
    role: defaultRoleForNewUser,
    password: '',
    allowed_modules: getRoleDefaults(defaultRoleForNewUser),
    module_actions: getRoleDefaultActions(defaultRoleForNewUser),
    is_custom_actions: false,
  })

  // Edit User modal
  const [editTarget, setEditTarget] = useState<UserRow | null>(null)
  const [editForm, setEditForm] = useState<{
    full_name: string
    role: UserRole
    allowed_modules: ModuleKey[]
    module_actions: ModuleActionMap
    is_custom_actions: boolean
  }>({
    full_name: '',
    role: defaultRoleForNewUser,
    allowed_modules: getRoleDefaults(defaultRoleForNewUser),
    module_actions: getRoleDefaultActions(defaultRoleForNewUser),
    is_custom_actions: false,
  })

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null)
  const [resetPasswordVal, setResetPasswordVal] = useState('')

  // Create Role modal
  const [openCreateRole, setOpenCreateRole] = useState(false)
  const [createRoleForm, setCreateRoleForm] = useState<{
    name: string
    code: string
    codeManuallyEdited: boolean
    description: string
    permissions: PermissionKey[]
    default_modules: ModuleKey[]
    module_actions: ModuleActionMap
  }>({
    name: '',
    code: '',
    codeManuallyEdited: false,
    description: '',
    permissions: ['OPERATE_WAREHOUSE'],
    default_modules: ['DASHBOARD'],
    module_actions: { DASHBOARD: ['VIEW'] },
  })

  // Edit Role modal
  const [editRoleTarget, setEditRoleTarget] = useState<RoleDefinitionDTO | null>(null)
  const [editRoleForm, setEditRoleForm] = useState<{
    name: string
    description: string
    permissions: PermissionKey[]
    default_modules: ModuleKey[]
    module_actions: ModuleActionMap
  }>({
    name: '',
    description: '',
    permissions: [],
    default_modules: ['DASHBOARD'],
    module_actions: { DASHBOARD: ['VIEW'] },
  })

  const openEditModal = (u: UserRow) => {
    setErrorMsg(null)
    setEditTarget(u)
    setEditForm({
      full_name: u.full_name,
      role: u.role,
      allowed_modules: [...u.allowed_modules],
      module_actions: sanitizeModuleActionsForRole(u.role, u.module_actions, u.allowed_modules),
      is_custom_actions: u.is_custom_actions,
    })
  }

  const openCreateUserModal = () => {
    setErrorMsg(null)
    const mods = getRoleDefaults(defaultRoleForNewUser)
    setCreateForm({
      username: '',
      full_name: '',
      role: defaultRoleForNewUser,
      password: '',
      allowed_modules: mods,
      module_actions: getRoleDefaultActions(defaultRoleForNewUser, mods),
      is_custom_actions: false,
    })
    setOpenCreate(true)
  }

  const openCreateRoleModal = () => {
    setErrorMsg(null)
    setCreateRoleForm({
      name: '',
      code: '',
      codeManuallyEdited: false,
      description: '',
      permissions: [],
      default_modules: ['DASHBOARD'],
      module_actions: { DASHBOARD: ['VIEW'] },
    })
    setOpenCreateRole(true)
  }

  const openEditRoleModal = (r: RoleDefinitionDTO) => {
    setErrorMsg(null)
    setEditRoleTarget(r)
    const actions = r.module_actions
      ? sanitizeModuleActionsForRole(r.code, r.module_actions, r.default_modules)
      : deriveModuleActionsFromLegacy(r.code, r.permissions, r.default_modules)
    setEditRoleForm({
      name: r.name,
      description: r.description || '',
      permissions: [...r.permissions],
      default_modules: [...r.default_modules],
      module_actions: actions,
    })
  }

  const handleEditRoleChange = (nextRole: UserRole) => {
    const oldDefaults = roleMap.get(editForm.role)?.default_modules
    const newDefaults = getRoleDefaults(nextRole)
    const wasDefault = !isCustomModuleSet(editForm.role, editForm.allowed_modules, oldDefaults)
    const nextModules = wasDefault
      ? newDefaults
      : sanitizeModulesForRole(nextRole, editForm.allowed_modules)
    const nextActions = editForm.is_custom_actions
      ? sanitizeModuleActionsForRole(nextRole, editForm.module_actions, nextModules)
      : getRoleDefaultActions(nextRole, nextModules)
    setEditForm({
      ...editForm,
      role: nextRole,
      allowed_modules: nextModules,
      module_actions: nextActions,
    })
  }

  const filtered = users.filter((u) => {
    const matchesSearch =
      u.username.toLowerCase().includes(search.toLowerCase()) ||
      u.full_name.toLowerCase().includes(search.toLowerCase())
    const matchesRole = roleFilter === 'ALL' || u.role === roleFilter
    return matchesSearch && matchesRole
  })

  const activeCount = users.filter((u) => u.is_active).length
  const adminCount = users.filter((u) => u.is_active && u.role === 'ADMIN').length
  const systemRolesCount = roles.filter((r) => r.is_system).length
  const customRolesCount = roles.filter((r) => !r.is_system).length

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    const roleDefaults = roleMap.get(createForm.role)?.default_modules
    const allowedPayload = isCustomModuleSet(createForm.role, createForm.allowed_modules, roleDefaults)
      ? createForm.allowed_modules
      : null
    const res = await createUserAccount({
      username: createForm.username,
      full_name: createForm.full_name,
      role: createForm.role,
      password: createForm.password,
      allowed_modules: allowedPayload,
      module_actions: createForm.is_custom_actions ? createForm.module_actions : null,
    })
    if (res.success) {
      setSuccessMsg(`Akun "${createForm.username.trim().toLowerCase()}" berhasil dibuat!`)
      setOpenCreate(false)
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal membuat akun')
    }
    setSaving(false)
  }

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editTarget) return
    setSaving(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    const roleDefaults = roleMap.get(editForm.role)?.default_modules
    const allowedPayload = isCustomModuleSet(editForm.role, editForm.allowed_modules, roleDefaults)
      ? editForm.allowed_modules
      : null
    const res = await updateUserAccount(editTarget.id, {
      full_name: editForm.full_name,
      role: editForm.role,
      allowed_modules: allowedPayload,
      module_actions: editForm.is_custom_actions ? editForm.module_actions : null,
    })
    if (res.success) {
      setSuccessMsg(`Profil, peran & akses modul "${editTarget.username}" berhasil diperbarui.`)
      setEditTarget(null)
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal memperbarui akun')
    }
    setSaving(false)
  }

  const handleToggle = async (u: UserRow) => {
    setSaving(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    const res = await toggleUserActive(u.id, !u.is_active)
    if (res.success) {
      setSuccessMsg(`Akun "${u.username}" berhasil ${u.is_active ? 'dinonaktifkan' : 'diaktifkan'}.`)
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal mengubah status akun')
    }
    setSaving(false)
  }

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!resetTarget) return
    setSaving(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    const res = await resetUserPassword(resetTarget.id, resetPasswordVal)
    if (res.success) {
      setSuccessMsg(`Password untuk "${resetTarget.username}" berhasil direset.`)
      setResetTarget(null)
      setResetPasswordVal('')
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal mereset password')
    }
    setSaving(false)
  }

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    const sanitizedActions = sanitizeModuleActionsForRole(
      createRoleForm.code || 'CUSTOM',
      createRoleForm.module_actions,
      createRoleForm.default_modules
    )
    const derivedPerms = deriveLegacyPermissionsFromModuleActions(
      createRoleForm.code || 'CUSTOM',
      sanitizedActions,
      createRoleForm.permissions
    )
    const res = await createRoleDefinition({
      name: createRoleForm.name,
      code: createRoleForm.code,
      description: createRoleForm.description,
      permissions: derivedPerms,
      default_modules: createRoleForm.default_modules,
      module_actions: sanitizedActions,
    })
    if (res.success && res.data) {
      setSuccessMsg(`Peran baru "${res.data.name}" (${res.data.code}) berhasil ditambahkan!`)
      setOpenCreateRole(false)
      setActiveTab('roles')
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal membuat peran baru')
    }
    setSaving(false)
  }

  const handleEditRole = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editRoleTarget?.id) return
    setSaving(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    const sanitizedActions = sanitizeModuleActionsForRole(
      editRoleTarget.code,
      editRoleForm.module_actions,
      editRoleForm.default_modules
    )
    const derivedPerms = deriveLegacyPermissionsFromModuleActions(
      editRoleTarget.code,
      sanitizedActions,
      editRoleForm.permissions
    )
    const res = await updateRoleDefinition(editRoleTarget.id, {
      name: editRoleForm.name,
      description: editRoleForm.description,
      permissions: derivedPerms,
      default_modules: editRoleForm.default_modules,
      module_actions: sanitizedActions,
    })
    if (res.success && res.data) {
      setSuccessMsg(`Peran "${res.data.name}" (${res.data.code}) berhasil diperbarui.`)
      setEditRoleTarget(null)
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal memperbarui peran')
    }
    setSaving(false)
  }

  const handleDeleteRole = async (r: RoleDefinitionDTO) => {
    if (!r.id) return
    setSaving(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    const res = await deleteRoleDefinition(r.id)
    if (res.success) {
      setSuccessMsg(`Peran kustom "${r.name}" (${r.code}) berhasil dihapus.`)
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal menghapus peran')
    }
    setSaving(false)
  }

  const roleBadgeVariant = (role: string) => {
    if (role === 'ADMIN') return 'destructive' as const
    if (role === 'APJ') return 'default' as const
    if (role === 'KEPALA_GUDANG') return 'warning' as const
    if (role === 'STAFF_GUDANG') return 'secondary' as const
    return 'outline' as const
  }

  return (
    <div className="p-8 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Manajemen Pengguna &amp; Hak Akses (RBAC)
          </h1>
          <p className="text-sm text-slate-500">
            Kelola akun pengguna, buat peran baru sesuai kebutuhan, serta atur izin aksi dan akses modul.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={openCreateRoleModal} className="gap-2">
            <ShieldPlus className="h-4 w-4" /> Tambah Peran
          </Button>
          <Button type="button" onClick={openCreateUserModal} className="gap-2">
            <Plus className="h-4 w-4" /> Tambah Pengguna Baru
          </Button>
        </div>
      </div>

      {successMsg && (
        <div className="p-3 bg-emerald-50 text-emerald-800 rounded-md border border-emerald-200 text-sm flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" /> {successMsg}
        </div>
      )}

      {errorMsg && (
        <div className="p-3 bg-rose-50 text-rose-800 rounded-md border border-rose-200 text-sm flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" /> {errorMsg}
        </div>
      )}

      {/* KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium text-slate-500">Total Akun Aktif</div>
            <div className="text-2xl font-bold font-mono text-slate-900 mt-1">
              {activeCount} / {users.length}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium text-slate-500">Administrator</div>
            <div className="text-2xl font-bold font-mono text-slate-900 mt-1">{adminCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium text-slate-500">Total Peran</div>
            <div className="text-2xl font-bold font-mono text-slate-900 mt-1">{roles.length}</div>
            <p className="text-xs text-slate-500 mt-1">
              {systemRolesCount} bawaan · {customRolesCount} kustom
            </p>
          </CardContent>
        </Card>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="users">Daftar Pengguna ({users.length})</TabsTrigger>
          <TabsTrigger value="roles">Peran &amp; Hak Akses ({roles.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="users" className="space-y-4">
          {/* Filter */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-72">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                placeholder="Cari username atau nama lengkap..."
                className="pl-9 bg-white"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <select
              className="border border-slate-300 rounded-md px-3 py-2 text-xs bg-white h-10"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
            >
              <option value="ALL">Semua Peran</option>
              {roles.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Daftar Akun Pengguna ({filtered.length})</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="border rounded-lg overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Username</TableHead>
                      <TableHead>Nama Lengkap</TableHead>
                      <TableHead>Peran</TableHead>
                      <TableHead>Akses Modul</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Login Terakhir</TableHead>
                      <TableHead className="text-center">Aksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((u) => (
                      <TableRow key={u.id} className={!u.is_active ? 'bg-slate-50 opacity-75' : undefined}>
                        <TableCell className="font-mono text-xs font-bold text-slate-900">
                          @{u.username}
                          {u.id === currentUserId && (
                            <Badge variant="outline" className="ml-2 text-[10px]">
                              Anda
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-xs font-medium">{u.full_name}</TableCell>
                        <TableCell>
                          <Badge variant={roleBadgeVariant(u.role)} className="text-[11px]">
                            {getUserRoleLabel(u.role, roles)}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <button
                            type="button"
                            onClick={() => openEditModal(u)}
                            title="Klik untuk atur modul yang dapat dibuka akun ini"
                            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs hover:bg-slate-50 transition-colors"
                          >
                            <SlidersHorizontal className="h-3 w-3 text-slate-500" />
                            <span className="font-mono font-semibold text-slate-800">
                              {u.allowed_modules.length}/{APP_MODULES.length}
                            </span>
                            <Badge
                              variant={u.is_custom_modules ? 'default' : 'outline'}
                              className={
                                u.is_custom_modules
                                  ? 'text-[10px] bg-blue-600 text-white hover:bg-blue-600'
                                  : 'text-[10px]'
                              }
                            >
                              {u.is_custom_modules ? 'Kustom' : 'Default'}
                            </Badge>
                            {u.is_custom_actions && (
                              <Badge variant="warning" className="text-[10px]">
                                Override Aksi
                              </Badge>
                            )}
                          </button>
                        </TableCell>
                        <TableCell>
                          <Badge variant={u.is_active ? 'success' : 'secondary'} className="text-[11px]">
                            {u.is_active ? 'AKTIF' : 'NONAKTIF'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-slate-500 font-mono">
                          {u.last_login_at
                            ? format(new Date(u.last_login_at), 'dd/MM/yyyy HH:mm')
                            : 'Belum pernah'}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => openEditModal(u)}
                              className="h-7 px-2 text-xs gap-1"
                            >
                              <Edit3 className="h-3 w-3" /> Edit
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setResetTarget(u)
                                setResetPasswordVal('')
                              }}
                              className="h-7 px-2 text-xs gap-1"
                            >
                              <KeyRound className="h-3 w-3" /> Reset PW
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={saving || u.id === currentUserId}
                              onClick={() => handleToggle(u)}
                              className={`h-7 px-2 text-xs gap-1 ${
                                u.is_active
                                  ? 'text-rose-600 hover:text-rose-700'
                                  : 'text-emerald-600 hover:text-emerald-700'
                              }`}
                            >
                              {u.is_active ? (
                                <>
                                  <UserX className="h-3 w-3" /> Nonaktifkan
                                </>
                              ) : (
                                <>
                                  <UserCheck className="h-3 w-3" /> Aktifkan
                                </>
                              )}
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="roles" className="space-y-4">
          <Card>
            <CardHeader className="pb-2 flex flex-row items-center justify-between gap-4">
              <div>
                <CardTitle className="text-base">Daftar Peran &amp; Hak Akses ({roles.length})</CardTitle>
                <p className="text-xs text-slate-500 mt-0.5">
                  Atur peran bawaan atau buat peran baru beserta izin backend dan modul default-nya.
                </p>
              </div>
              <Button type="button" size="sm" onClick={openCreateRoleModal} className="gap-1.5">
                <ShieldPlus className="h-3.5 w-3.5" /> Buat Peran Baru
              </Button>
            </CardHeader>
            <CardContent>
              <div className="border rounded-lg overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Nama Peran</TableHead>
                      <TableHead>Kode</TableHead>
                      <TableHead>Izin Aksi</TableHead>
                      <TableHead>Modul Default</TableHead>
                      <TableHead>Pengguna</TableHead>
                      <TableHead>Tipe</TableHead>
                      <TableHead className="text-center">Aksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {roles.map((r) => {
                      const assignedUsers = r.user_count ?? 0
                      const cannotDelete = saving || r.is_system || assignedUsers > 0
                      const deleteTitle = r.is_system
                        ? 'Peran bawaan sistem tidak dapat dihapus'
                        : assignedUsers > 0
                          ? `Masih digunakan oleh ${assignedUsers} pengguna`
                          : 'Hapus peran kustom'

                      return (
                        <TableRow key={r.code}>
                          <TableCell className="text-xs">
                            <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                              <Shield className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                              {r.name}
                            </div>
                            {r.description && (
                              <div className="text-[11px] text-slate-500 max-w-xs mt-0.5 leading-snug">
                                {r.description}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="font-mono text-xs font-semibold text-slate-700">
                            {r.code}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap gap-1 max-w-xs">
                              {r.permissions.length === 0 ? (
                                <Badge variant="outline" className="text-[10px] text-slate-500">
                                  Baca Saja
                                </Badge>
                              ) : (
                                r.permissions.map((perm) => (
                                  <Badge key={perm} variant="secondary" className="font-mono text-[10px]">
                                    {perm}
                                  </Badge>
                                ))
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="font-mono text-[11px]">
                              {r.default_modules.length}/{APP_MODULES.length} modul
                            </Badge>
                          </TableCell>
                          <TableCell className="font-mono text-xs text-slate-700">
                            {assignedUsers} akun
                          </TableCell>
                          <TableCell>
                            <Badge variant={r.is_system ? 'outline' : 'default'} className="text-[10px]">
                              {r.is_system ? 'Bawaan' : 'Kustom'}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex items-center gap-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => openEditRoleModal(r)}
                                className="h-7 px-2 text-xs gap-1"
                              >
                                <Edit3 className="h-3 w-3" /> Edit
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={cannotDelete}
                                title={deleteTitle}
                                onClick={() => handleDeleteRole(r)}
                                className="h-7 px-2 text-xs gap-1 text-rose-600 hover:text-rose-700 disabled:text-slate-300"
                              >
                                <Trash2 className="h-3 w-3" /> Hapus
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Create User Modal */}
      <Dialog open={openCreate} onOpenChange={setOpenCreate}>
        <DialogContent className="max-w-2xl" onClose={() => setOpenCreate(false)}>
          <form onSubmit={handleCreate} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Tambah Pengguna Baru</DialogTitle>
            </DialogHeader>
            {errorMsg && (
              <div className="p-2.5 bg-rose-50 text-rose-800 rounded-md border border-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" /> {errorMsg}
              </div>
            )}
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="create_username">Username</Label>
                  <Input
                    id="create_username"
                    required
                    placeholder="contoh: staff.qc"
                    className="font-mono"
                    value={createForm.username}
                    onChange={(e) => setCreateForm({ ...createForm, username: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="create_full_name">Nama Lengkap &amp; Gelar</Label>
                  <Input
                    id="create_full_name"
                    required
                    placeholder="contoh: apt. Sari Indah, S.Farm"
                    value={createForm.full_name}
                    onChange={(e) => setCreateForm({ ...createForm, full_name: e.target.value })}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="create_role">Peran (RBAC)</Label>
                  <select
                    id="create_role"
                    className="w-full mt-1 border border-slate-300 rounded-md p-2 text-xs bg-white h-10"
                    value={createForm.role}
                    onChange={(e) => {
                      const nextRole = e.target.value
                      const nextMods = getRoleDefaults(nextRole)
                      setCreateForm({
                        ...createForm,
                        role: nextRole,
                        allowed_modules: nextMods,
                        module_actions: createForm.is_custom_actions
                          ? sanitizeModuleActionsForRole(nextRole, createForm.module_actions, nextMods)
                          : getRoleDefaultActions(nextRole, nextMods),
                      })
                    }}
                  >
                    {roles.map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.name} ({r.code})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label htmlFor="create_password">Password Awal</Label>
                  <Input
                    id="create_password"
                    type="password"
                    required
                    minLength={6}
                    placeholder="Minimal 6 karakter"
                    value={createForm.password}
                    onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
                  />
                </div>
              </div>
              <ModuleAccessPicker
                role={createForm.role}
                defaultModules={getRoleDefaults(createForm.role)}
                value={createForm.allowed_modules}
                onChange={(next) =>
                  setCreateForm({
                    ...createForm,
                    allowed_modules: next,
                    module_actions: createForm.is_custom_actions
                      ? sanitizeModuleActionsForRole(createForm.role, createForm.module_actions, next)
                      : getRoleDefaultActions(createForm.role, next),
                  })
                }
              />
              <ModuleActionMatrixPicker
                roleCode={createForm.role}
                modules={createForm.allowed_modules}
                value={createForm.module_actions}
                isCustom={createForm.is_custom_actions}
                onResetToRole={() =>
                  setCreateForm({
                    ...createForm,
                    is_custom_actions: false,
                    module_actions: getRoleDefaultActions(createForm.role, createForm.allowed_modules),
                  })
                }
                onChange={(next) =>
                  setCreateForm({
                    ...createForm,
                    is_custom_actions: true,
                    module_actions: next,
                  })
                }
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpenCreate(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={saving || createForm.allowed_modules.length === 0}>
                {saving ? 'Menyimpan...' : 'Buat Akun'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit User Modal */}
      <Dialog open={editTarget !== null} onOpenChange={(o) => !o && setEditTarget(null)}>
        <DialogContent className="max-w-2xl" onClose={() => setEditTarget(null)}>
          <form onSubmit={handleEdit} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Edit Akun &amp; Akses Modul @{editTarget?.username}</DialogTitle>
            </DialogHeader>
            {errorMsg && (
              <div className="p-2.5 bg-rose-50 text-rose-800 rounded-md border border-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" /> {errorMsg}
              </div>
            )}
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="edit_full_name">Nama Lengkap</Label>
                  <Input
                    id="edit_full_name"
                    required
                    value={editForm.full_name}
                    onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })}
                  />
                </div>
                <div>
                  <Label htmlFor="edit_role">Peran</Label>
                  <select
                    id="edit_role"
                    className="w-full mt-1 border border-slate-300 rounded-md p-2 text-xs bg-white h-10"
                    value={editForm.role}
                    onChange={(e) => handleEditRoleChange(e.target.value)}
                  >
                    {roles.map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.name} ({r.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <ModuleAccessPicker
                role={editForm.role}
                defaultModules={getRoleDefaults(editForm.role)}
                value={editForm.allowed_modules}
                onChange={(next) =>
                  setEditForm({
                    ...editForm,
                    allowed_modules: next,
                    module_actions: editForm.is_custom_actions
                      ? sanitizeModuleActionsForRole(editForm.role, editForm.module_actions, next)
                      : getRoleDefaultActions(editForm.role, next),
                  })
                }
                isSelfAdmin={editTarget?.id === currentUserId && editForm.role === 'ADMIN'}
              />
              <ModuleActionMatrixPicker
                roleCode={editForm.role}
                modules={editForm.allowed_modules}
                value={editForm.module_actions}
                isCustom={editForm.is_custom_actions}
                onResetToRole={() =>
                  setEditForm({
                    ...editForm,
                    is_custom_actions: false,
                    module_actions: getRoleDefaultActions(editForm.role, editForm.allowed_modules),
                  })
                }
                onChange={(next) =>
                  setEditForm({
                    ...editForm,
                    is_custom_actions: true,
                    module_actions: next,
                  })
                }
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditTarget(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={saving || editForm.allowed_modules.length === 0}>
                {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create Role Modal */}
      <Dialog open={openCreateRole} onOpenChange={setOpenCreateRole}>
        <DialogContent className="max-w-2xl" onClose={() => setOpenCreateRole(false)}>
          <form onSubmit={handleCreateRole} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Buat Peran Baru</DialogTitle>
            </DialogHeader>
            {errorMsg && (
              <div className="p-2.5 bg-rose-50 text-rose-800 rounded-md border border-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" /> {errorMsg}
              </div>
            )}
            <div className="space-y-3">
              <div className="rounded-md border border-blue-200 bg-blue-50/60 p-2.5">
                <Label className="text-[11px] text-blue-900">Template Cepat Divisi (Opsional)</Label>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {DIVISION_ROLE_PRESETS.map((preset) => (
                    <Button
                      key={preset.code}
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-[11px] bg-white"
                      onClick={() =>
                        setCreateRoleForm({
                          name: preset.name,
                          code: preset.code,
                          codeManuallyEdited: false,
                          description: preset.description,
                          permissions: [],
                          default_modules: [...preset.default_modules],
                          module_actions: { ...preset.module_actions },
                        })
                      }
                    >
                      {preset.name}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="role_create_name">Nama Peran</Label>
                  <Input
                    id="role_create_name"
                    required
                    minLength={2}
                    maxLength={50}
                    placeholder="contoh: Staff QC Farmasi"
                    value={createRoleForm.name}
                    onChange={(e) => {
                      const nextName = e.target.value
                      setCreateRoleForm((prev) => ({
                        ...prev,
                        name: nextName,
                        code: prev.codeManuallyEdited ? prev.code : normalizeRoleCode(nextName),
                      }))
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="role_create_code">Kode Peran</Label>
                  <Input
                    id="role_create_code"
                    required
                    className="font-mono uppercase"
                    placeholder="contoh: QC_FARMASI"
                    value={createRoleForm.code}
                    onChange={(e) =>
                      setCreateRoleForm((prev) => ({
                        ...prev,
                        codeManuallyEdited: true,
                        code: normalizeRoleCode(e.target.value),
                      }))
                    }
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="role_create_desc">Deskripsi</Label>
                <Input
                  id="role_create_desc"
                  placeholder="Ringkasan tanggung jawab peran ini"
                  value={createRoleForm.description}
                  onChange={(e) =>
                    setCreateRoleForm({ ...createRoleForm, description: e.target.value })
                  }
                />
              </div>
              <ModuleAccessPicker
                role={createRoleForm.code || 'CUSTOM'}
                defaultModules={createRoleForm.default_modules}
                value={createRoleForm.default_modules}
                onChange={(next) =>
                  setCreateRoleForm({
                    ...createRoleForm,
                    default_modules: next,
                    module_actions: sanitizeModuleActionsForRole(
                      createRoleForm.code || 'CUSTOM',
                      createRoleForm.module_actions,
                      next
                    ),
                  })
                }
                showDefaultButton={false}
                description="Modul default yang otomatis aktif untuk setiap akun dengan peran ini."
              />
              <ModuleActionMatrixPicker
                roleCode={createRoleForm.code || 'CUSTOM'}
                modules={createRoleForm.default_modules}
                value={createRoleForm.module_actions}
                onChange={(next) => setCreateRoleForm({ ...createRoleForm, module_actions: next })}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpenCreateRole(false)}>
                Batal
              </Button>
              <Button
                type="submit"
                disabled={saving || createRoleForm.default_modules.length === 0}
              >
                {saving ? 'Menyimpan...' : 'Simpan Peran'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Role Modal */}
      <Dialog open={editRoleTarget !== null} onOpenChange={(o) => !o && setEditRoleTarget(null)}>
        <DialogContent className="max-w-2xl" onClose={() => setEditRoleTarget(null)}>
          <form onSubmit={handleEditRole} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Edit Peran {editRoleTarget?.code}</DialogTitle>
            </DialogHeader>
            {errorMsg && (
              <div className="p-2.5 bg-rose-50 text-rose-800 rounded-md border border-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" /> {errorMsg}
              </div>
            )}
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="role_edit_name">Nama Peran</Label>
                  <Input
                    id="role_edit_name"
                    required
                    minLength={2}
                    maxLength={50}
                    value={editRoleForm.name}
                    onChange={(e) => setEditRoleForm({ ...editRoleForm, name: e.target.value })}
                  />
                </div>
                <div>
                  <Label>Kode Peran</Label>
                  <Input value={editRoleTarget?.code || ''} disabled className="font-mono bg-slate-100" />
                </div>
              </div>
              <div>
                <Label htmlFor="role_edit_desc">Deskripsi</Label>
                <Input
                  id="role_edit_desc"
                  value={editRoleForm.description}
                  onChange={(e) => setEditRoleForm({ ...editRoleForm, description: e.target.value })}
                />
              </div>
              <ModuleAccessPicker
                role={editRoleTarget?.code || 'CUSTOM'}
                defaultModules={editRoleForm.default_modules}
                value={editRoleForm.default_modules}
                onChange={(next) =>
                  setEditRoleForm({
                    ...editRoleForm,
                    default_modules: next,
                    module_actions: sanitizeModuleActionsForRole(
                      editRoleTarget?.code || 'CUSTOM',
                      editRoleForm.module_actions,
                      next
                    ),
                  })
                }
                isSelfAdmin={editRoleTarget?.code === 'ADMIN'}
                showDefaultButton={false}
                description="Modul default yang aktif untuk akun dengan peran ini (jika akun belum dikustom)."
              />
              <ModuleActionMatrixPicker
                roleCode={editRoleTarget?.code || 'CUSTOM'}
                modules={editRoleForm.default_modules}
                value={editRoleForm.module_actions}
                onChange={(next) => setEditRoleForm({ ...editRoleForm, module_actions: next })}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditRoleTarget(null)}>
                Batal
              </Button>
              <Button
                type="submit"
                disabled={saving || editRoleForm.default_modules.length === 0}
              >
                {saving ? 'Menyimpan...' : 'Simpan Perubahan Peran'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reset Password Modal */}
      <Dialog open={resetTarget !== null} onOpenChange={(o) => !o && setResetTarget(null)}>
        <DialogContent className="max-w-md" onClose={() => setResetTarget(null)}>
          <form onSubmit={handleResetPassword} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Reset Password @{resetTarget?.username}</DialogTitle>
            </DialogHeader>
            <div>
              <Label htmlFor="admin_reset_pw">Password Baru</Label>
              <Input
                id="admin_reset_pw"
                type="password"
                required
                minLength={6}
                placeholder="Minimal 6 karakter"
                value={resetPasswordVal}
                onChange={(e) => setResetPasswordVal(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setResetTarget(null)}>
                Batal
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Mereset...' : 'Simpan Password Baru'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
