# MedFlow WMS — Pharmaceutical & Medical Device Warehouse Management System

Portfolio / demo build of a CDOB & CDAKB-compliant pharmaceutical & medical supply Warehouse Management System built with **Next.js 15 App Router**, **Tailwind CSS**, **Prisma ORM**, and **SQLite**.

## Features
- **Procurement & CDOB Orders:** Purchase Order approval workflow, 6-category Surat Pesanan (`SPR`, `SPK`, `SPP`, `SPO`, `SPN`, `SPA`), and Bulk Excel Upload with Quarantine validation.
- **Receiving (GRN):** Multi-batch putaway, Expiry Date (ED) Guard, and printable GRN forms.
- **Inventory & FEFO Outbound:** Automatic FEFO allocation, Wave Picking List, Verification Scan, Delivery Orders, Shipment & A6 Colli Labels, and Kartu Stok (Audit Trail).
- **Compliance & Quality:** Stock Transfers, Vendor/Customer Returns (`RTV`/`RTC`), Blind Stock Opname & Daily Cycle Count, and Partner License Expiry Monitoring.

## Quick Start

```bash
cp .env.example .env
npm install
npx prisma db push
npx ts-node --compiler-options "{\"module\":\"CommonJS\"}" prisma/seed.ts
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and sign in with any of the built-in demo accounts displayed on the login page.
