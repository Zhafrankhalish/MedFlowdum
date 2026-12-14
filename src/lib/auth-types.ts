export type BuiltinUserRole = 'ADMIN' | 'APJ' | 'KEPALA_GUDANG' | 'STAFF_GUDANG'
export type UserRole = string

export type ModuleKey =
  | 'DASHBOARD'
  | 'PLANNING'
  | 'PURCHASE_ORDERS'
  | 'GOODS_RECEIPT'
  | 'TRANSFERS'
  | 'ITEM_REQUESTS'
  | 'OUTBOUND'
  | 'SHIPMENT'
  | 'STOCK'
  | 'STOCK_OPNAME'
  | 'EXPIRY'
  | 'REPORTS'
  | 'RETURNS_VENDOR'
  | 'RETURNS_CLINIC'
  | 'IMPORT'
  | 'MASTER'
  | 'CONTACTS'
  | 'SETTINGS'
  | 'USERS'
  | 'AUDIT_LOGS'

export type ModuleGroup = 'OPERASIONAL' | 'RETUR' | 'PENGATURAN'

export interface AppModuleDef {
  key: ModuleKey
  label: string
  href: string
  group: ModuleGroup
  adminOnly?: boolean
}

export const MODULE_GROUP_LABELS: Record<ModuleGroup, string> = {
  OPERASIONAL: 'Operasional & Monitoring',
  RETUR: 'Retur',
  PENGATURAN: 'Pengaturan & Administrasi',
}

export const APP_MODULES: AppModuleDef[] = [
  { key: 'DASHBOARD', label: 'Dashboard', href: '/', group: 'OPERASIONAL' },
  { key: 'PLANNING', label: 'Perencanaan Stok', href: '/planning', group: 'OPERASIONAL' },
  { key: 'PURCHASE_ORDERS', label: 'Purchase Orders', href: '/purchase-orders', group: 'OPERASIONAL' },
  { key: 'GOODS_RECEIPT', label: 'Penerimaan Barang', href: '/goods-receipt', group: 'OPERASIONAL' },
  { key: 'TRANSFERS', label: 'Mutasi Ruangan', href: '/transfers', group: 'OPERASIONAL' },
  { key: 'ITEM_REQUESTS', label: 'Permintaan Barang', href: '/item-requests', group: 'OPERASIONAL' },
  { key: 'OUTBOUND', label: 'Pengeluaran', href: '/outbound', group: 'OPERASIONAL' },
  { key: 'SHIPMENT', label: 'Pengiriman', href: '/shipment', group: 'OPERASIONAL' },
  { key: 'STOCK', label: 'Stok Barang', href: '/stock', group: 'OPERASIONAL' },
  { key: 'STOCK_OPNAME', label: 'Stok Opname & Cycle', href: '/stock-opname', group: 'OPERASIONAL' },
  { key: 'EXPIRY', label: 'Adjustment Stock', href: '/adjustment-stock', group: 'OPERASIONAL' },
  { key: 'REPORTS', label: 'Laporan', href: '/reports', group: 'OPERASIONAL' },
  { key: 'RETURNS_VENDOR', label: 'Return Vendor (From WH)', href: '/returns/vendor', group: 'RETUR' },
  { key: 'RETURNS_CLINIC', label: 'Return Clinic (To WH)', href: '/returns/clinic', group: 'RETUR' },
  { key: 'IMPORT', label: 'Import Data Awal', href: '/import', group: 'PENGATURAN' },
  { key: 'MASTER', label: 'Master Item & Lokasi', href: '/master', group: 'PENGATURAN' },
  { key: 'CONTACTS', label: 'Kontak (Vendor & Clinic)', href: '/contacts', group: 'PENGATURAN' },
  { key: 'SETTINGS', label: 'Profil & Aturan Gudang', href: '/settings', group: 'PENGATURAN' },
  { key: 'USERS', label: 'Manajemen Pengguna', href: '/users', group: 'PENGATURAN', adminOnly: true },
  { key: 'AUDIT_LOGS', label: 'Audit Trail', href: '/audit-logs', group: 'PENGATURAN' },
]

export const ALL_MODULE_KEYS: ModuleKey[] = APP_MODULES.map((m) => m.key)

export const ROLE_DEFAULT_MODULES: Record<BuiltinUserRole, ModuleKey[]> = {
  ADMIN: [...ALL_MODULE_KEYS],
  APJ: APP_MODULES.filter((m) => m.key !== 'USERS').map((m) => m.key),
  KEPALA_GUDANG: [
    'DASHBOARD',
    'PLANNING',
    'PURCHASE_ORDERS',
    'GOODS_RECEIPT',
    'TRANSFERS',
    'ITEM_REQUESTS',
    'OUTBOUND',
    'SHIPMENT',
    'STOCK',
    'STOCK_OPNAME',
    'EXPIRY',
    'REPORTS',
    'RETURNS_VENDOR',
    'RETURNS_CLINIC',
    'MASTER',
    'CONTACTS',
    'AUDIT_LOGS',
  ],
  STAFF_GUDANG: [
    'DASHBOARD',
    'PURCHASE_ORDERS',
    'GOODS_RECEIPT',
    'TRANSFERS',
    'ITEM_REQUESTS',
    'OUTBOUND',
    'SHIPMENT',
    'STOCK',
    'STOCK_OPNAME',
    'EXPIRY',
    'REPORTS',
  ],
}

export type PermissionKey =
  | 'MANAGE_USERS'
  | 'VIEW_AUDIT_LOG'
  | 'EDIT_WAREHOUSE_CONFIG'
  | 'MANAGE_LICENSES'
  | 'TOGGLE_MASTER_STATUS'
  | 'EDIT_MASTER_DATA'
  | 'APPROVE_STOCK_ACTION'
  | 'OPERATE_WAREHOUSE'

export const PERMISSION_OPTIONS: {
  key: PermissionKey
  label: string
  description: string
  adminOnly?: boolean
}[] = [
  {
    key: 'MANAGE_USERS',
    label: 'Manajemen Pengguna & Peran',
    description: 'Buat/edit akun pengguna, buat peran baru, dan reset password.',
    adminOnly: true,
  },
  {
    key: 'VIEW_AUDIT_LOG',
    label: 'Lihat Audit Trail',
    description: 'Melihat riwayat aktivitas dan diff perubahan data.',
  },
  {
    key: 'EDIT_WAREHOUSE_CONFIG',
    label: 'Ubah Profil & Aturan Gudang',
    description: 'Mengedit konfigurasi profil gudang dan batas aturan ED/izin.',
  },
  {
    key: 'MANAGE_LICENSES',
    label: 'Kelola Izin Partner',
    description: 'Menambah, mengedit, atau menghapus dokumen izin supplier/klinik.',
  },
  {
    key: 'TOGGLE_MASTER_STATUS',
    label: 'Aktif/Nonaktifkan Master',
    description: 'Mengaktifkan atau menonaktifkan master item dan kontak.',
  },
  {
    key: 'EDIT_MASTER_DATA',
    label: 'Edit Master Data & Import',
    description: 'Menambah dan mengedit item, lokasi rak, kontak, serta import data.',
  },
  {
    key: 'APPROVE_STOCK_ACTION',
    label: 'Persetujuan Stok & Retur',
    description: 'Approval mutasi ruangan, flag expired ke karantina, pembatalan DO, dan proses retur.',
  },
  {
    key: 'OPERATE_WAREHOUSE',
    label: 'Operasional Harian Gudang',
    description: 'Membuat PO, GRN, mutasi ruangan, permintaan barang, DO FEFO, dan pengiriman.',
  },
]

export const ALL_PERMISSION_KEYS: PermissionKey[] = PERMISSION_OPTIONS.map((p) => p.key)

export type ModuleActionKey =
  | 'VIEW'
  | 'CREATE'
  | 'EDIT'
  | 'PROCESS'
  | 'APPROVE'
  | 'CLOSE'
  | 'CANCEL'
  | 'TOGGLE'
  | 'LICENSE'
  | 'CONFIG'
  | 'MANAGE'

export type ModuleActionMap = Partial<Record<ModuleKey, ModuleActionKey[]>>

export interface ModuleActionDef {
  key: ModuleActionKey
  label: string
}

export const MODULE_ACTION_LABELS: Record<ModuleActionKey, string> = {
  VIEW: 'Lihat & Detail',
  CREATE: 'Tambah / Buat',
  EDIT: 'Edit',
  PROCESS: 'Proses',
  APPROVE: 'Approve / Posting',
  CLOSE: 'Tutup',
  CANCEL: 'Batalkan',
  TOGGLE: 'Aktif/Nonaktif',
  LICENSE: 'Kelola Izin',
  CONFIG: 'Atur Jadwal',
  MANAGE: 'Kelola Akun & Peran',
}

export const MODULE_ACTION_DEFS: Record<ModuleKey, ModuleActionDef[]> = {
  DASHBOARD: [{ key: 'VIEW', label: 'Lihat Dashboard' }],
  PLANNING: [
    { key: 'VIEW', label: 'Lihat Proyeksi & DOI' },
    { key: 'CREATE', label: 'Buat Draft PO' },
  ],
  PURCHASE_ORDERS: [
    { key: 'VIEW', label: 'Lihat & Detail' },
    { key: 'CREATE', label: 'Buat & Import PO' },
    { key: 'EDIT', label: 'Edit & Harga PO' },
    { key: 'APPROVE', label: 'Approve / Tolak PO' },
    { key: 'CLOSE', label: 'Tutup PO' },
  ],
  GOODS_RECEIPT: [
    { key: 'VIEW', label: 'Lihat & Cetak GRN' },
    { key: 'CREATE', label: 'Terima Barang (GRN)' },
  ],
  TRANSFERS: [
    { key: 'VIEW', label: 'Lihat & Cetak' },
    { key: 'CREATE', label: 'Ajukan Mutasi' },
    { key: 'APPROVE', label: 'Approve / Tolak' },
  ],
  ITEM_REQUESTS: [
    { key: 'VIEW', label: 'Lihat & Detail' },
    { key: 'CREATE', label: 'Tambah & Import' },
    { key: 'EDIT', label: 'Edit Permintaan' },
    { key: 'PROCESS', label: 'Proses DO' },
  ],
  OUTBOUND: [
    { key: 'VIEW', label: 'Lihat & Cetak DO' },
    { key: 'CREATE', label: 'Buat DO FEFO' },
    { key: 'CANCEL', label: 'Batalkan DO' },
  ],
  SHIPMENT: [
    { key: 'VIEW', label: 'Lihat & Cetak' },
    { key: 'CREATE', label: 'Proses Pengiriman' },
  ],
  STOCK: [{ key: 'VIEW', label: 'Lihat Stok' }],
  STOCK_OPNAME: [
    { key: 'VIEW', label: 'Lihat & Detail' },
    { key: 'CREATE', label: 'Buat & Input Hitung' },
    { key: 'APPROVE', label: 'Posting / Batal' },
    { key: 'CONFIG', label: 'Atur Jadwal' },
  ],
  EXPIRY: [
    { key: 'VIEW', label: 'Lihat Adjustment Stock & ED' },
    { key: 'APPROVE', label: 'Adjustment / Pemusnahan Stok' },
  ],
  REPORTS: [{ key: 'VIEW', label: 'Lihat & Export' }],
  RETURNS_VENDOR: [
    { key: 'VIEW', label: 'Lihat & Cetak' },
    { key: 'CREATE', label: 'Buat Retur Vendor' },
  ],
  RETURNS_CLINIC: [
    { key: 'VIEW', label: 'Lihat & Cetak' },
    { key: 'CREATE', label: 'Terima Retur Customer' },
  ],
  IMPORT: [
    { key: 'VIEW', label: 'Lihat Halaman' },
    { key: 'CREATE', label: 'Jalankan Import' },
  ],
  MASTER: [
    { key: 'VIEW', label: 'Lihat Master' },
    { key: 'CREATE', label: 'Tambah Item/Rak' },
    { key: 'EDIT', label: 'Edit Item' },
    { key: 'TOGGLE', label: 'Aktif/Nonaktif' },
  ],
  CONTACTS: [
    { key: 'VIEW', label: 'Lihat Kontak' },
    { key: 'CREATE', label: 'Tambah & Import' },
    { key: 'EDIT', label: 'Edit Kontak' },
    { key: 'TOGGLE', label: 'Aktif/Nonaktif' },
    { key: 'LICENSE', label: 'Kelola Perizinan' },
  ],
  SETTINGS: [
    { key: 'VIEW', label: 'Lihat Profil' },
    { key: 'EDIT', label: 'Ubah Profil & Aturan' },
  ],
  USERS: [
    { key: 'VIEW', label: 'Lihat Pengguna' },
    { key: 'MANAGE', label: 'Kelola Akun & Peran' },
  ],
  AUDIT_LOGS: [{ key: 'VIEW', label: 'Lihat Audit Trail' }],
}

export interface RoleDefinitionDTO {
  id?: number
  code: string
  name: string
  description: string
  permissions: PermissionKey[]
  default_modules: ModuleKey[]
  module_actions?: ModuleActionMap
  is_system: boolean
  user_count?: number
}

export interface SessionUserDTO {
  id: number
  username: string
  full_name: string
  role: string
  role_label: string
  permissions: PermissionKey[]
  is_active: boolean
  allowed_modules: ModuleKey[]
  module_actions: ModuleActionMap
  using_default_password?: boolean
}

export const USER_ROLE_OPTIONS: {
  value: BuiltinUserRole
  label: string
  shortLabel: string
  description: string
}[] = [
  {
    value: 'ADMIN',
    label: 'Administrator Sistem',
    shortLabel: 'Admin',
    description: 'Akses penuh: kelola akun pengguna, audit trail, profil gudang, master data, & transaksi.',
  },
  {
    value: 'APJ',
    label: 'Apoteker Penanggung Jawab (APJ)',
    shortLabel: 'APJ',
    description: 'Audit trail, profil & aturan gudang, izin partner, aktif/nonaktif master, & persetujuan stok/retur.',
  },
  {
    value: 'KEPALA_GUDANG',
    label: 'Kepala Gudang',
    shortLabel: 'Kepala Gudang',
    description: 'Operasional gudang, master item/lokasi/kontak, pembatalan DO, flag expired, & retur.',
  },
  {
    value: 'STAFF_GUDANG',
    label: 'Staff Gudang',
    shortLabel: 'Staff Gudang',
    description: 'Operasional harian: PO, GRN, mutasi rak, permintaan barang, DO FEFO, & pengiriman.',
  },
]

export const ROLE_PERMISSIONS: Record<BuiltinUserRole, PermissionKey[]> = {
  ADMIN: [
    'MANAGE_USERS',
    'VIEW_AUDIT_LOG',
    'EDIT_WAREHOUSE_CONFIG',
    'MANAGE_LICENSES',
    'TOGGLE_MASTER_STATUS',
    'EDIT_MASTER_DATA',
    'APPROVE_STOCK_ACTION',
    'OPERATE_WAREHOUSE',
  ],
  APJ: [
    'VIEW_AUDIT_LOG',
    'EDIT_WAREHOUSE_CONFIG',
    'MANAGE_LICENSES',
    'TOGGLE_MASTER_STATUS',
    'EDIT_MASTER_DATA',
    'APPROVE_STOCK_ACTION',
    'OPERATE_WAREHOUSE',
  ],
  KEPALA_GUDANG: [
    'VIEW_AUDIT_LOG',
    'EDIT_MASTER_DATA',
    'APPROVE_STOCK_ACTION',
    'OPERATE_WAREHOUSE',
  ],
  STAFF_GUDANG: ['OPERATE_WAREHOUSE'],
}

export const BUILTIN_ROLE_DEFINITIONS: RoleDefinitionDTO[] = USER_ROLE_OPTIONS.map((r) => ({
  code: r.value,
  name: r.shortLabel,
  description: r.description,
  permissions: [...ROLE_PERMISSIONS[r.value]],
  default_modules: [...ROLE_DEFAULT_MODULES[r.value]],
  module_actions: deriveModuleActionsFromLegacy(
    r.value,
    ROLE_PERMISSIONS[r.value],
    ROLE_DEFAULT_MODULES[r.value]
  ),
  is_system: true,
}))

export function normalizeRoleCode(raw: string | null | undefined): string {
  return (raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^A-Z0-9_]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
}

export function isBuiltinUserRole(code: string): code is BuiltinUserRole {
  return (
    code === 'ADMIN' ||
    code === 'APJ' ||
    code === 'KEPALA_GUDANG' ||
    code === 'STAFF_GUDANG'
  )
}

export function normalizeUserRole(raw: string | null | undefined): string {
  return normalizeRoleCode(raw) || 'STAFF_GUDANG'
}

export function getUserRoleLabel(
  role: string | null | undefined,
  roles?: readonly Pick<RoleDefinitionDTO, 'code' | 'name'>[]
): string {
  const norm = normalizeUserRole(role)
  const dbMatch = roles?.find((r) => normalizeRoleCode(r.code) === norm)
  if (dbMatch?.name) return dbMatch.name
  const builtin = USER_ROLE_OPTIONS.find((r) => r.value === norm)
  if (builtin) return builtin.shortLabel
  return norm
    .split('_')
    .filter(Boolean)
    .map((w) => w[0] + w.slice(1).toLowerCase())
    .join(' ') || 'Staff Gudang'
}

export function hasRolePermission(role: string | null | undefined, perm: PermissionKey): boolean {
  const norm = normalizeUserRole(role)
  if (!isBuiltinUserRole(norm)) return false
  return ROLE_PERMISSIONS[norm].includes(perm)
}

export function hasUserPermission(
  user: Pick<SessionUserDTO, 'permissions'> | null | undefined,
  perm: PermissionKey
): boolean {
  if (!user) return false
  return user.permissions.includes(perm)
}

export function deriveModuleActionsFromLegacy(
  roleCode: string | null | undefined,
  permissions: readonly PermissionKey[],
  modules: readonly ModuleKey[]
): ModuleActionMap {
  const normRole = normalizeUserRole(roleCode)
  const permSet = new Set<PermissionKey>(permissions)
  const modSet = new Set<ModuleKey>(modules)
  const hasOp = permSet.has('OPERATE_WAREHOUSE')
  const hasApprove = permSet.has('APPROVE_STOCK_ACTION')
  const hasEditMaster = permSet.has('EDIT_MASTER_DATA')
  const hasToggle = permSet.has('TOGGLE_MASTER_STATUS')
  const hasLicense = permSet.has('MANAGE_LICENSES')
  const hasConfig = permSet.has('EDIT_WAREHOUSE_CONFIG')
  const hasUsers = normRole === 'ADMIN' && permSet.has('MANAGE_USERS')

  const result: ModuleActionMap = {}
  for (const mod of APP_MODULES) {
    if (!modSet.has(mod.key)) continue
    if (mod.key === 'USERS' && normRole !== 'ADMIN') continue
    const actions: ModuleActionKey[] = ['VIEW']
    switch (mod.key) {
      case 'PLANNING':
        if (hasOp) actions.push('CREATE')
        break
      case 'PURCHASE_ORDERS':
        if (hasOp) actions.push('CREATE', 'EDIT', 'CLOSE')
        if (hasApprove) actions.push('APPROVE')
        break
      case 'GOODS_RECEIPT':
      case 'SHIPMENT':
        if (hasOp) actions.push('CREATE')
        break
      case 'TRANSFERS':
        if (hasOp) actions.push('CREATE')
        if (hasApprove) actions.push('APPROVE')
        break
      case 'ITEM_REQUESTS':
        if (hasOp) actions.push('CREATE', 'EDIT', 'PROCESS')
        break
      case 'OUTBOUND':
        if (hasOp) actions.push('CREATE')
        if (hasApprove) actions.push('CANCEL')
        break
      case 'STOCK_OPNAME':
        if (hasOp) actions.push('CREATE')
        if (hasApprove) actions.push('APPROVE')
        if (hasConfig) actions.push('CONFIG')
        break
      case 'EXPIRY':
        if (hasApprove) actions.push('APPROVE')
        break
      case 'RETURNS_VENDOR':
      case 'RETURNS_CLINIC':
        if (hasApprove) actions.push('CREATE')
        break
      case 'IMPORT':
        if (hasEditMaster) actions.push('CREATE')
        break
      case 'MASTER':
        if (hasEditMaster) actions.push('CREATE', 'EDIT')
        if (hasToggle) actions.push('TOGGLE')
        break
      case 'CONTACTS':
        if (hasEditMaster) actions.push('CREATE', 'EDIT')
        if (hasToggle) actions.push('TOGGLE')
        if (hasLicense) actions.push('LICENSE')
        break
      case 'SETTINGS':
        if (hasConfig) actions.push('EDIT')
        break
      case 'USERS':
        if (hasUsers) actions.push('MANAGE')
        break
      default:
        break
    }
    result[mod.key] = actions
  }
  return result
}

export function sanitizeModuleActionsForRole(
  roleCode: string | null | undefined,
  rawMap: unknown,
  allowedModules?: readonly ModuleKey[]
): ModuleActionMap {
  const normRole = normalizeUserRole(roleCode)
  const modSet = allowedModules ? new Set<ModuleKey>(allowedModules) : null
  const input =
    rawMap && typeof rawMap === 'object' && !Array.isArray(rawMap)
      ? (rawMap as Record<string, unknown>)
      : {}

  const out: ModuleActionMap = {}
  for (const mod of APP_MODULES) {
    if (mod.key === 'USERS' && normRole !== 'ADMIN') continue
    if (modSet && !modSet.has(mod.key)) continue
    const defs = MODULE_ACTION_DEFS[mod.key] || [{ key: 'VIEW' as ModuleActionKey, label: 'Lihat' }]
    const validSet = new Set(defs.map((d) => d.key))
    const rawArr = input[mod.key]
    if (!Array.isArray(rawArr)) {
      if (modSet) out[mod.key] = ['VIEW']
      continue
    }
    const picked = new Set<ModuleActionKey>()
    for (const item of rawArr) {
      const k = String(item || '').trim().toUpperCase() as ModuleActionKey
      if (validSet.has(k)) picked.add(k)
    }
    if (picked.size > 0 || modSet) {
      picked.add('VIEW')
      out[mod.key] = defs.map((d) => d.key).filter((k) => picked.has(k))
    }
  }
  if (normRole === 'ADMIN' && (!modSet || modSet.has('USERS'))) {
    out.USERS = ['VIEW', 'MANAGE']
  }
  return out
}

export function parseModuleActionsRaw(raw: string | null | undefined): ModuleActionMap | null {
  if (!raw || !raw.trim()) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as ModuleActionMap
  } catch {
    return null
  }
}

export function resolveUserModuleActions(
  roleCode: string | null | undefined,
  userModuleActionsRaw: string | ModuleActionMap | null | undefined,
  roleModuleActions: ModuleActionMap | null | undefined,
  permissions: readonly PermissionKey[],
  resolvedModules: readonly ModuleKey[]
): ModuleActionMap {
  const normRole = normalizeUserRole(roleCode)
  const parsedUser =
    typeof userModuleActionsRaw === 'string'
      ? parseModuleActionsRaw(userModuleActionsRaw)
      : userModuleActionsRaw || null
  if (parsedUser && Object.keys(parsedUser).length > 0) {
    return sanitizeModuleActionsForRole(normRole, parsedUser, resolvedModules)
  }
  if (roleModuleActions && Object.keys(roleModuleActions).length > 0) {
    return sanitizeModuleActionsForRole(normRole, roleModuleActions, resolvedModules)
  }
  return deriveModuleActionsFromLegacy(normRole, permissions, resolvedModules)
}

export function deriveLegacyPermissionsFromModuleActions(
  roleCode: string,
  moduleActions: ModuleActionMap,
  basePermissions: readonly PermissionKey[] = []
): PermissionKey[] {
  const normRole = normalizeUserRole(roleCode)
  const perms = new Set<PermissionKey>(basePermissions)
  const has = (mod: ModuleKey, act: ModuleActionKey) =>
    Boolean(moduleActions[mod]?.includes(act))

  if (
    has('PLANNING', 'CREATE') ||
    has('PURCHASE_ORDERS', 'CREATE') ||
    has('PURCHASE_ORDERS', 'EDIT') ||
    has('PURCHASE_ORDERS', 'CLOSE') ||
    has('GOODS_RECEIPT', 'CREATE') ||
    has('TRANSFERS', 'CREATE') ||
    has('ITEM_REQUESTS', 'CREATE') ||
    has('ITEM_REQUESTS', 'EDIT') ||
    has('ITEM_REQUESTS', 'PROCESS') ||
    has('OUTBOUND', 'CREATE') ||
    has('SHIPMENT', 'CREATE') ||
    has('STOCK_OPNAME', 'CREATE')
  ) {
    perms.add('OPERATE_WAREHOUSE')
  }
  if (
    has('PURCHASE_ORDERS', 'APPROVE') ||
    has('TRANSFERS', 'APPROVE') ||
    has('OUTBOUND', 'CANCEL') ||
    has('STOCK_OPNAME', 'APPROVE') ||
    has('EXPIRY', 'APPROVE') ||
    has('RETURNS_VENDOR', 'CREATE') ||
    has('RETURNS_CLINIC', 'CREATE')
  ) {
    perms.add('APPROVE_STOCK_ACTION')
  }
  if (
    has('MASTER', 'CREATE') ||
    has('MASTER', 'EDIT') ||
    has('CONTACTS', 'CREATE') ||
    has('CONTACTS', 'EDIT') ||
    has('IMPORT', 'CREATE')
  ) {
    perms.add('EDIT_MASTER_DATA')
  }
  if (has('MASTER', 'TOGGLE') || has('CONTACTS', 'TOGGLE')) {
    perms.add('TOGGLE_MASTER_STATUS')
  }
  if (has('CONTACTS', 'LICENSE')) {
    perms.add('MANAGE_LICENSES')
  }
  if (has('SETTINGS', 'EDIT') || has('STOCK_OPNAME', 'CONFIG')) {
    perms.add('EDIT_WAREHOUSE_CONFIG')
  }
  if (has('AUDIT_LOGS', 'VIEW')) {
    perms.add('VIEW_AUDIT_LOG')
  }
  if (normRole === 'ADMIN') {
    perms.add('MANAGE_USERS')
  }
  return sanitizePermissionsForRole(normRole, Array.from(perms))
}

export function hasModuleAction(
  user: Pick<SessionUserDTO, 'role' | 'allowed_modules' | 'module_actions'> | null | undefined,
  moduleKey: ModuleKey,
  action: ModuleActionKey
): boolean {
  if (!user) return false
  if (!hasModuleAccess(user, moduleKey)) return false
  const actions = user.module_actions?.[moduleKey]
  if (!actions) return action === 'VIEW'
  return actions.includes(action)
}

export function countModuleActions(moduleActions: ModuleActionMap | null | undefined): number {
  if (!moduleActions) return 0
  return Object.values(moduleActions).reduce((sum, arr) => sum + (arr?.length || 0), 0)
}

export const DIVISION_ROLE_PRESETS: {
  code: string
  name: string
  description: string
  default_modules: ModuleKey[]
  module_actions: ModuleActionMap
}[] = [
  {
    code: 'SUPPLY_PLANNER',
    name: 'Supply Planner',
    description: 'Pantau DOI, proyeksi stok, dan buat Draft PO restock untuk Procurement.',
    default_modules: ['DASHBOARD', 'PLANNING', 'STOCK', 'REPORTS', 'PURCHASE_ORDERS'],
    module_actions: {
      DASHBOARD: ['VIEW'],
      PLANNING: ['VIEW', 'CREATE'],
      STOCK: ['VIEW'],
      REPORTS: ['VIEW'],
      PURCHASE_ORDERS: ['VIEW'],
    },
  },
  {
    code: 'PROCUREMENT',
    name: 'Procurement',
    description: 'Kelola PO, ETA, TOP, persetujuan Draft PO, dan data Vendor.',
    default_modules: ['DASHBOARD', 'PLANNING', 'PURCHASE_ORDERS', 'CONTACTS', 'REPORTS'],
    module_actions: {
      DASHBOARD: ['VIEW'],
      PLANNING: ['VIEW'],
      PURCHASE_ORDERS: ['VIEW', 'CREATE', 'EDIT', 'APPROVE', 'CLOSE'],
      CONTACTS: ['VIEW', 'CREATE', 'EDIT', 'LICENSE'],
      REPORTS: ['VIEW'],
    },
  },
  {
    code: 'DEMAND_ADMIN',
    name: 'Demand / CS Klinik',
    description: 'Input permintaan barang klinik, cek ATP, jadwal kirim, dan kelola kontak Customer.',
    default_modules: ['DASHBOARD', 'ITEM_REQUESTS', 'STOCK', 'CONTACTS', 'REPORTS'],
    module_actions: {
      DASHBOARD: ['VIEW'],
      ITEM_REQUESTS: ['VIEW', 'CREATE', 'EDIT'],
      STOCK: ['VIEW'],
      CONTACTS: ['VIEW', 'CREATE', 'EDIT'],
      REPORTS: ['VIEW'],
    },
  },
  {
    code: 'WAREHOUSE_OPERATOR',
    name: 'Operator Gudang',
    description: 'Penerimaan GRN, mutasi rak, proses DO, picking/packing, dan stok opname.',
    default_modules: ['DASHBOARD', 'GOODS_RECEIPT', 'TRANSFERS', 'ITEM_REQUESTS', 'OUTBOUND', 'STOCK', 'STOCK_OPNAME', 'EXPIRY'],
    module_actions: {
      DASHBOARD: ['VIEW'],
      GOODS_RECEIPT: ['VIEW', 'CREATE'],
      TRANSFERS: ['VIEW', 'CREATE'],
      ITEM_REQUESTS: ['VIEW', 'PROCESS'],
      OUTBOUND: ['VIEW', 'CREATE'],
      STOCK: ['VIEW'],
      STOCK_OPNAME: ['VIEW', 'CREATE'],
      EXPIRY: ['VIEW'],
    },
  },
  {
    code: 'LOGISTIC_OFFICER',
    name: 'Logistic & Ekspedisi',
    description: 'Proses pengiriman, cetak label koli & manifest kurir, dan konfirmasi terima (POD).',
    default_modules: ['DASHBOARD', 'OUTBOUND', 'SHIPMENT', 'CONTACTS', 'REPORTS'],
    module_actions: {
      DASHBOARD: ['VIEW'],
      OUTBOUND: ['VIEW'],
      SHIPMENT: ['VIEW', 'CREATE'],
      CONTACTS: ['VIEW'],
      REPORTS: ['VIEW'],
    },
  },
]

const VALID_PERMISSION_KEY_SET = new Set<string>(ALL_PERMISSION_KEYS)

export function isValidPermissionKey(raw: string): raw is PermissionKey {
  return VALID_PERMISSION_KEY_SET.has(raw)
}

export function sanitizePermissionsForRole(
  roleCode: string,
  permissions: readonly string[]
): PermissionKey[] {
  const normRole = normalizeUserRole(roleCode)
  const picked = new Set<PermissionKey>()
  for (const raw of permissions) {
    const key = String(raw || '').trim().toUpperCase()
    if (!isValidPermissionKey(key)) continue
    if (normRole !== 'ADMIN' && key === 'MANAGE_USERS') continue
    picked.add(key)
  }
  return ALL_PERMISSION_KEYS.filter((k) => picked.has(k))
}

export function parsePermissionsRaw(raw: string | null | undefined): PermissionKey[] {
  if (!raw || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const picked = new Set<PermissionKey>()
    for (const entry of parsed) {
      const key = typeof entry === 'string' ? entry.trim().toUpperCase() : ''
      if (isValidPermissionKey(key)) picked.add(key)
    }
    return ALL_PERMISSION_KEYS.filter((k) => picked.has(k))
  } catch {
    return []
  }
}

const VALID_MODULE_KEY_SET = new Set<string>(ALL_MODULE_KEYS)

export function isValidModuleKey(raw: string): raw is ModuleKey {
  return VALID_MODULE_KEY_SET.has(raw)
}

export function sanitizeModulesForRole(
  role: string | null | undefined,
  modules: readonly string[]
): ModuleKey[] {
  const normRole = normalizeUserRole(role)
  const picked = new Set<ModuleKey>()
  for (const raw of modules) {
    const key = String(raw || '').trim().toUpperCase()
    if (!isValidModuleKey(key)) continue
    if (normRole !== 'ADMIN' && key === 'USERS') continue
    picked.add(key)
  }
  return APP_MODULES.filter((m) => picked.has(m.key)).map((m) => m.key)
}

export function parseAllowedModulesRaw(raw: string | null | undefined): ModuleKey[] | null {
  if (!raw || !raw.trim()) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return null
    const picked = new Set<ModuleKey>()
    for (const entry of parsed) {
      const key = typeof entry === 'string' ? entry.trim().toUpperCase() : ''
      if (isValidModuleKey(key)) picked.add(key)
    }
    const ordered = APP_MODULES.filter((m) => picked.has(m.key)).map((m) => m.key)
    return ordered.length > 0 ? ordered : null
  } catch {
    return null
  }
}

export function resolveUserModules(
  role: string | null | undefined,
  allowedModulesRaw: string | readonly string[] | null | undefined,
  roleDefaultModules?: readonly ModuleKey[] | null
): ModuleKey[] {
  const normRole = normalizeUserRole(role)
  if (Array.isArray(allowedModulesRaw)) {
    const sanitized = sanitizeModulesForRole(normRole, allowedModulesRaw)
    if (sanitized.length > 0) return sanitized
  } else if (typeof allowedModulesRaw === 'string') {
    const parsed = parseAllowedModulesRaw(allowedModulesRaw)
    if (parsed) {
      const sanitized = sanitizeModulesForRole(normRole, parsed)
      if (sanitized.length > 0) return sanitized
    }
  }
  if (roleDefaultModules && roleDefaultModules.length > 0) {
    const sanitizedDefaults = sanitizeModulesForRole(normRole, roleDefaultModules)
    if (sanitizedDefaults.length > 0) return sanitizedDefaults
  }
  if (isBuiltinUserRole(normRole)) {
    return [...ROLE_DEFAULT_MODULES[normRole]]
  }
  return ['DASHBOARD']
}

export function isCustomModuleSet(
  role: string | null | undefined,
  modules: readonly ModuleKey[],
  roleDefaultModules?: readonly ModuleKey[] | null
): boolean {
  const normRole = normalizeUserRole(role)
  const sanitized = sanitizeModulesForRole(normRole, modules)
  const defaults =
    roleDefaultModules && roleDefaultModules.length > 0
      ? sanitizeModulesForRole(normRole, roleDefaultModules)
      : isBuiltinUserRole(normRole)
        ? ROLE_DEFAULT_MODULES[normRole]
        : (['DASHBOARD'] as ModuleKey[])
  if (sanitized.length !== defaults.length) return true
  return sanitized.some((key, idx) => key !== defaults[idx])
}

export function hasModuleAccess(
  user: Pick<SessionUserDTO, 'role' | 'allowed_modules'> | null | undefined,
  moduleKey: ModuleKey
): boolean {
  if (!user) return false
  if (moduleKey === 'USERS' && normalizeUserRole(user.role) !== 'ADMIN') return false
  return user.allowed_modules.includes(moduleKey)
}

export function getModuleDef(key: ModuleKey): AppModuleDef {
  return APP_MODULES.find((m) => m.key === key) || APP_MODULES[0]
}

export function getModuleLabel(key: ModuleKey): string {
  return getModuleDef(key).label
}

export function getDefaultLandingRoute(
  user: Pick<SessionUserDTO, 'role' | 'allowed_modules'> | null | undefined
): string {
  if (!user) return '/login'
  const firstAllowed = APP_MODULES.find((m) => hasModuleAccess(user, m.key))
  return firstAllowed ? firstAllowed.href : '/'
}

export function getUserInitials(fullName: string | null | undefined): string {
  const words = (fullName || '')
    .replace(/^(apt\.|dr\.|drs\.|ir\.)\s+/i, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 0) return 'WM'
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase()
}
