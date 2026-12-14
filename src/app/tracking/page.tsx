import { prisma } from '@/lib/prisma'
import { requirePageModule } from '@/lib/auth'
import { hasModuleAction } from '@/lib/auth-types'
import { DEFAULT_HISTORY_DAYS, MAX_HISTORY_TAKE, getHistoryCutoffDate } from '@/lib/query-limits'
import ModuleAccessDenied from '@/components/module-access-denied'
import TrackingClient, {
  type TrackingShipmentDTO,
  type TrackingDiscrepancyDTO,
} from './tracking-client'

export const dynamic = 'force-dynamic'

export default async function TrackingPage() {
  const access = await requirePageModule('SHIPMENT')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="SHIPMENT" user={access.user} />
  }

  const cutoff = getHistoryCutoffDate(DEFAULT_HISTORY_DAYS)

  const [shipments, discrepancies] = await Promise.all([
    prisma.shipment.findMany({
      where: {
        OR: [{ status: 'SHIPPED' }, { shipped_at: { gte: cutoff } }],
      },
      orderBy: { shipped_at: 'desc' },
      take: MAX_HISTORY_TAKE,
      include: {
        outbound: {
          include: {
            contact: { select: { name: true } },
            allocations: {
              include: {
                item: { select: { id: true, item_code: true, item_name: true, uom: true } },
              },
            },
          },
        },
        consolidatedOrders: {
          include: {
            allocations: {
              include: {
                item: { select: { id: true, item_code: true, item_name: true, uom: true } },
              },
            },
          },
        },
        discrepancies: {
          select: {
            id: true,
            discrepancy_number: true,
            discrepancy_type: true,
            qty_discrepancy: true,
            status: true,
          },
        },
      },
    }),
    prisma.deliveryDiscrepancy.findMany({
      where: {
        OR: [{ status: { in: ['OPEN', 'PENDING_APJ'] } }, { createdAt: { gte: cutoff } }],
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: MAX_HISTORY_TAKE,
      include: {
        item: { select: { item_code: true, item_name: true, uom: true } },
        shipment: {
          select: {
            shipment_number: true,
            courier_name: true,
            tracking_number: true,
            outbound: {
              select: {
                do_number: true,
                destination: true,
                contact: { select: { name: true } },
              },
            },
          },
        },
      },
    }),
  ])

  const serializedShipments: TrackingShipmentDTO[] = shipments.map((s) => {
    const allOrders = [s.outbound, ...s.consolidatedOrders.filter((c) => c.id !== s.outbound.id)]
    const doNumbers = allOrders.map((o) => o.do_number)
    const lines = allOrders.flatMap((o) =>
      o.allocations.map((a) => ({
        allocation_id: a.id,
        outbound_id: o.id,
        do_number: o.do_number,
        item_id: a.item_id,
        item_code: a.item.item_code,
        item_name: a.item.item_name,
        uom: a.item.uom,
        batch_number: a.batch_number,
        expired_date: a.expired_date.toISOString(),
        qty_allocated: a.qty_allocated,
      }))
    )

    return {
      id: s.id,
      shipment_number: s.shipment_number,
      do_numbers: doNumbers,
      customer_name: s.outbound.contact?.name || s.outbound.destination,
      destination: s.outbound.destination,
      courier_name: s.courier_name,
      tracking_number: s.tracking_number,
      total_colli: s.total_colli,
      total_weight_kg: Number(s.total_weight_kg),
      status: s.status,
      dispatch_temp: s.dispatch_temp,
      arrival_temp: s.arrival_temp,
      shipped_at: s.shipped_at.toISOString(),
      delivered_at: s.delivered_at ? s.delivered_at.toISOString() : null,
      received_by: s.received_by,
      delivery_notes: s.delivery_notes,
      lines,
      discrepancies: s.discrepancies,
    }
  })

  const serializedDiscrepancies: TrackingDiscrepancyDTO[] = discrepancies.map((d) => ({
    id: d.id,
    discrepancy_number: d.discrepancy_number,
    shipment_id: d.shipment_id,
    shipment_number: d.shipment.shipment_number,
    do_number: d.shipment.outbound?.do_number || '-',
    customer_name: d.shipment.outbound?.contact?.name || d.shipment.outbound?.destination || '-',
    courier_name: d.shipment.courier_name,
    tracking_number: d.shipment.tracking_number,
    item_code: d.item.item_code,
    item_name: d.item.item_name,
    uom: d.item.uom,
    batch_number: d.batch_number,
    expired_date: d.expired_date.toISOString(),
    discrepancy_type: d.discrepancy_type as 'SHORTAGE' | 'OVERAGE' | 'DAMAGED',
    qty_shipped: d.qty_shipped,
    qty_received: d.qty_received,
    qty_discrepancy: d.qty_discrepancy,
    notes: d.notes,
    status: d.status as 'OPEN' | 'PENDING_APJ' | 'RESOLVED',
    resolution_type: d.resolution_type,
    create_replacement: d.create_replacement,
    resolution_notes: d.resolution_notes,
    linked_doc_type: d.linked_doc_type,
    linked_doc_number: d.linked_doc_number,
    reported_by: d.reported_by,
    kg_approved_by: d.kg_approved_by,
    kg_approved_at: d.kg_approved_at ? d.kg_approved_at.toISOString() : null,
    apj_approved_by: d.apj_approved_by,
    apj_approved_at: d.apj_approved_at ? d.apj_approved_at.toISOString() : null,
    createdAt: d.createdAt.toISOString(),
  }))

  const canInputPod = hasModuleAction(access.user, 'SHIPMENT', 'CREATE')
  const canApproveStage1 = ['ADMIN', 'KEPALA_GUDANG'].includes(access.user.role)
  const canApproveStage2 = ['ADMIN', 'APJ'].includes(access.user.role)

  return (
    <TrackingClient
      shipments={serializedShipments}
      discrepancies={serializedDiscrepancies}
      canInputPod={canInputPod}
      canApproveStage1={canApproveStage1}
      canApproveStage2={canApproveStage2}
      userRole={access.user.role}
    />
  )
}
