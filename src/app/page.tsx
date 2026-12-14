import Link from 'next/link'
import { prisma } from '@/lib/prisma'
import { getWarehouseConfig, getOpnameScheduleStatus, getStockFlowSummary } from '@/lib/actions'
import { requirePageModule } from '@/lib/auth'
import { evaluateLicenseStatus, getLicenseTypeLabel } from '@/lib/cdob-types'
import ModuleAccessDenied from '@/components/module-access-denied'
import DashboardWatchlist from '@/components/dashboard-watchlist'
import DashboardStockFlow, { type DailyTrendPoint } from '@/components/dashboard-stock-flow'
import DashboardRiskPanel from '@/components/dashboard-risk-panel'
import DashboardLicenseAlerts, { type LicenseAlertRowDTO } from '@/components/dashboard-license-alerts'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import {
  Package,
  ShoppingCart,
  AlertTriangle,
  CheckSquare,
  Truck,
  ClipboardCheck,
  ShieldAlert,
  ArrowRight,
  Layers,
} from 'lucide-react'
import { format } from 'date-fns'

export const dynamic = 'force-dynamic'

async function getLicenseAlertsData(warehouseConfig: Awaited<ReturnType<typeof getWarehouseConfig>>) {
  const contacts = await prisma.contact.findMany({
    where: { is_active: true, type: { in: ['SUPPLIER', 'CUSTOMER'] } },
    select: {
      id: true,
      type: true,
      contact_code: true,
      name: true,
      licenses: {
        select: {
          id: true,
          license_type: true,
          license_number: true,
          expiry_date: true,
          renewal_status: true,
          grace_until: true,
        },
        orderBy: { expiry_date: 'asc' },
      },
    },
    orderBy: { name: 'asc' },
  })

  const alerts: LicenseAlertRowDTO[] = []

  const ownChecks: { id: string; label: string; number: string; expiry: string | null }[] = [
    { id: 'own-pbf', label: 'Izin Cabang PBF', number: warehouseConfig.izin_pbf || '-', expiry: warehouseConfig.izin_pbf_expiry },
    { id: 'own-pak', label: 'Izin Cabang PAK', number: warehouseConfig.izin_pak || '-', expiry: warehouseConfig.izin_pak_expiry },
    ...(warehouseConfig.cdob_ccp_active !== false
      ? [{ id: 'own-ccp', label: 'No. Sertifikasi CDOB CCP', number: warehouseConfig.cdob_ccp || '-', expiry: warehouseConfig.cdob_ccp_expiry }]
      : []),
    { id: 'own-lain', label: 'No. Sertifikasi CDOB', number: warehouseConfig.cdob_lainnya || '-', expiry: warehouseConfig.cdob_lainnya_expiry },
    ...(warehouseConfig.cdakb_active !== false
      ? [{ id: 'own-cdakb', label: 'No. Sertifikasi CDAKB', number: warehouseConfig.cdakb_number || '-', expiry: warehouseConfig.cdakb_expiry }]
      : []),
    { id: 'own-stra', label: 'STRA APJ', number: warehouseConfig.apj_stra || '-', expiry: warehouseConfig.apj_stra_expiry },
    { id: 'own-sipa', label: 'SIPA APJ', number: warehouseConfig.apj_sipa || '-', expiry: warehouseConfig.apj_sipa_expiry },
    { id: 'own-pjt-sipa', label: 'SIPA PJT Alkes', number: warehouseConfig.pjt_alkes_sip || '-', expiry: warehouseConfig.pjt_alkes_sipa_expiry },
  ]

  for (const own of ownChecks) {
    if (!own.expiry) continue
    const res = evaluateLicenseStatus(own.expiry, warehouseConfig.license_alert_days)
    if (res.status !== 'VALID') {
      alerts.push({
        id: own.id,
        scope: 'GUDANG',
        owner: warehouseConfig.company_name,
        label: own.label,
        number: own.number,
        expiryDate: own.expiry,
        status: res.status === 'EXPIRED' ? 'EXPIRED' : 'EXPIRING_SOON',
        daysLeft: res.daysLeft,
        href: '/settings',
      })
    }
  }

  for (const c of contacts) {
    // Only evaluate latest license per license_type (consistent with assertPartnerLicensesValid)
    const latestByType = new Map<string, (typeof c.licenses)[number]>()
    for (const lic of c.licenses) {
      const prev = latestByType.get(lic.license_type)
      if (!prev || lic.expiry_date.getTime() >= prev.expiry_date.getTime()) {
        latestByType.set(lic.license_type, lic)
      }
    }
    for (const lic of latestByType.values()) {
      const res = evaluateLicenseStatus(lic.expiry_date, warehouseConfig.license_alert_days, undefined, {
        renewal_status: lic.renewal_status,
        grace_until: lic.grace_until,
      })
      if (res.status !== 'VALID') {
        alerts.push({
          id: `lic-${lic.id}`,
          scope: c.type === 'SUPPLIER' ? 'VENDOR' : 'CUSTOMER',
          owner: `${c.contact_code} — ${c.name}`,
          label: getLicenseTypeLabel(lic.license_type),
          number: lic.license_number,
          expiryDate: lic.expiry_date.toISOString(),
          status: res.status === 'EXPIRED' ? 'EXPIRED' : 'EXPIRING_SOON',
          daysLeft: res.daysLeft,
          href: `/contacts?openLicense=${c.id}`,
        })
      }
    }
  }

  alerts.sort((a, b) => a.daysLeft - b.daysLeft)
  return alerts
}

async function getDashboardData() {
  const today = new Date()
  const warehouseConfig = await getWarehouseConfig()
  const alertWindowDays = Math.max(180, warehouseConfig.min_ed_months_outbound * 30)
  const expiryHorizonDate = new Date(today)
  expiryHorizonDate.setDate(today.getDate() + alertWindowDays)

  const sevenDaysAgo = new Date(today)
  sevenDaysAgo.setDate(today.getDate() - 6)
  sevenDaysAgo.setHours(0, 0, 0, 0)

  const defaultFlowFrom = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`
  const defaultFlowTo = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
    today.getDate()
  ).padStart(2, '0')}`

  const [
    totalSKU,
    totalPhysicalStock,
    pendingApprovalPOs,
    openPOs,
    partialPOs,
    openItemRequests,
    pendingTransfers,
    pickingDOs,
    packedDOs,
    inTransitShipments,
    openDiscrepancies,
    pendingApjDiscrepancies,
    quarantineBatchesCount,
    quarantineBatchesRaw,
    expiryAlerts,
    masterItems,
    batchPhysicalByItem,
    batchSalableByItem,
    stockFlowSummary,
    outbound7dByItem,
    recentMovements7d,
    openPoLines,
    opnameSchedule,
    licenseAlerts,
  ] = await Promise.all([
    prisma.masterItem.count({ where: { is_active: true } }),
    prisma.inventoryBatch.aggregate({ _sum: { qty_physical: true } }),
    // Split POs accurately: PENDING_APPROVAL vs APPROVED OPEN/PARTIAL (exclude REJECTED)
    prisma.purchaseOrder.count({
      where: { approval_status: 'PENDING_APPROVAL', status: { not: 'CLOSED' } },
    }),
    prisma.purchaseOrder.count({
      where: { status: 'OPEN', approval_status: 'APPROVED' },
    }),
    prisma.purchaseOrder.count({
      where: { status: 'PARTIAL', approval_status: { notIn: ['PENDING_APPROVAL', 'REJECTED'] } },
    }),
    prisma.itemRequest.count({ where: { status: 'OPEN' } }),
    prisma.stockTransfer.count({ where: { status: 'PENDING_APPROVAL' } }),
    // Split DOs accurately: ALLOCATED/PICKING (warehouse picking) vs PACKED (ready for shipment)
    prisma.outboundOrder.count({ where: { status: { in: ['ALLOCATED', 'PICKING'] } } }),
    prisma.outboundOrder.count({ where: { status: 'PACKED' } }),
    // Tracking & Delivery Discrepancy visibility
    prisma.shipment.count({ where: { status: 'SHIPPED' } }),
    prisma.deliveryDiscrepancy.count({ where: { status: 'OPEN' } }),
    prisma.deliveryDiscrepancy.count({ where: { status: 'PENDING_APJ' } }),
    prisma.inventoryBatch.count({
      where: {
        qty_physical: { gt: 0 },
        location: { is_salable: false },
      },
    }),
    prisma.inventoryBatch.findMany({
      where: {
        qty_physical: { gt: 0 },
        location: { is_salable: false },
      },
      include: {
        item: { select: { item_code: true, item_name: true, uom: true } },
        location: { select: { bin_code: true, zone_name: true, is_dedicated_outbound: true } },
      },
      orderBy: { expired_date: 'asc' },
      take: 100,
    }),
    prisma.inventoryBatch.findMany({
      where: {
        expired_date: { lte: expiryHorizonDate },
        qty_physical: { gt: 0 },
      },
      include: {
        item: { select: { item_code: true, item_name: true, uom: true } },
        location: { select: { bin_code: true, zone_name: true, is_salable: true, is_dedicated_outbound: true } },
      },
      orderBy: { expired_date: 'asc' },
      take: 250,
    }),
    prisma.masterItem.findMany({
      where: { is_active: true },
      select: {
        id: true,
        item_code: true,
        item_name: true,
        uom: true,
        drug_class: true,
        min_stock: true,
        sale_price: true,
      },
      orderBy: { item_code: 'asc' },
    }),
    prisma.inventoryBatch.groupBy({
      by: ['item_id'],
      where: { qty_physical: { gt: 0 } },
      _sum: { qty_physical: true, qty_reserved: true },
    }),
    prisma.inventoryBatch.groupBy({
      by: ['item_id'],
      where: {
        qty_available: { gt: 0 },
        location: { is_salable: true },
      },
      _sum: { qty_available: true },
    }),
    getStockFlowSummary(defaultFlowFrom, defaultFlowTo),
    prisma.stockMovement.groupBy({
      by: ['item_id'],
      where: {
        movement_type: 'OUTBOUND_SHIPPED',
        createdAt: { gte: sevenDaysAgo },
      },
      _sum: { qty_change: true },
    }),
    prisma.stockMovement.findMany({
      where: {
        movement_type: { in: ['INBOUND', 'OUTBOUND_SHIPPED'] },
        createdAt: { gte: sevenDaysAgo },
      },
      select: { movement_type: true, qty_change: true, createdAt: true },
    }),
    prisma.purchaseOrderItem.findMany({
      where: {
        po: {
          status: { in: ['OPEN', 'PARTIAL'] },
          approval_status: { notIn: ['PENDING_APPROVAL', 'REJECTED'] },
        },
      },
      select: { item_id: true, qty_ordered: true, qty_received: true },
    }),
    getOpnameScheduleStatus(),
    getLicenseAlertsData(warehouseConfig),
  ])

  // Build 7-day trend buckets (oldest -> today)
  const trendMap = new Map<string, DailyTrendPoint>()
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today)
    d.setDate(today.getDate() - i)
    const key = format(d, 'yyyy-MM-dd')
    trendMap.set(key, {
      date: key,
      label: format(d, 'dd/MM'),
      inbound: 0,
      outbound: 0,
    })
  }
  for (const mv of recentMovements7d) {
    const key = format(mv.createdAt, 'yyyy-MM-dd')
    const bucket = trendMap.get(key)
    if (!bucket) continue
    const qty = Math.abs(mv.qty_change)
    if (mv.movement_type === 'OUTBOUND_SHIPPED') {
      bucket.outbound += qty
    } else {
      bucket.inbound += qty
    }
  }
  const dailyTrend = Array.from(trendMap.values())

  const onOrderMap = new Map<number, number>()
  for (const line of openPoLines) {
    const rem = Math.max(0, line.qty_ordered - line.qty_received)
    if (rem > 0) {
      onOrderMap.set(line.item_id, (onOrderMap.get(line.item_id) || 0) + rem)
    }
  }

  const out7dMap = new Map<number, number>()
  for (const mv of outbound7dByItem) {
    out7dMap.set(mv.item_id, Math.abs(mv._sum.qty_change ?? 0))
  }

  const physicalMap = new Map<number, { physical: number; reserved: number }>()
  for (const row of batchPhysicalByItem) {
    physicalMap.set(row.item_id, {
      physical: row._sum.qty_physical ?? 0,
      reserved: row._sum.qty_reserved ?? 0,
    })
  }

  const salableAvailMap = new Map<number, number>()
  for (const row of batchSalableByItem) {
    salableAvailMap.set(row.item_id, row._sum.qty_available ?? 0)
  }

  const itemWatchlist = masterItems.map((item) => {
    const sums = physicalMap.get(item.id)
    const physical = sums?.physical ?? 0
    const reserved = sums?.reserved ?? 0
    const salableAvailable = salableAvailMap.get(item.id) ?? 0
    return {
      item_code: item.item_code,
      item_name: item.item_name,
      uom: item.uom,
      drug_class: item.drug_class,
      min_stock: item.min_stock,
      sale_price: item.sale_price,
      physical,
      reserved,
      total_available: salableAvailable,
      valuation: physical * item.sale_price,
      out_7d: out7dMap.get(item.id) || 0,
      on_order: onOrderMap.get(item.id) || 0,
    }
  })

  const lowStockItems = itemWatchlist.filter((item) => item.total_available === 0)
  const totalValuation = itemWatchlist.reduce((s, i) => s + i.valuation, 0)

  const quarantineBatches = quarantineBatchesRaw.map((b) => ({
    id: b.id,
    item_code: b.item.item_code,
    item_name: b.item.item_name,
    uom: b.item.uom,
    batch_number: b.batch_number,
    bin_code: b.location.bin_code,
    zone_name: b.location.zone_name,
    is_dedicated_outbound: b.location.is_dedicated_outbound,
    qty_physical: b.qty_physical,
    expired_date: format(b.expired_date, 'dd MMM yyyy'),
  }))

  return {
    totalSKU,
    totalPhysicalStock: totalPhysicalStock._sum.qty_physical ?? 0,
    pendingApprovalPOs,
    openPOs,
    partialPOs,
    openItemRequests,
    pendingTransfers,
    pickingDOs,
    packedDOs,
    inTransitShipments,
    openDiscrepancies,
    pendingApjDiscrepancies,
    quarantineBatchesCount,
    quarantineBatches,
    expiryAlerts,
    lowStockItems,
    itemWatchlist,
    totalValuation,
    totalInboundQty: stockFlowSummary.inboundQty,
    totalOutboundQty: stockFlowSummary.outboundQty,
    requestedQty: stockFlowSummary.requestedQty,
    fulfilledQty: stockFlowSummary.fulfilledQty,
    rejectedQty: stockFlowSummary.rejectedQty,
    fulfillmentPct: stockFlowSummary.fulfillmentPct,
    dailyTrend,
    defaultFlowFrom,
    defaultFlowTo,
    today,
    opnameSchedule,
    licenseAlerts,
    licenseAlertDays: warehouseConfig.license_alert_days,
  }
}

function getExpiryBadge(expiredDate: Date, today: Date) {
  const daysLeft = Math.ceil((expiredDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
  if (daysLeft <= 0) return { label: 'EXPIRED', variant: 'destructive' as const, daysLeft }
  if (daysLeft <= 30) return { label: `${daysLeft}d`, variant: 'destructive' as const, daysLeft }
  if (daysLeft <= 90) return { label: `${daysLeft}d`, variant: 'warning' as const, daysLeft }
  return { label: `${daysLeft}d`, variant: 'outline' as const, daysLeft }
}

interface ActionQueueItem {
  key: string
  href: string
  title: string
  subtitle: string
  count: number
  unitLabel: string
  badgeVariant: 'destructive' | 'warning' | 'default' | 'secondary' | 'success'
  category: 'APPROVAL' | 'OPERATIONAL'
}

export default async function DashboardPage() {
  const access = await requirePageModule('DASHBOARD')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="DASHBOARD" user={access.user} />
  }

  const data = await getDashboardData()
  const userRole = access.user?.role || 'STAFF_GUDANG'
  const isApprovalRole = userRole === 'ADMIN' || userRole === 'APJ'

  const expiredLicensesCount = data.licenseAlerts.filter((a) => a.status === 'EXPIRED').length
  const overdueCycleSlots = data.opnameSchedule.cycle_count_enabled
    ? data.opnameSchedule.today_slots.filter((s) => s.status === 'OVERDUE').length
    : 0
  const totalDiscrepancies = data.openDiscrepancies + data.pendingApjDiscrepancies
  const hasUrgentAlerts =
    expiredLicensesCount > 0 ||
    data.opnameSchedule.is_periodic_overdue ||
    overdueCycleSlots > 0 ||
    totalDiscrepancies > 0

  const allTasks: ActionQueueItem[] = [
    {
      key: 'po-approval',
      href: '/purchase-orders',
      title: 'PO Menunggu Approval',
      subtitle: 'Purchase Order baru menunggu persetujuan APJ / Admin sebelum cetak SP & GRN',
      count: data.pendingApprovalPOs,
      unitLabel: 'PO',
      badgeVariant: data.pendingApprovalPOs > 0 ? 'warning' : 'secondary',
      category: 'APPROVAL',
    },
    {
      key: 'transfer-approval',
      href: '/transfers',
      title: 'Approval Mutasi Ruangan',
      subtitle: 'Pengajuan mutasi antar rak / rilis karantina menunggu persetujuan',
      count: data.pendingTransfers,
      unitLabel: 'Mutasi',
      badgeVariant: data.pendingTransfers > 0 ? 'warning' : 'secondary',
      category: 'APPROVAL',
    },
    {
      key: 'discrepancy',
      href: '/tracking',
      title: 'Selisih Pengiriman & POD',
      subtitle:
        data.pendingApjDiscrepancies > 0
          ? `${data.pendingApjDiscrepancies} menunggu approval APJ · ${data.openDiscrepancies} kasus OPEN`
          : 'Pantau pengiriman in-transit & tindak lanjut selisih barang di outlet',
      count: totalDiscrepancies,
      unitLabel: 'Kasus',
      badgeVariant: totalDiscrepancies > 0 ? 'destructive' : 'secondary',
      category: 'APPROVAL',
    },
    {
      key: 'item-requests',
      href: '/item-requests',
      title: 'Permintaan Barang (Menunggu DO)',
      subtitle: 'Permintaan berstatus OPEN menunggu alokasi FEFO & pembuatan DO',
      count: data.openItemRequests,
      unitLabel: 'Request',
      badgeVariant: data.openItemRequests > 0 ? 'warning' : 'secondary',
      category: 'OPERATIONAL',
    },
    {
      key: 'picking-do',
      href: '/outbound',
      title: 'Picking & Packing DO',
      subtitle: 'DO berstatus ALLOCATED / PICKING yang perlu diselesaikan di gudang',
      count: data.pickingDOs,
      unitLabel: 'DO',
      badgeVariant: data.pickingDOs > 0 ? 'warning' : 'secondary',
      category: 'OPERATIONAL',
    },
    {
      key: 'packed-shipment',
      href: '/shipment',
      title: 'Siap Serah Terima Kurir (PACKED)',
      subtitle: 'DO sudah di-pack, siap buat Surat Jalan & input resi pengiriman',
      count: data.packedDOs,
      unitLabel: 'DO',
      badgeVariant: data.packedDOs > 0 ? 'default' : 'secondary',
      category: 'OPERATIONAL',
    },
    {
      key: 'grn-awaiting',
      href: '/goods-receipt',
      title: 'Penerimaan PO (Awaiting GRN)',
      subtitle: 'PO sudah Approved (OPEN / PARTIAL) menunggu penerimaan fisik dari vendor',
      count: data.openPOs + data.partialPOs,
      unitLabel: 'PO',
      badgeVariant: data.openPOs + data.partialPOs > 0 ? 'warning' : 'secondary',
      category: 'OPERATIONAL',
    },
    {
      key: 'qc-quarantine',
      href: '/transfers',
      title: 'Rilis QC Karantina / Non-Salable',
      subtitle: 'Batch di rak non-salable menunggu mutasi ke rak salable',
      count: data.quarantineBatchesCount,
      unitLabel: 'Batch',
      badgeVariant: data.quarantineBatchesCount > 0 ? 'warning' : 'secondary',
      category: 'OPERATIONAL',
    },
  ]

  // Role-aware sorting: APJ/ADMIN sees APPROVAL tasks first; Warehouse staff sees OPERATIONAL tasks first
  const orderedTasks = [...allTasks].sort((a, b) => {
    const aPri = isApprovalRole ? (a.category === 'APPROVAL' ? 0 : 1) : a.category === 'OPERATIONAL' ? 0 : 1
    const bPri = isApprovalRole ? (b.category === 'APPROVAL' ? 0 : 1) : b.category === 'OPERATIONAL' ? 0 : 1
    return aPri - bPri
  })

  const totalPendingApprovals = data.pendingApprovalPOs + data.pendingTransfers + data.pendingApjDiscrepancies

  return (
    <div className="p-6 space-y-5 max-w-7xl mx-auto">
      {/* Header + Quick Actions */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-[var(--color-ink)]">
              Dashboard WMS
            </h1>
            <Badge variant={isApprovalRole ? 'default' : 'outline'} className="text-[11px]">
              {isApprovalRole
                ? userRole === 'APJ'
                  ? 'Fokus APJ & Compliance'
                  : 'Fokus Admin & Approval'
                : 'Fokus Operasional Gudang'}
            </Badge>
          </div>
          <p className="text-sm text-[var(--color-muted)] mt-0.5">
            {format(data.today, 'EEEE, dd MMMM yyyy')}
            {isApprovalRole && totalPendingApprovals > 0
              ? ` · ${totalPendingApprovals} antrean approval aktif`
              : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Link
            href="/goods-receipt"
            className="rounded-[var(--radius-ctrl)] border border-[var(--color-rule-strong)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-surface-hover)] transition-colors"
          >
            + Terima GRN
          </Link>
          <Link
            href="/item-requests"
            className="rounded-[var(--radius-ctrl)] border border-[var(--color-rule-strong)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-surface-hover)] transition-colors"
          >
            Permintaan
          </Link>
          <Link
            href="/outbound"
            className="rounded-[var(--radius-ctrl)] border border-[var(--color-rule-strong)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-surface-hover)] transition-colors"
          >
            Picking DO
          </Link>
          <Link
            href="/shipment"
            className="rounded-[var(--radius-ctrl)] bg-[var(--color-accent)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-accent-ink)] hover:opacity-90 transition-opacity"
          >
            Shipment
          </Link>
        </div>
      </div>

      {/* TIER 1 — Urgent Banner Strip (auto-hidden when all clear) */}
      {hasUrgentAlerts && (
        <div className="rounded-[var(--radius-panel)] border border-[var(--color-bad-border)] bg-[var(--color-bad-bg)] px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--color-bad-ink)] shrink-0">
            <AlertTriangle className="h-4 w-4" />
            Perhatian Kritis:
          </div>
          <div className="flex flex-wrap items-center gap-2 flex-1">
            {expiredLicensesCount > 0 && (
              <Link
                href="#license-alerts"
                className="inline-flex items-center gap-1 rounded-full bg-[var(--color-surface)] border border-[var(--color-bad-border)] px-2.5 py-0.5 font-medium text-[var(--color-bad-ink)] hover:underline"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                {expiredLicensesCount} Izin CDOB Kadaluarsa
              </Link>
            )}
            {(data.opnameSchedule.is_periodic_overdue || overdueCycleSlots > 0) && (
              <Link
                href="/stock-opname"
                className="inline-flex items-center gap-1 rounded-full bg-[var(--color-surface)] border border-[var(--color-bad-border)] px-2.5 py-0.5 font-medium text-[var(--color-bad-ink)] hover:underline"
              >
                <ClipboardCheck className="h-3.5 w-3.5" />
                {data.opnameSchedule.is_periodic_overdue
                  ? `Opname Berkala Terlambat ${Math.abs(data.opnameSchedule.days_until_due ?? 0)}h`
                  : `${overdueCycleSlots} Cycle Count Terlewat`}
              </Link>
            )}
            {totalDiscrepancies > 0 && (
              <Link
                href="/tracking"
                className="inline-flex items-center gap-1 rounded-full bg-[var(--color-surface)] border border-[var(--color-bad-border)] px-2.5 py-0.5 font-medium text-[var(--color-bad-ink)] hover:underline"
              >
                <Truck className="h-3.5 w-3.5" />
                {totalDiscrepancies} Selisih Pengiriman
                {data.pendingApjDiscrepancies > 0 ? ` (${data.pendingApjDiscrepancies} APJ)` : ''}
              </Link>
            )}
          </div>
        </div>
      )}

      {/* TIER 2 — 4 Clickable Executive KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Link href="/stock" className="group block">
          <Card className="h-full transition-all group-hover:border-[var(--color-coral)] group-hover:shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-1.5">
              <CardTitle className="text-xs font-medium text-[var(--color-muted)]">
                Total SKU &amp; Nilai Stok
              </CardTitle>
              <Package className="h-4 w-4 text-[var(--color-coral)]" />
            </CardHeader>
            <CardContent>
              <div className="text-xl font-bold font-mono text-[var(--color-ink)]">
                Rp {data.totalValuation.toLocaleString('id-ID')}
              </div>
              <p className="text-xs text-[var(--color-muted)] mt-1 font-mono flex items-center justify-between">
                <span>
                  {data.totalSKU.toLocaleString('id-ID')} SKU · {data.totalPhysicalStock.toLocaleString('id-ID')} unit
                </span>
                <ArrowRight className="h-3.5 w-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-[var(--color-coral)]" />
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/purchase-orders" className="group block">
          <Card className="h-full transition-all group-hover:border-[var(--color-coral)] group-hover:shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-1.5">
              <CardTitle className="text-xs font-medium text-[var(--color-muted)]">
                Purchase Orders Aktif
              </CardTitle>
              <ShoppingCart className="h-4 w-4 text-[var(--color-warn-ink)]" />
            </CardHeader>
            <CardContent>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono text-[var(--color-ink)]">
                  {data.openPOs + data.partialPOs}
                </span>
                {data.pendingApprovalPOs > 0 && (
                  <Badge variant="warning" className="text-[10px] font-mono">
                    +{data.pendingApprovalPOs} Approval
                  </Badge>
                )}
              </div>
              <p className="text-xs text-[var(--color-muted)] mt-1 flex items-center justify-between">
                <span>
                  {data.openPOs} Open · {data.partialPOs} Partial (Approved)
                </span>
                <ArrowRight className="h-3.5 w-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-[var(--color-coral)]" />
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/outbound" className="group block">
          <Card className="h-full transition-all group-hover:border-[var(--color-coral)] group-hover:shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-1.5">
              <CardTitle className="text-xs font-medium text-[var(--color-muted)]">
                Order Pipeline (DO)
              </CardTitle>
              <Layers className="h-4 w-4 text-[var(--color-ok-ink)]" />
            </CardHeader>
            <CardContent>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono text-[var(--color-ink)]">
                  {data.pickingDOs + data.packedDOs}
                </span>
                {data.packedDOs > 0 && (
                  <Badge variant="success" className="text-[10px] font-mono">
                    {data.packedDOs} Siap Kirim
                  </Badge>
                )}
              </div>
              <p className="text-xs text-[var(--color-muted)] mt-1 flex items-center justify-between">
                <span>
                  {data.openItemRequests} Req · {data.pickingDOs} Picking · {data.packedDOs} Packed
                </span>
                <ArrowRight className="h-3.5 w-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-[var(--color-coral)]" />
              </p>
            </CardContent>
          </Card>
        </Link>

        <Link href="/tracking" className="group block">
          <Card className="h-full transition-all group-hover:border-[var(--color-coral)] group-hover:shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-1.5">
              <CardTitle className="text-xs font-medium text-[var(--color-muted)]">
                Pengiriman In-Transit
              </CardTitle>
              <Truck className="h-4 w-4 text-sky-600" />
            </CardHeader>
            <CardContent>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono text-[var(--color-ink)]">
                  {data.inTransitShipments}
                </span>
                {totalDiscrepancies > 0 && (
                  <Badge variant="destructive" className="text-[10px] font-mono">
                    {totalDiscrepancies} Selisih
                  </Badge>
                )}
              </div>
              <p className="text-xs text-[var(--color-muted)] mt-1 flex items-center justify-between">
                <span>
                  {totalDiscrepancies > 0
                    ? `${data.openDiscrepancies} Open · ${data.pendingApjDiscrepancies} APJ`
                    : 'Menunggu konfirmasi POD outlet'}
                </span>
                <ArrowRight className="h-3.5 w-3.5 opacity-0 group-hover:opacity-100 transition-opacity text-[var(--color-coral)]" />
              </p>
            </CardContent>
          </Card>
        </Link>
      </div>

      {/* TIER 3 — Role-Aware Action Queue + Stock Flow (with 7-Day Trend) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        <Card className="h-full flex flex-col overflow-hidden">
          <CardHeader className="pb-3 border-b border-[var(--color-rule)] flex flex-row items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <CheckSquare className="h-4 w-4 text-[var(--color-coral)]" />
              Antrean Tindak Lanjut
            </CardTitle>
            <span className="text-[11px] text-[var(--color-muted)]">
              {isApprovalRole ? 'Prioritas: Approval & Compliance' : 'Prioritas: Operasional Harian'}
            </span>
          </CardHeader>
          <CardContent className="p-0 flex-1 flex flex-col divide-y divide-[var(--color-rule)] text-sm">
            {orderedTasks.map((task) => (
              <Link
                key={task.key}
                href={task.href}
                className="flex-1 flex items-center justify-between gap-3 px-5 py-2.5 hover:bg-[var(--color-surface-hover)] transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-[var(--color-ink)] truncate">{task.title}</span>
                    {task.category === 'APPROVAL' && (
                      <span className="rounded bg-[var(--color-paper-2)] px-1.5 py-0.2 text-[9px] font-semibold uppercase tracking-wide text-[var(--color-muted)]">
                        Approval
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[var(--color-muted)] truncate">{task.subtitle}</div>
                </div>
                <Badge variant={task.badgeVariant} className="shrink-0 font-mono">
                  {task.count} {task.unitLabel}
                </Badge>
              </Link>
            ))}
          </CardContent>
        </Card>

        <DashboardStockFlow
          initialInboundQty={data.totalInboundQty}
          initialOutboundQty={data.totalOutboundQty}
          initialRequestedQty={data.requestedQty}
          initialFulfilledQty={data.fulfilledQty}
          initialRejectedQty={data.rejectedQty}
          initialFulfillmentPct={data.fulfillmentPct}
          dailyTrend={data.dailyTrend}
          defaultFrom={data.defaultFlowFrom}
          defaultTo={data.defaultFlowTo}
        />
      </div>

      {/* TIER 4 — Smart Watchlist + Unified 3-Tab Risk Panel */}
      <DashboardWatchlist items={data.itemWatchlist} totalValuation={data.totalValuation} />

      <DashboardRiskPanel
        expiryAlerts={data.expiryAlerts.map((batch) => {
          const expiry = getExpiryBadge(batch.expired_date, data.today)
          return {
            id: batch.id,
            item_code: batch.item.item_code,
            item_name: batch.item.item_name,
            batch_number: batch.batch_number,
            bin_code: batch.location.bin_code,
            is_salable: batch.location.is_salable,
            is_dedicated_outbound: batch.location.is_dedicated_outbound,
            qty_physical: batch.qty_physical,
            daysLeft: expiry.daysLeft,
            label: expiry.label,
            variant: expiry.variant,
          }
        })}
        emptyItems={data.lowStockItems}
        quarantineBatches={data.quarantineBatches}
        quarantineTotalCount={data.quarantineBatchesCount}
      />

      {/* Detailed Compliance & Opname Panels */}
      <Card
        className={
          data.opnameSchedule.is_periodic_overdue
            ? 'border-[var(--color-bad-border)] overflow-hidden'
            : 'overflow-hidden'
        }
      >
        <CardHeader className="py-3.5 px-5 border-b border-[var(--color-rule)] flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ClipboardCheck className="h-4 w-4 text-[var(--color-ok-ink)]" />
              Jadwal Stok Opname &amp; Daily Cycle Count (
              <span className="font-mono font-normal">{data.opnameSchedule.today_date}</span>)
            </CardTitle>
            <p className="text-xs text-[var(--color-muted)] mt-0.5">
              Opname berkala setiap {data.opnameSchedule.opname_interval_days} hari
              {data.opnameSchedule.last_periodic_opname_at
                ? ` · Terakhir: ${data.opnameSchedule.last_periodic_opname_number} (${format(
                    new Date(data.opnameSchedule.last_periodic_opname_at),
                    'dd MMM yyyy'
                  )})`
                : ' · Belum pernah opname berkala'}
            </p>
          </div>
          <Link
            href="/stock-opname"
            className="rounded-[var(--radius-ctrl)] border border-[var(--color-rule-strong)] px-2.5 py-1 text-xs font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-surface-hover)] transition-colors"
          >
            Buka Stok Opname &amp; Cycle Count
          </Link>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[var(--color-rule)] p-0">
          <div className="px-5 py-3">
            <div className="text-xs font-semibold text-[var(--color-ink)]">Stok Opname Berkala</div>
            <div className="mt-1 text-xs">
              {data.opnameSchedule.never_posted_periodic ? (
                <span className="text-[var(--color-warn-ink)] font-medium">
                  Belum ada riwayat opname berkala
                </span>
              ) : data.opnameSchedule.is_periodic_overdue ? (
                <span className="text-[var(--color-bad-ink)] font-semibold">
                  Terlambat {Math.abs(data.opnameSchedule.days_until_due ?? 0)} hari
                </span>
              ) : (
                <span className="text-[var(--color-ok-ink)] font-medium">
                  Jatuh tempo dalam {data.opnameSchedule.days_until_due} hari
                </span>
              )}
            </div>
          </div>
          {data.opnameSchedule.cycle_count_enabled ? (
            data.opnameSchedule.today_slots.map((slot) => (
              <div key={slot.slot} className="px-5 py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--color-ink)]">
                    Daily Cycle Count {slot.slot}
                  </span>
                  <Badge
                    variant={
                      slot.status === 'COMPLETED'
                        ? 'success'
                        : slot.status === 'OVERDUE'
                        ? 'destructive'
                        : slot.status === 'IN_PROGRESS'
                        ? 'warning'
                        : 'outline'
                    }
                    className="text-[10px]"
                  >
                    {slot.status === 'COMPLETED'
                      ? 'Selesai'
                      : slot.status === 'IN_PROGRESS'
                      ? 'Proses'
                      : slot.status === 'DUE_NOW'
                      ? 'Waktunya'
                      : slot.status === 'OVERDUE'
                      ? 'Terlewat'
                      : 'Terjadwal'}
                  </Badge>
                </div>
                <div className="mt-1 text-[11px] text-[var(--color-muted)] font-mono">
                  {slot.opname_number
                    ? `${slot.opname_number} (${slot.session_status})`
                    : 'Belum dimulai hari ini'}
                </div>
              </div>
            ))
          ) : (
            <div className="px-5 py-3 md:col-span-2 text-xs text-[var(--color-muted)]">
              Daily Cycle Count sedang nonaktif.
            </div>
          )}
        </CardContent>
      </Card>

      <div id="license-alerts">
        <DashboardLicenseAlerts alerts={data.licenseAlerts} alertDays={data.licenseAlertDays} />
      </div>
    </div>
  )
}
