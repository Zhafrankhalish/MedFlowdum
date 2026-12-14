'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  LayoutDashboard,
  Upload,
  Package,
  ShoppingCart,
  PackageCheck,
  ArrowRightLeft,
  ClipboardList,
  Truck,
  Send,
  MapPin,
  BarChart3,
  Boxes,
  ClipboardCheck,
  TrendingUp,
  Users,
  RotateCcw,
  CornerUpLeft,
  CornerDownRight,
  Settings,
  Building2,
  AlertTriangle,
  ChevronDown,
  PanelLeftOpen,
  PanelLeftClose,
  UserCog,
  History,
  KeyRound,
  LogOut,
  CheckCircle2,
  AlertCircle,
  type LucideIcon,
} from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import {
  getDefaultLandingRoute,
  getUserInitials,
  getUserRoleLabel,
  hasModuleAccess,
  type ModuleKey,
  type SessionUserDTO,
} from '@/lib/auth-types'
import { changeOwnPassword } from '@/lib/auth-actions'

type NavLeaf = { icon: LucideIcon; label: string; href: string; moduleKey: ModuleKey }

const mainNavItemsBeforeShipment: NavLeaf[] = [
  { icon: LayoutDashboard, label: 'Dashboard', href: '/', moduleKey: 'DASHBOARD' },
  { icon: TrendingUp, label: 'Perencanaan Stok', href: '/planning', moduleKey: 'PLANNING' },
  { icon: ShoppingCart, label: 'Purchase Orders', href: '/purchase-orders', moduleKey: 'PURCHASE_ORDERS' },
  { icon: PackageCheck, label: 'Penerimaan Barang', href: '/goods-receipt', moduleKey: 'GOODS_RECEIPT' },
  { icon: Boxes, label: 'Stok Barang', href: '/stock', moduleKey: 'STOCK' },
  { icon: ArrowRightLeft, label: 'Mutasi Ruangan', href: '/transfers', moduleKey: 'TRANSFERS' },
  { icon: ClipboardList, label: 'Permintaan Barang', href: '/item-requests', moduleKey: 'ITEM_REQUESTS' },
  { icon: Truck, label: 'Pengeluaran', href: '/outbound', moduleKey: 'OUTBOUND' },
]

const shipmentItems: NavLeaf[] = [
  { icon: Send, label: 'Buat & Cetak Resi', href: '/shipment', moduleKey: 'SHIPMENT' },
  { icon: MapPin, label: 'Tracking & POD', href: '/tracking', moduleKey: 'SHIPMENT' },
]

const mainNavItemsAfterShipment: NavLeaf[] = [
  { icon: ClipboardCheck, label: 'Stok Opname & Cycle', href: '/stock-opname', moduleKey: 'STOCK_OPNAME' },
  { icon: AlertTriangle, label: 'Adjustment Stock', href: '/adjustment-stock', moduleKey: 'EXPIRY' },
  { icon: BarChart3, label: 'Laporan', href: '/reports', moduleKey: 'REPORTS' },
]

const returnItems: NavLeaf[] = [
  { icon: CornerUpLeft, label: 'Vendor (From WH)', href: '/returns/vendor', moduleKey: 'RETURNS_VENDOR' },
  { icon: CornerDownRight, label: 'Customer (To WH)', href: '/returns/clinic', moduleKey: 'RETURNS_CLINIC' },
]

const settingsItems: NavLeaf[] = [
  { icon: Upload, label: 'Import Data Awal', href: '/import', moduleKey: 'IMPORT' },
  { icon: Package, label: 'Master Item & Lokasi', href: '/master', moduleKey: 'MASTER' },
  { icon: Users, label: 'Kontak (Vendor & Customer)', href: '/contacts', moduleKey: 'CONTACTS' },
  { icon: Building2, label: 'Profil & Aturan Gudang', href: '/settings', moduleKey: 'SETTINGS' },
  { icon: UserCog, label: 'Manajemen Pengguna', href: '/users', moduleKey: 'USERS' },
  { icon: History, label: 'Audit Trail', href: '/audit-logs', moduleKey: 'AUDIT_LOGS' },
]

export default function Sidebar({
  collapsed = false,
  pinned = false,
  onTogglePin,
  onMouseEnter,
  onMouseLeave,
  onNavigate,
  currentUser = null,
}: {
  collapsed?: boolean
  pinned?: boolean
  onTogglePin?: () => void
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  onNavigate?: () => void
  currentUser?: SessionUserDTO | null
}) {
  const pathname = usePathname()
  const router = useRouter()
  const isActive = (href: string) =>
    pathname === href || (href !== '/' && pathname.startsWith(href))

  const visibleMainBefore = mainNavItemsBeforeShipment.filter(
    (item) => Boolean(currentUser && hasModuleAccess(currentUser, item.moduleKey))
  )
  const visibleShipmentItems = shipmentItems.filter(
    (item) => Boolean(currentUser && hasModuleAccess(currentUser, item.moduleKey))
  )
  const visibleMainAfter = mainNavItemsAfterShipment.filter(
    (item) => Boolean(currentUser && hasModuleAccess(currentUser, item.moduleKey))
  )
  const visibleReturnItems = returnItems.filter(
    (item) => Boolean(currentUser && hasModuleAccess(currentUser, item.moduleKey))
  )
  const visibleSettingsItems = settingsItems.filter(
    (item) => Boolean(currentUser && hasModuleAccess(currentUser, item.moduleKey))
  )
  const defaultLandingHref = getDefaultLandingRoute(currentUser)

  const shipmentChildActive = visibleShipmentItems.some((c) => isActive(c.href))
  const [shipmentOpen, setShipmentOpen] = useState<boolean>(false)
  const isShipmentExpanded = shipmentOpen

  const returnChildActive = visibleReturnItems.some((c) => isActive(c.href))
  const [returnOpen, setReturnOpen] = useState<boolean>(false)
  const isReturnExpanded = returnOpen

  const settingsChildActive = visibleSettingsItems.some((c) => isActive(c.href))
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false)
  const isSettingsExpanded = settingsOpen

  useEffect(() => {
    if (collapsed) {
      setShipmentOpen(false)
      setReturnOpen(false)
      setSettingsOpen(false)
    }
  }, [collapsed])

  // Account settings & Change Password modal state
  const [accountOpen, setAccountOpen] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [pwSaving, setPwSaving] = useState(false)
  const [pwError, setPwError] = useState<string | null>(null)
  const [pwSuccess, setPwSuccess] = useState<string | null>(null)
  const [loggingOut, setLoggingOut] = useState(false)

  const openAccountModal = () => {
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setPwError(null)
    setPwSuccess(null)
    setAccountOpen(true)
  }

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setPwSaving(true)
    setPwError(null)
    setPwSuccess(null)

    const res = await changeOwnPassword({
      current_password: currentPassword,
      new_password: newPassword,
      confirm_password: confirmPassword,
    })

    if (res.success) {
      setPwSuccess('Password berhasil diperbarui!')
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      router.refresh()
    } else {
      setPwError(res.error || 'Gagal mengganti password')
    }
    setPwSaving(false)
  }

  const handleLogout = async () => {
    setLoggingOut(true)
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
    } finally {
      setAccountOpen(false)
      router.push('/login')
      router.refresh()
      setLoggingOut(false)
    }
  }

  const displayName = currentUser?.full_name || 'Apoteker'
  const displayRole = currentUser
    ? currentUser.role_label || getUserRoleLabel(currentUser.role)
    : 'CDAKB Verified'
  const displayInitials = getUserInitials(displayName)

  return (
    <aside
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={`no-print flex flex-col h-screen flex-shrink-0 select-none overflow-hidden will-change-[width] transition-[width,background-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] border-r border-white/[0.06] bg-[var(--color-rail)] text-[var(--color-rail-ink)] ${
        collapsed ? 'w-[52px]' : 'w-[288px] max-w-[85vw]'
      }`}
    >
      {/* Top Header Slot (anchored left 36x36 icon so logo never teleports) */}
      <div className="h-[52px] px-[8px] flex items-center justify-between flex-shrink-0 overflow-hidden">
        <div className="flex items-center min-w-0 flex-1">
          {collapsed ? (
            <button
              type="button"
              onClick={onTogglePin}
              aria-label="Open sidebar"
              title="Open sidebar"
              className="group relative h-9 w-9 shrink-0 rounded-full flex items-center justify-center text-[#c4c7c5] hover:bg-[#e6e6e6]/[0.08] hover:text-white transition-colors"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo-mark-dark.png"
                alt="MedFlow WMS"
                className="h-7 w-7 object-contain transition-opacity duration-150 group-hover:opacity-0"
              />
              <PanelLeftOpen className="h-[18px] w-[18px] absolute opacity-0 transition-opacity duration-150 group-hover:opacity-100" />
            </button>
          ) : (
            <Link
              href={defaultLandingHref}
              onClick={onNavigate}
              className="flex items-center min-w-0 pr-2 rounded-full hover:bg-[#e6e6e6]/[0.06] transition-colors overflow-hidden"
            >
              <span className="h-9 w-9 shrink-0 flex items-center justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logo-mark-dark.png"
                  alt="MedFlow WMS"
                  className="h-7 w-7 object-contain"
                />
              </span>
              <span className="text-[14.5px] tracking-tight whitespace-nowrap truncate transition-opacity duration-150">
                <span className="font-bold text-white">MedFlow</span>{' '}
                <span className="font-normal text-[#E07A5F]">MedSupply</span>
              </span>
            </Link>
          )}
        </div>
        <button
          type="button"
          onClick={onTogglePin}
          tabIndex={collapsed ? -1 : 0}
          aria-label={pinned ? 'Unpin sidebar' : 'Pin sidebar'}
          title={pinned ? 'Close sidebar' : 'Keep sidebar open'}
          className={`h-9 w-9 rounded-full flex items-center justify-center flex-shrink-0 transition-[opacity,background-color,color] duration-150 ${
            collapsed
              ? 'opacity-0 pointer-events-none'
              : pinned
                ? 'opacity-100 bg-[#e6e6e6]/[0.12] text-white'
                : 'opacity-100 text-[#c4c7c5] hover:bg-[#e6e6e6]/[0.08] hover:text-white'
          }`}
        >
          <PanelLeftClose className="h-[18px] w-[18px]" />
        </button>
      </div>

      {/* Main Navigation List (unified 36px rows — zero unmount/remount, zero icon jump) */}
      <nav className="flex-1 px-[8px] pt-2 pb-2 space-y-0.5 overflow-y-auto overflow-x-hidden">
        {visibleMainBefore.map((item) => {
          const Icon = item.icon
          const active = isActive(item.href)

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              title={collapsed ? item.label : undefined}
              className={`flex items-center h-9 rounded-[var(--radius-ctrl)] overflow-hidden whitespace-nowrap transition-colors ${
                active
                  ? 'bg-[var(--color-rail-active)] text-white font-medium'
                  : 'text-[var(--color-rail-muted)] hover:bg-[var(--color-rail-hover)] hover:text-[var(--color-rail-ink)]'
              }`}
            >
              <span className="h-9 w-9 shrink-0 flex items-center justify-center">
                <Icon className="h-[18px] w-[18px]" />
              </span>
              <span
                className={`pr-3 text-[13.5px] truncate transition-opacity duration-150 ${
                  collapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'
                }`}
              >
                {item.label}
              </span>
            </Link>
          )
        })}

        {/* Collapsible "Pengiriman" Section (Buat & Cetak Resi + Tracking & POD) */}
        {visibleShipmentItems.length > 0 && (
          <div className="pt-0.5">
            <button
              type="button"
              onClick={() => setShipmentOpen((v) => !v)}
              title={collapsed ? 'Pengiriman' : undefined}
              className={`w-full flex items-center justify-between h-9 rounded-[var(--radius-ctrl)] text-[13.5px] font-medium transition-colors whitespace-nowrap overflow-hidden ${
                shipmentChildActive && !isShipmentExpanded
                  ? 'bg-[var(--color-rail-active)] text-white'
                  : 'text-[var(--color-rail-muted)] hover:bg-[var(--color-rail-hover)] hover:text-[var(--color-rail-ink)]'
              }`}
            >
              <span className="flex items-center min-w-0">
                <span className="h-9 w-9 shrink-0 flex items-center justify-center">
                  <Send className="h-[18px] w-[18px]" />
                </span>
                <span
                  className={`truncate transition-opacity duration-150 ${
                    collapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'
                  }`}
                >
                  Pengiriman
                </span>
              </span>
              <ChevronDown
                className={`h-4 w-4 mr-2.5 shrink-0 transition-[transform,opacity] duration-200 ${
                  collapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'
                } ${isShipmentExpanded ? 'rotate-180' : ''}`}
              />
            </button>
            <div
              className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                !collapsed && isShipmentExpanded
                  ? 'grid-rows-[1fr] opacity-100'
                  : 'grid-rows-[0fr] opacity-0 pointer-events-none'
              }`}
            >
              <div className="overflow-hidden space-y-0.5">
                {visibleShipmentItems.map((child) => {
                  const Icon = child.icon
                  const active = isActive(child.href)
                  return (
                    <Link
                      key={child.href}
                      href={child.href}
                      onClick={onNavigate}
                      className={`flex items-center h-9 pl-2 rounded-[var(--radius-ctrl)] overflow-hidden whitespace-nowrap transition-colors duration-150 ${
                        active
                          ? 'bg-[var(--color-rail-active)] text-white font-medium'
                          : 'text-[var(--color-rail-muted)] hover:bg-[var(--color-rail-hover)] hover:text-[var(--color-rail-ink)]'
                      }`}
                    >
                      <span className="h-9 w-9 shrink-0 flex items-center justify-center">
                        <Icon className="h-[17px] w-[17px]" />
                      </span>
                      <span className="pr-3 text-[13px] truncate">{child.label}</span>
                    </Link>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {visibleMainAfter.map((item) => {
          const Icon = item.icon
          const active = isActive(item.href)

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              title={collapsed ? item.label : undefined}
              className={`flex items-center h-9 rounded-[var(--radius-ctrl)] overflow-hidden whitespace-nowrap transition-colors ${
                active
                  ? 'bg-[var(--color-rail-active)] text-white font-medium'
                  : 'text-[var(--color-rail-muted)] hover:bg-[var(--color-rail-hover)] hover:text-[var(--color-rail-ink)]'
              }`}
            >
              <span className="h-9 w-9 shrink-0 flex items-center justify-center">
                <Icon className="h-[18px] w-[18px]" />
              </span>
              <span
                className={`pr-3 text-[13.5px] truncate transition-opacity duration-150 ${
                  collapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'
                }`}
              >
                {item.label}
              </span>
            </Link>
          )
        })}

        {/* Collapsible "Return" Section (Vendor From WH & Customer To WH) */}
        {visibleReturnItems.length > 0 && (
          <div className="pt-0.5">
            <button
              type="button"
              onClick={() => setReturnOpen((v) => !v)}
              title={collapsed ? 'Return' : undefined}
              className={`w-full flex items-center justify-between h-9 rounded-[var(--radius-ctrl)] text-[13.5px] font-medium transition-colors whitespace-nowrap overflow-hidden ${
                returnChildActive && !isReturnExpanded
                  ? 'bg-[var(--color-rail-active)] text-white'
                  : 'text-[var(--color-rail-muted)] hover:bg-[var(--color-rail-hover)] hover:text-[var(--color-rail-ink)]'
              }`}
            >
              <span className="flex items-center min-w-0">
                <span className="h-9 w-9 shrink-0 flex items-center justify-center">
                  <RotateCcw className="h-[18px] w-[18px]" />
                </span>
                <span
                  className={`truncate transition-opacity duration-150 ${
                    collapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'
                  }`}
                >
                  Return
                </span>
              </span>
              <ChevronDown
                className={`h-4 w-4 mr-2.5 shrink-0 transition-[transform,opacity] duration-200 ${
                  collapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'
                } ${isReturnExpanded ? 'rotate-180' : ''}`}
              />
            </button>
            <div
              className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                !collapsed && isReturnExpanded
                  ? 'grid-rows-[1fr] opacity-100'
                  : 'grid-rows-[0fr] opacity-0 pointer-events-none'
              }`}
            >
              <div className="overflow-hidden space-y-0.5">
                {visibleReturnItems.map((child) => {
                  const Icon = child.icon
                  const active = isActive(child.href)
                  return (
                    <Link
                      key={child.href}
                      href={child.href}
                      onClick={onNavigate}
                      className={`flex items-center h-9 pl-2 rounded-[var(--radius-ctrl)] overflow-hidden whitespace-nowrap transition-colors duration-150 ${
                        active
                          ? 'bg-[var(--color-rail-active)] text-white font-medium'
                          : 'text-[var(--color-rail-muted)] hover:bg-[var(--color-rail-hover)] hover:text-[var(--color-rail-ink)]'
                      }`}
                    >
                      <span className="h-9 w-9 shrink-0 flex items-center justify-center">
                        <Icon className="h-[17px] w-[17px]" />
                      </span>
                      <span className="pr-3 text-[13px] truncate">{child.label}</span>
                    </Link>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* Collapsible "Pengaturan" Section (unified parent icon visible when collapsed, sub-menus hidden) */}
        {visibleSettingsItems.length > 0 && (
          <div className="pt-0.5">
            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              title={collapsed ? 'Pengaturan' : undefined}
              className={`w-full flex items-center justify-between h-9 rounded-[var(--radius-ctrl)] text-[13.5px] font-medium transition-colors whitespace-nowrap overflow-hidden ${
                settingsChildActive && !isSettingsExpanded
                  ? 'bg-[var(--color-rail-active)] text-white'
                  : 'text-[var(--color-rail-muted)] hover:bg-[var(--color-rail-hover)] hover:text-[var(--color-rail-ink)]'
              }`}
            >
              <span className="flex items-center min-w-0">
                <span className="h-9 w-9 shrink-0 flex items-center justify-center">
                  <Settings className="h-[18px] w-[18px]" />
                </span>
                <span
                  className={`truncate transition-opacity duration-150 ${
                    collapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'
                  }`}
                >
                  Pengaturan
                </span>
              </span>
              <ChevronDown
                className={`h-4 w-4 mr-2.5 shrink-0 transition-[transform,opacity] duration-200 ${
                  collapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'
                } ${isSettingsExpanded ? 'rotate-180' : ''}`}
              />
            </button>
            <div
              className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                !collapsed && isSettingsExpanded
                  ? 'grid-rows-[1fr] opacity-100'
                  : 'grid-rows-[0fr] opacity-0 pointer-events-none'
              }`}
            >
              <div className="overflow-hidden space-y-0.5">
                {visibleSettingsItems.map((child) => {
                  const Icon = child.icon
                  const active = isActive(child.href)
                  return (
                    <Link
                      key={child.href}
                      href={child.href}
                      onClick={onNavigate}
                      className={`flex items-center h-9 pl-2 rounded-[var(--radius-ctrl)] overflow-hidden whitespace-nowrap transition-colors duration-150 ${
                        active
                          ? 'bg-[var(--color-rail-active)] text-white font-medium'
                          : 'text-[var(--color-rail-muted)] hover:bg-[var(--color-rail-hover)] hover:text-[var(--color-rail-ink)]'
                      }`}
                    >
                      <span className="h-9 w-9 shrink-0 flex items-center justify-center">
                        <Icon className="h-[17px] w-[17px]" />
                      </span>
                      <span className="pr-3 text-[13px] truncate">{child.label}</span>
                    </Link>
                  )
                })}
              </div>
            </div>
          </div>
        )}
      </nav>

      {/* Bottom Footer: anchored 36x36 avatar + smooth fade */}
      <div className="px-[8px] py-2.5 flex flex-col gap-1 flex-shrink-0 overflow-hidden">

        <div className="flex items-center justify-between h-9 rounded-[var(--radius-ctrl)] hover:bg-[var(--color-rail-hover)] transition-colors overflow-hidden">
          <button
            type="button"
            onClick={openAccountModal}
            title={`${displayName} (${displayRole}) — Pengaturan Akun & Ganti Password`}
            className="flex items-center min-w-0 flex-1 text-left"
          >
            <span className="h-9 w-9 shrink-0 flex items-center justify-center">
              <span className="h-7 w-7 rounded-full bg-[var(--color-coral)] text-white text-xs font-semibold flex items-center justify-center">
                {displayInitials}
              </span>
            </span>
            <span
              className={`min-w-0 pr-2 transition-opacity duration-150 ${
                collapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'
              }`}
            >
              <span className="block text-[13px] font-medium text-[#e3e3e3] leading-tight truncate">
                {displayName}
              </span>
              <span className="block text-[11px] text-[#c4c7c5] leading-tight truncate">
                {displayRole}
              </span>
            </span>
          </button>
          <button
            id="account-settings-btn"
            type="button"
            tabIndex={collapsed ? -1 : 0}
            onClick={openAccountModal}
            aria-label="Pengaturan Akun & Ganti Password"
            title="Pengaturan Akun & Ganti Password"
            className={`h-8 w-8 mr-0.5 rounded-full flex items-center justify-center text-[#c4c7c5] hover:bg-[#e6e6e6]/[0.08] hover:text-white transition-[opacity,background-color,color] duration-150 flex-shrink-0 ${
              collapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'
            }`}
          >
            <KeyRound className="h-4 w-4 text-[var(--color-coral)]" />
          </button>
        </div>
      </div>

      {/* Modal Pengaturan Akun, Ganti Password & Logout */}
      <Dialog open={accountOpen} onOpenChange={setAccountOpen}>
        <DialogContent className="max-w-md" onClose={() => setAccountOpen(false)}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <KeyRound className="h-4 w-4 text-[var(--color-coral)]" />
              Pengaturan Akun &amp; Ganti Password
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-1">
            <div className="rounded-[var(--radius-ctrl)] border border-[var(--color-rule)] bg-[var(--color-paper-2)] p-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-9 w-9 rounded-full bg-[var(--color-coral)] text-white text-xs font-bold flex items-center justify-center flex-shrink-0">
                  {displayInitials}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 truncate">{displayName}</div>
                  <div className="text-xs text-slate-500 font-mono truncate">
                    @{currentUser?.username || 'user'}
                  </div>
                </div>
              </div>
              <Badge variant="outline" className="text-[11px] shrink-0">
                {displayRole}
              </Badge>
            </div>

            {pwSuccess && (
              <div className="p-2.5 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md text-xs flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>{pwSuccess}</span>
              </div>
            )}

            {pwError && (
              <div className="p-2.5 bg-rose-50 text-rose-800 border border-rose-200 rounded-md text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
                <span>{pwError}</span>
              </div>
            )}

            <form onSubmit={handleChangePassword} className="space-y-3">
              <div>
                <Label htmlFor="current_password" className="text-xs">
                  Password Saat Ini
                </Label>
                <Input
                  id="current_password"
                  type="password"
                  required
                  autoComplete="current-password"
                  placeholder="Masukkan password saat ini"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="new_password" className="text-xs">
                  Password Baru
                </Label>
                <Input
                  id="new_password"
                  type="password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  placeholder="Minimal 6 karakter"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="confirm_password" className="text-xs">
                  Konfirmasi Password Baru
                </Label>
                <Input
                  id="confirm_password"
                  type="password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  placeholder="Ulangi password baru"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>

              <DialogFooter className="pt-2 flex items-center justify-between gap-2 sm:justify-between">
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={handleLogout}
                  disabled={loggingOut}
                  className="gap-1.5"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  {loggingOut ? 'Keluar...' : 'Keluar / Logout'}
                </Button>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setAccountOpen(false)}
                  >
                    Tutup
                  </Button>
                  <Button type="submit" size="sm" disabled={pwSaving}>
                    {pwSaving ? 'Menyimpan...' : 'Ganti Password'}
                  </Button>
                </div>
              </DialogFooter>
            </form>
          </div>
        </DialogContent>
      </Dialog>
    </aside>
  )
}
