import { prisma } from './prisma'
import { getPOTypeMeta, type POType } from './cdob-types'

function padded(n: number, digits = 4) {
  return String(n).padStart(digits, '0')
}

function yymm() {
  const d = new Date()
  return `${String(d.getFullYear()).slice(-2)}${String(d.getMonth() + 1).padStart(2, '0')}`
}

/**
 * Concurrency-safe compact sequence generator (format: PREFIX-YYMMNNNN, e.g. PO-26120001).
 * Uses a DocCounter row per prefix+YYMM key (e.g. "PO-2612") that is atomically incremented,
 * so numbers never collide even if records are deleted or saved concurrently.
 */
async function nextSeq(
  key: string,
  lastNumberLookup: () => Promise<string | null>
): Promise<number> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const existing = await prisma.docCounter.findUnique({ where: { key } })
      if (existing) {
        const updated = await prisma.docCounter.update({
          where: { key },
          data: { value: { increment: 1 } },
        })
        return updated.value
      }
      const last = await lastNumberLookup()
      let lastSeq = 0
      if (last && last.startsWith(key)) {
        const tail = last.slice(key.length).replace(/^-/, '')
        lastSeq = parseInt(tail, 10) || 0
      }
      const start = lastSeq + 1
      await prisma.docCounter.create({ data: { key, value: start } })
      return start
    } catch {
      // Another request created the counter at the same moment — retry
      continue
    }
  }
  throw new Error('Gagal membuat nomor dokumen, silakan coba lagi')
}

export async function nextPONumber() {
  const base = 'PO'
  const ym = yymm()
  const key = `${base}-${ym}`
  const seq = await nextSeq(key, async () => {
    const r = await prisma.purchaseOrder.findFirst({
      where: { po_number: { startsWith: key } },
      orderBy: { po_number: 'desc' },
    })
    return r?.po_number ?? null
  })
  return `${base}-${ym}${padded(seq)}`
}

export async function nextPONumberForType(poType: POType = 'REGULER') {
  if (poType === 'REGULER') {
    return nextPONumber()
  }
  const meta = getPOTypeMeta(poType)
  const base = meta.prefix
  const ym = yymm()
  const key = `${base}-${ym}`
  const seq = await nextSeq(key, async () => {
    const r = await prisma.purchaseOrder.findFirst({
      where: { po_number: { startsWith: key } },
      orderBy: { po_number: 'desc' },
    })
    return r?.po_number ?? null
  })
  return `${base}-${ym}${padded(seq)}`
}

export async function nextSPNumberForType(spType: POType = 'REGULER') {
  const meta = getPOTypeMeta(spType)
  const base = meta.spPrefix
  const ym = yymm()
  const key = `${base}-${ym}`
  const seq = await nextSeq(key, async () => {
    const [rSp, rLegacyPo] = await Promise.all([
      prisma.purchaseOrderSP.findFirst({
        where: { sp_number: { startsWith: key } },
        orderBy: { sp_number: 'desc' },
      }),
      prisma.purchaseOrder.findFirst({
        where: { po_number: { startsWith: key } },
        orderBy: { po_number: 'desc' },
      }),
    ])
    const spNo = rSp?.sp_number ?? null
    const poNo = rLegacyPo?.po_number ?? null
    if (spNo && poNo) return spNo > poNo ? spNo : poNo
    return spNo || poNo
  })
  return `${base}-${ym}${padded(seq)}`
}

export async function nextGRNNumber() {
  const base = 'GRN'
  const ym = yymm()
  const key = `${base}-${ym}`
  const seq = await nextSeq(key, async () => {
    const r = await prisma.goodsReceipt.findFirst({
      where: { grn_number: { startsWith: key } },
      orderBy: { grn_number: 'desc' },
    })
    return r?.grn_number ?? null
  })
  return `${base}-${ym}${padded(seq)}`
}

export async function nextTRFNumber() {
  const base = 'TRF'
  const ym = yymm()
  const key = `${base}-${ym}`
  const seq = await nextSeq(key, async () => {
    const r = await prisma.stockTransfer.findFirst({
      where: { transfer_number: { startsWith: key } },
      orderBy: { transfer_number: 'desc' },
    })
    return r?.transfer_number ?? null
  })
  return `${base}-${ym}${padded(seq)}`
}

export async function nextDONumber() {
  const base = 'DO'
  const ym = yymm()
  const key = `${base}-${ym}`
  const seq = await nextSeq(key, async () => {
    const r = await prisma.outboundOrder.findFirst({
      where: { do_number: { startsWith: key } },
      orderBy: { do_number: 'desc' },
    })
    return r?.do_number ?? null
  })
  return `${base}-${ym}${padded(seq)}`
}

export async function nextSHPNumber() {
  const base = 'SHP'
  const ym = yymm()
  const key = `${base}-${ym}`
  const seq = await nextSeq(key, async () => {
    const r = await prisma.shipment.findFirst({
      where: { shipment_number: { startsWith: key } },
      orderBy: { shipment_number: 'desc' },
    })
    return r?.shipment_number ?? null
  })
  return `${base}-${ym}${padded(seq)}`
}

export async function nextReturnNumber(type: 'VENDOR' | 'CLINIC') {
  const base = type === 'VENDOR' ? 'RTV' : 'RTC'
  const ym = yymm()
  const key = `${base}-${ym}`
  const seq = await nextSeq(key, async () => {
    const r = await prisma.returnOrder.findFirst({
      where: { return_number: { startsWith: key } },
      orderBy: { return_number: 'desc' },
    })
    return r?.return_number ?? null
  })
  return `${base}-${ym}${padded(seq)}`
}

export async function nextREQNumber() {
  const base = 'REQ'
  const ym = yymm()
  const key = `${base}-${ym}`
  const seq = await nextSeq(key, async () => {
    const r = await prisma.itemRequest.findFirst({
      where: { request_number: { startsWith: key } },
      orderBy: { request_number: 'desc' },
    })
    return r?.request_number ?? null
  })
  return `${base}-${ym}${padded(seq)}`
}

export async function nextOPNNumber() {
  const base = 'OPN'
  const ym = yymm()
  const key = `${base}-${ym}`
  const seq = await nextSeq(key, async () => {
    const r = await prisma.stockOpname.findFirst({
      where: { opname_number: { startsWith: key } },
      orderBy: { opname_number: 'desc' },
    })
    return r?.opname_number ?? null
  })
  return `${base}-${ym}${padded(seq)}`
}

export async function nextCCNumber() {
  const base = 'CC'
  const ym = yymm()
  const key = `${base}-${ym}`
  const seq = await nextSeq(key, async () => {
    const r = await prisma.stockOpname.findFirst({
      where: { opname_number: { startsWith: key } },
      orderBy: { opname_number: 'desc' },
    })
    return r?.opname_number ?? null
  })
  return `${base}-${ym}${padded(seq)}`
}

export async function nextDSPNumber() {
  const base = 'DSP'
  const ym = yymm()
  const key = `${base}-${ym}`
  const seq = await nextSeq(key, async () => {
    const r = await prisma.stockDisposal.findFirst({
      where: { disposal_number: { startsWith: key } },
      orderBy: { disposal_number: 'desc' },
    })
    return r?.disposal_number ?? null
  })
  return `${base}-${ym}${padded(seq)}`
}

export async function nextDSCNumber() {
  const base = 'DSC'
  const ym = yymm()
  const key = `${base}-${ym}`
  const seq = await nextSeq(key, async () => {
    const r = await prisma.deliveryDiscrepancy.findFirst({
      where: { discrepancy_number: { startsWith: key } },
      orderBy: { discrepancy_number: 'desc' },
    })
    return r?.discrepancy_number ?? null
  })
  return `${base}-${ym}${padded(seq)}`
}
