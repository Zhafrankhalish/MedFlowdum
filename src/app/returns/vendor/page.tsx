import { prisma } from '@/lib/prisma'
import { requirePageModule } from '@/lib/auth'
import { hasModuleAction } from '@/lib/auth-types'
import { getWarehouseConfig } from '@/lib/actions'
import ModuleAccessDenied from '@/components/module-access-denied'
import VendorReturnClient from './vendor-return-client'

export const dynamic = 'force-dynamic'

export default async function VendorReturnPage() {
  const access = await requirePageModule('RETURNS_VENDOR')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="RETURNS_VENDOR" user={access.user} />
  }

  const [returns, zone23Batches, grnHistory, poHistory, allSuppliers, warehouseConfig] = await Promise.all([
    prisma.returnOrder.findMany({
      where: { return_type: 'VENDOR' },
      orderBy: { createdAt: 'desc' },
      include: {
        contact: true,
        item: true,
        location: true,
      },
    }),
    // Only stock in Location / Zone 23 (Return / Barang Retur) with available > 0
    prisma.inventoryBatch.findMany({
      where: {
        qty_available: { gt: 0 },
        location: { zone_code: '23' },
      },
      include: {
        item: true,
        location: true,
      },
      orderBy: [{ location: { bin_code: 'asc' } }, { expired_date: 'asc' }],
    }),
    // GRN history per item & batch -> PO vendor_name
    prisma.goodsReceiptItem.findMany({
      include: {
        grn: {
          include: {
            po: {
              include: { contact: true },
            },
          },
        },
      },
      orderBy: { id: 'desc' },
    }),
    // PO history per item -> vendor_name
    prisma.purchaseOrder.findMany({
      include: {
        contact: true,
        items: true,
      },
      orderBy: { order_date: 'desc' },
    }),
    prisma.contact.findMany({
      where: { type: 'SUPPLIER' },
      orderBy: { name: 'asc' },
    }),
    getWarehouseConfig(),
  ])

  const suppliers = allSuppliers.filter((s) => s.is_active)
  const supplierMap = new Map(allSuppliers.map((s) => [s.name.trim().toLowerCase(), s]))
  const safeReturns = returns.map(({ contact, ...r }) => {
    const matched = contact ?? supplierMap.get(r.partner_name.trim().toLowerCase())
    return {
      ...r,
      partner_name: matched?.name || r.partner_name,
      partner_address: matched?.address || null,
    }
  })

  const livePoVendorName = (po: (typeof poHistory)[number]) =>
    (po.contact ?? supplierMap.get(po.vendor_name.trim().toLowerCase()))?.name || po.vendor_name

  const allVendorsFallback = Array.from(
    new Set(
      [
        ...suppliers.map((s) => s.name.trim()),
        ...poHistory.map((p) => livePoVendorName(p).trim()),
      ].filter(Boolean)
    )
  )

  // Attach historical vendor_name, reference_doc, and valid vendors for that specific batch/item
  const enrichedBatches = zone23Batches.map((b) => {
    const matchedGRNs = grnHistory.filter(
      (g) =>
        g.item_id === b.item_id &&
        g.batch_number.trim().toUpperCase() === b.batch_number.trim().toUpperCase()
    )
    const matchedPOs = poHistory.filter((p) =>
      p.items.some((pi) => pi.item_id === b.item_id)
    )

    const matchedGRN = matchedGRNs[0]
    const matchedPO = matchedPOs[0]

    const itemVendors = Array.from(
      new Set(
        [
          ...matchedGRNs.map((g) => livePoVendorName(g.grn.po as (typeof poHistory)[number]).trim()),
          ...matchedPOs.map((p) => livePoVendorName(p).trim()),
        ].filter(Boolean)
      )
    )

    const historyVendor =
      (matchedGRN ? livePoVendorName(matchedGRN.grn.po as (typeof poHistory)[number]) : '') ||
      (matchedPO ? livePoVendorName(matchedPO) : '') ||
      itemVendors[0] ||
      allVendorsFallback[0] ||
      ''
    const historyRef = matchedGRN
      ? `${matchedGRN.grn.grn_number} / ${matchedGRN.grn.po.po_number}`
      : matchedPO?.po_number || ''

    return {
      ...b,
      history_vendor: historyVendor,
      history_ref: historyRef,
      valid_vendors: itemVendors.length > 0 ? itemVendors : allVendorsFallback,
    }
  })

  return (
    <VendorReturnClient
      initialReturns={safeReturns}
      availableBatches={enrichedBatches}
      vendorHistoryList={allVendorsFallback}
      warehouseConfig={warehouseConfig}
      currentUserName={access.user.full_name}
      canCreate={hasModuleAction(access.user, 'RETURNS_VENDOR', 'CREATE')}
    />
  )
}
