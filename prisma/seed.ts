import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  // 1. Warehouse Legal Config (Demo)
  await prisma.warehouseConfig.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      company_name: 'PT. MEDIKA NUSANTARA DEMO',
      address: 'Jl. Industri Kesehatan No. 88, Kawasan Pergudangan, Kota Contoh 15000',
      city: 'Tangerang',
      izin_pbf: 'HK.07.01/V/0001/PBF-DEMO',
      izin_pak: 'FK.01.01/VI/0002/PAK-DEMO',
      cdob_ccp: 'CDOB-CCP/DEMO/001/2026',
      cdob_ccp_active: true,
      cdob_lainnya: 'CDOB-FARMA/DEMO/002/2026',
      cdakb_number: 'CDAKB-DEMO-003-2026',
      cdakb_active: true,
      apj_name: 'apt. Budi Santoso, S.Farm',
      apj_stra: '19880101/STRA-DEMO/2024',
      apj_sipa: '101/SIPA/DEMO/2024',
      pjt_alkes_name: 'apt. Sari Wulandari, S.Farm',
      pjt_alkes_sip: '202/SIPA-ALKES/DEMO/2024',
      license_alert_days: 60,
      block_expired_license_tx: true,
      min_ed_months_receive: 6,
      block_short_ed_receive: true,
      min_ed_months_outbound: 3,
      default_return_window_days: 90,
      opname_interval_days: 14,
      cycle_count_enabled: true,
      cycle_count_schedule: 'TWICE_09_18',
      cycle_count_blind: true,
    },
  })

  // 2. Storage Locations (Zones & Bins)
  const bins = [
    { zone_code: '01', zone_name: 'Cold Chain (2°C–8°C)', bin_code: '01-A', is_salable: true },
    { zone_code: '02', zone_name: 'Cool Storage (8°C–15°C)', bin_code: '02-A', is_salable: true },
    { zone_code: '03', zone_name: 'Ambient Storage (15°C–30°C)', bin_code: '03-A', is_salable: true },
    { zone_code: '05', zone_name: 'Lemari Psikotropika & OOT', bin_code: '05-A', is_salable: true },
    { zone_code: '23', zone_name: 'Return / Barang Retur', bin_code: '23-A', is_salable: false },
    { zone_code: '27', zone_name: 'Quarantine / Karantina', bin_code: '27-A', is_salable: false },
  ]
  for (const b of bins) {
    await prisma.storageLocation.upsert({
      where: { bin_code: b.bin_code },
      update: {},
      create: b,
    })
  }
  const ambientBin = await prisma.storageLocation.findUniqueOrThrow({ where: { bin_code: '03-A' } })
  const coldBin = await prisma.storageLocation.findUniqueOrThrow({ where: { bin_code: '01-A' } })

  // 3. Demo Suppliers & Customers
  const contacts = [
    { contact_code: 'SUP-DEMO-01', name: 'PT. Pharma Distribusi Nusantara', type: 'SUPPLIER', address: 'Jl. Farmasi Raya No. 10, Jakarta', phone: '021-5550101', pic_name: 'Andi Wijaya' },
    { contact_code: 'SUP-DEMO-02', name: 'PT. Alkes Mandiri Sejahtera', type: 'SUPPLIER', address: 'Jl. Industri Blok C No. 5, Bekasi', phone: '021-5550102', pic_name: 'Rina Kusuma' },
    { contact_code: 'CUS-DEMO-01', name: 'Klinik Demo Pusat', type: 'CUSTOMER', address: 'Jl. Sudirman No. 12, Jakarta', phone: '021-5550201', pic_name: 'dr. Hendra' },
    { contact_code: 'CUS-DEMO-02', name: 'Klinik Demo Barat', type: 'CUSTOMER', address: 'Jl. Panjang No. 45, Jakarta Barat', phone: '021-5550202', pic_name: 'dr. Maya' },
    { contact_code: 'EXP-DEMO-01', name: 'Ekspedisi Medis Express', type: 'EXPEDITION', address: 'Hub Logistik Pusat', phone: '021-5550301', pic_name: 'Tim Kurir' },
  ]
  for (const c of contacts) {
    await prisma.contact.upsert({
      where: { contact_code: c.contact_code },
      update: {},
      create: c,
    })
  }

  // 4. Demo Master Items + Initial Batches
  const items = [
    { item_code: 'DEMO-OBT-001', item_name: 'Paracetamol 500mg Kaplet (Box 100)', category: 'OBAT', drug_class: 'REGULER', uom: 'BOX', default_zone_code: '03', min_stock: 20, max_stock: 200, cost_price: 22000, sale_price: 28000 },
    { item_code: 'DEMO-OBT-002', item_name: 'Amoxicillin 500mg Kapsul (Box 100)', category: 'OBAT', drug_class: 'REGULER', uom: 'BOX', default_zone_code: '03', min_stock: 15, max_stock: 150, cost_price: 45000, sale_price: 55000 },
    { item_code: 'DEMO-OBT-003', item_name: 'Insulin Pen Injection 3mL (Cold Chain)', category: 'OBAT', drug_class: 'REGULER', uom: 'PCS', default_zone_code: '01', min_stock: 10, max_stock: 80, cost_price: 110000, sale_price: 135000 },
    { item_code: 'DEMO-ALK-001', item_name: 'Spuit Steril 3mL + Jarum (Box 100)', category: 'ALKES', drug_class: 'REGULER', uom: 'BOX', default_zone_code: '03', min_stock: 25, max_stock: 250, cost_price: 65000, sale_price: 82000 },
    { item_code: 'DEMO-ALK-002', item_name: 'Handscoon Nitrile Size M (Box 100)', category: 'ALKES', drug_class: 'REGULER', uom: 'BOX', default_zone_code: '03', min_stock: 30, max_stock: 300, cost_price: 52000, sale_price: 68000 },
    { item_code: 'DEMO-KOS-001', item_name: 'Soothing Moisturizer Cream 30g', category: 'KOSMETIKA', drug_class: 'REGULER', uom: 'TUBE', default_zone_code: '03', min_stock: 10, max_stock: 120, cost_price: 48000, sale_price: 65000 },
  ]

  const futureEd = new Date()
  futureEd.setMonth(futureEd.getMonth() + 18)
  futureEd.setHours(0, 0, 0, 0)

  for (const it of items) {
    const saved = await prisma.masterItem.upsert({
      where: { item_code: it.item_code },
      update: {},
      create: it,
    })
    const targetBin = it.default_zone_code === '01' ? coldBin : ambientBin
    const batchNo = `INIT-${it.item_code}`
    const existingBatch = await prisma.inventoryBatch.findFirst({
      where: { item_id: saved.id, location_id: targetBin.id, batch_number: batchNo },
    })
    if (!existingBatch) {
      await prisma.inventoryBatch.create({
        data: {
          item_id: saved.id,
          location_id: targetBin.id,
          batch_number: batchNo,
          expired_date: futureEd,
          qty_physical: 100,
          qty_reserved: 0,
          qty_available: 100,
        },
      })
      await prisma.stockMovement.create({
        data: {
          item_id: saved.id,
          bin_code: targetBin.bin_code,
          batch_number: batchNo,
          expired_date: futureEd,
          movement_type: 'INITIAL_STOCK',
          reference_no: 'SEED-DEMO',
          qty_change: 100,
          balance_after: 100,
          actor_username: 'system',
          actor_name: 'Demo Seeder',
          actor_role: 'ADMIN',
        },
      })
    }
  }

  console.log('Demo seed completed.')
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
