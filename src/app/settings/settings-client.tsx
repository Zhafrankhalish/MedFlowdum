'use client'

import React, { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { updateWarehouseConfig } from '@/lib/actions'
import {
  evaluateLicenseStatus,
  CYCLE_COUNT_SCHEDULE_OPTIONS,
  type CycleCountSchedule,
  type WarehouseConfigDTO,
} from '@/lib/cdob-types'
import {
  Building2,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Save,
  RefreshCw,
} from 'lucide-react'

function toInputDate(iso?: string | null): string {
  if (!iso) return ''
  return iso.slice(0, 10)
}

function LicenseExpiryBadge({
  expiry,
  alertDays,
}: {
  expiry: string
  alertDays: number
}) {
  if (!expiry) {
    return (
      <Badge variant="outline" className="text-[10px] text-slate-500">
        Belum diisi
      </Badge>
    )
  }
  const { status, daysLeft } = evaluateLicenseStatus(expiry, alertDays)
  if (status === 'EXPIRED') {
    return (
      <Badge variant="danger" className="text-[10px]">
        EXPIRED ({Math.abs(daysLeft)} hari lalu)
      </Badge>
    )
  }
  if (status === 'EXPIRING_SOON') {
    return (
      <Badge variant="warning" className="text-[10px]">
        H-{daysLeft} hari
      </Badge>
    )
  }
  return (
    <Badge variant="success" className="text-[10px]">
      AKTIF ({daysLeft} hari)
    </Badge>
  )
}

export default function SettingsClient({
  initialConfig,
  canEdit = true,
}: {
  initialConfig: WarehouseConfigDTO
  canEdit?: boolean
}) {
  const router = useRouter()
  const [form, setForm] = useState({
    company_name: initialConfig.company_name,
    address: initialConfig.address,
    city: initialConfig.city,
    izin_pbf: initialConfig.izin_pbf,
    izin_pbf_expiry: toInputDate(initialConfig.izin_pbf_expiry),
    izin_pak: initialConfig.izin_pak,
    izin_pak_expiry: toInputDate(initialConfig.izin_pak_expiry),
    cdob_ccp: initialConfig.cdob_ccp,
    cdob_ccp_expiry: toInputDate(initialConfig.cdob_ccp_expiry),
    cdob_ccp_active: initialConfig.cdob_ccp_active ?? true,
    cdob_lainnya: initialConfig.cdob_lainnya,
    cdob_lainnya_expiry: toInputDate(initialConfig.cdob_lainnya_expiry),
    cdakb_number: initialConfig.cdakb_number || '',
    cdakb_expiry: toInputDate(initialConfig.cdakb_expiry),
    cdakb_active: initialConfig.cdakb_active ?? true,
    apj_name: initialConfig.apj_name,
    apj_stra: initialConfig.apj_stra,
    apj_stra_expiry: toInputDate(initialConfig.apj_stra_expiry),
    apj_sipa: initialConfig.apj_sipa,
    apj_sipa_expiry: toInputDate(initialConfig.apj_sipa_expiry),
    pjt_alkes_name: initialConfig.pjt_alkes_name || '',
    pjt_alkes_sip: initialConfig.pjt_alkes_sip || '',
    pjt_alkes_sipa_expiry: toInputDate(initialConfig.pjt_alkes_sipa_expiry),
    pjt_alkes_stra: initialConfig.pjt_alkes_stra || '',
    pjt_alkes_stra_expiry: toInputDate(initialConfig.pjt_alkes_stra_expiry),
    license_alert_days: initialConfig.license_alert_days,
    block_expired_license_tx: initialConfig.block_expired_license_tx,
    min_ed_months_receive: initialConfig.min_ed_months_receive,
    block_short_ed_receive: initialConfig.block_short_ed_receive,
    min_ed_months_outbound: initialConfig.min_ed_months_outbound,
    default_return_window_days: initialConfig.default_return_window_days,
    opname_interval_days: initialConfig.opname_interval_days,
    cycle_count_enabled: initialConfig.cycle_count_enabled,
    cycle_count_schedule: initialConfig.cycle_count_schedule,
    cycle_count_blind: initialConfig.cycle_count_blind,
  })

  const [straLifetime, setStraLifetime] = useState<boolean>(!initialConfig.apj_stra_expiry)
  const [pjtStraLifetime, setPjtStraLifetime] = useState<boolean>(!initialConfig.pjt_alkes_stra_expiry)
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setErrorMsg(null)
    setSuccessMsg(null)

    const res = await updateWarehouseConfig({
      company_name: form.company_name,
      address: form.address,
      city: form.city,
      izin_pbf: form.izin_pbf,
      izin_pbf_expiry: form.izin_pbf_expiry || null,
      izin_pak: form.izin_pak,
      izin_pak_expiry: form.izin_pak_expiry || null,
      cdob_ccp: form.cdob_ccp,
      cdob_ccp_expiry: form.cdob_ccp_expiry || null,
      cdob_ccp_active: form.cdob_ccp_active,
      cdob_lainnya: form.cdob_lainnya,
      cdob_lainnya_expiry: form.cdob_lainnya_expiry || null,
      cdakb_number: form.cdakb_number,
      cdakb_expiry: form.cdakb_expiry || null,
      cdakb_active: form.cdakb_active,
      apj_name: form.apj_name,
      apj_stra: form.apj_stra,
      apj_stra_expiry: straLifetime ? null : form.apj_stra_expiry || null,
      apj_sipa: form.apj_sipa,
      apj_sipa_expiry: form.apj_sipa_expiry || null,
      pjt_alkes_name: form.pjt_alkes_name,
      pjt_alkes_sip: form.pjt_alkes_sip,
      pjt_alkes_sipa_expiry: form.pjt_alkes_sipa_expiry || null,
      pjt_alkes_stra: form.pjt_alkes_stra,
      pjt_alkes_stra_expiry: pjtStraLifetime ? null : form.pjt_alkes_stra_expiry || null,
      license_alert_days: Number(form.license_alert_days),
      block_expired_license_tx: form.block_expired_license_tx,
      min_ed_months_receive: Number(form.min_ed_months_receive),
      block_short_ed_receive: form.block_short_ed_receive,
      min_ed_months_outbound: Number(form.min_ed_months_outbound),
      default_return_window_days: Number(form.default_return_window_days),
      opname_interval_days: Number(form.opname_interval_days),
      cycle_count_enabled: form.cycle_count_enabled,
      cycle_count_schedule: form.cycle_count_schedule as CycleCountSchedule,
      cycle_count_blind: form.cycle_count_blind,
    })

    if (res.success) {
      setSuccessMsg(
        'Profil & aturan gudang berhasil disimpan! Header cetak dokumen dan aturan ED Guard aktif.'
      )
      router.refresh()
    } else {
      setErrorMsg(res.error || 'Gagal menyimpan pengaturan')
    }
    setSaving(false)
  }

  return (
    <div className="p-8 space-y-6 max-w-5xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Profil &amp; Aturan Gudang
        </h1>
        <p className="text-sm text-slate-500">
          Atur identitas legal gudang &amp; Apoteker Penanggung Jawab (otomatis mengisi cetakan PO/GRN/DO/SP/SJ) serta proteksi Expired Date (ED Guard) dan kualifikasi perizinan.
        </p>
      </div>

      {!canEdit && (
        <div className="p-3 bg-amber-50 text-amber-900 rounded-md border border-amber-200 text-xs flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-amber-600 flex-shrink-0" />
          <span>
            Mode Baca Saja: hanya peran <strong>Administrator</strong> atau <strong>APJ</strong> yang berwenang mengubah Profil &amp; Aturan Gudang.
          </span>
        </div>
      )}

      {successMsg && (
        <div className="p-3 bg-emerald-50 text-emerald-800 rounded-md border border-emerald-200 text-sm flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 flex-shrink-0" /> {successMsg}
        </div>
      )}

      {errorMsg && (
        <div className="p-3 bg-rose-50 text-rose-800 rounded-md border border-rose-200 text-sm flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-rose-600 flex-shrink-0" /> {errorMsg}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        <Tabs defaultValue="profile">
          <TabsList className="mb-4">
            <TabsTrigger value="profile" className="gap-1.5">
              <Building2 className="h-4 w-4" /> Profil Gudang & Perizinan APJ
            </TabsTrigger>
            <TabsTrigger value="rules" className="gap-1.5">
              <ShieldCheck className="h-4 w-4" /> Aturan Gudang (ED Guard & Perizinan)
            </TabsTrigger>
          </TabsList>

          <TabsContent value="profile" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Identitas & Alamat Gudang</CardTitle>
                <CardDescription>
                  Ditampilkan otomatis di kop surat dokumen PO, SP, Penerimaan (GRN), Permintaan Barang, Pengeluaran (DO), dan Pengiriman (SJ).
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="md:col-span-2">
                    <Label htmlFor="company_name">Nama Perusahaan / Gudang Farmasi</Label>
                    <Input
                      id="company_name"
                      required
                      value={form.company_name}
                      onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="city">Kota Tanda Tangan Dokumen</Label>
                    <Input
                      id="city"
                      required
                      value={form.city}
                      onChange={(e) => setForm({ ...form, city: e.target.value })}
                    />
                  </div>
                </div>
                <div>
                  <Label htmlFor="address">Alamat Lengkap Gudang</Label>
                  <Input
                    id="address"
                    required
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Nomor Perizinan</CardTitle>
                <CardDescription>
                  Masa berlaku dipantau otomatis; peringatan muncul di Dashboard jika mendekati expired.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-3 border rounded-lg space-y-2 bg-slate-50/60">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="izin_pbf">No. Izin Cabang PBF</Label>
                      <LicenseExpiryBadge
                        expiry={form.izin_pbf_expiry}
                        alertDays={Number(form.license_alert_days)}
                      />
                    </div>
                    <Input
                      id="izin_pbf"
                      placeholder="Contoh: HK.07.01/V/123/2025"
                      value={form.izin_pbf}
                      onChange={(e) => setForm({ ...form, izin_pbf: e.target.value })}
                    />
                    <div>
                      <Label htmlFor="izin_pbf_expiry" className="text-xs text-slate-500">
                        Masa Berlaku s.d.
                      </Label>
                      <Input
                        id="izin_pbf_expiry"
                        type="date"
                        className="h-8 text-xs mt-1 bg-white"
                        value={form.izin_pbf_expiry}
                        onChange={(e) => setForm({ ...form, izin_pbf_expiry: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="p-3 border rounded-lg space-y-2 bg-slate-50/60">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="izin_pak">No. Izin Cabang PAK (Alkes)</Label>
                      <LicenseExpiryBadge
                        expiry={form.izin_pak_expiry}
                        alertDays={Number(form.license_alert_days)}
                      />
                    </div>
                    <Input
                      id="izin_pak"
                      placeholder="Nomor Izin Penyalur Alkes"
                      value={form.izin_pak}
                      onChange={(e) => setForm({ ...form, izin_pak: e.target.value })}
                    />
                    <div>
                      <Label htmlFor="izin_pak_expiry" className="text-xs text-slate-500">
                        Masa Berlaku s.d.
                      </Label>
                      <Input
                        id="izin_pak_expiry"
                        type="date"
                        className="h-8 text-xs mt-1 bg-white"
                        value={form.izin_pak_expiry}
                        onChange={(e) => setForm({ ...form, izin_pak_expiry: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="p-3 border rounded-lg space-y-2 bg-slate-50/60">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="cdob_ccp">No. Sertifikasi CDOB CCP</Label>
                      <div className="flex items-center gap-2">
                        {form.cdob_ccp_active && (
                          <LicenseExpiryBadge
                            expiry={form.cdob_ccp_expiry}
                            alertDays={Number(form.license_alert_days)}
                          />
                        )}
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={form.cdob_ccp_active}
                            onChange={(e) => setForm({ ...form, cdob_ccp_active: e.target.checked })}
                            className="rounded border-slate-300"
                          />
                          <span>{form.cdob_ccp_active ? 'Aktif' : 'Nonaktif'}</span>
                        </label>
                      </div>
                    </div>
                    <Input
                      id="cdob_ccp"
                      disabled={!form.cdob_ccp_active}
                      placeholder="Nomor Sertifikasi CDOB Cold Chain Product"
                      value={form.cdob_ccp}
                      onChange={(e) => setForm({ ...form, cdob_ccp: e.target.value })}
                    />
                    <div>
                      <Label htmlFor="cdob_ccp_expiry" className="text-xs text-slate-500">
                        Masa Berlaku s.d.
                      </Label>
                      <Input
                        id="cdob_ccp_expiry"
                        type="date"
                        disabled={!form.cdob_ccp_active}
                        className="h-8 text-xs mt-1 bg-white"
                        value={form.cdob_ccp_expiry}
                        onChange={(e) => setForm({ ...form, cdob_ccp_expiry: e.target.value })}
                      />
                    </div>
                    {!form.cdob_ccp_active && (
                      <p className="text-[11px] text-[var(--color-muted)]">
                        Nonaktif — tidak ditampilkan di kop dokumen/laporan dan tidak memicu peringatan kadaluwarsa.
                      </p>
                    )}
                  </div>

                  <div className="p-3 border rounded-lg space-y-2 bg-slate-50/60">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="cdob_lainnya">No. Sertifikasi CDOB Lainnya</Label>
                      <LicenseExpiryBadge
                        expiry={form.cdob_lainnya_expiry}
                        alertDays={Number(form.license_alert_days)}
                      />
                    </div>
                    <Input
                      id="cdob_lainnya"
                      placeholder="Nomor Sertifikasi CDOB Reguler / lainnya"
                      value={form.cdob_lainnya}
                      onChange={(e) => setForm({ ...form, cdob_lainnya: e.target.value })}
                    />
                    <div>
                      <Label htmlFor="cdob_lainnya_expiry" className="text-xs text-slate-500">
                        Masa Berlaku s.d.
                      </Label>
                      <Input
                        id="cdob_lainnya_expiry"
                        type="date"
                        className="h-8 text-xs mt-1 bg-white"
                        value={form.cdob_lainnya_expiry}
                        onChange={(e) => setForm({ ...form, cdob_lainnya_expiry: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="p-3 border rounded-lg space-y-2 bg-slate-50/60">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="cdakb_number">No. Sertifikasi CDAKB</Label>
                      <div className="flex items-center gap-2">
                        {form.cdakb_active && (
                          <LicenseExpiryBadge
                            expiry={form.cdakb_expiry}
                            alertDays={Number(form.license_alert_days)}
                          />
                        )}
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={form.cdakb_active}
                            onChange={(e) => setForm({ ...form, cdakb_active: e.target.checked })}
                            className="rounded border-slate-300"
                          />
                          <span>{form.cdakb_active ? 'Aktif' : 'Nonaktif'}</span>
                        </label>
                      </div>
                    </div>
                    <Input
                      id="cdakb_number"
                      disabled={!form.cdakb_active}
                      placeholder="Nomor Sertifikasi CDAKB (Alat Kesehatan)"
                      value={form.cdakb_number}
                      onChange={(e) => setForm({ ...form, cdakb_number: e.target.value })}
                    />
                    <div>
                      <Label htmlFor="cdakb_expiry" className="text-xs text-slate-500">
                        Masa Berlaku s.d.
                      </Label>
                      <Input
                        id="cdakb_expiry"
                        type="date"
                        disabled={!form.cdakb_active}
                        className="h-8 text-xs mt-1 bg-white"
                        value={form.cdakb_expiry}
                        onChange={(e) => setForm({ ...form, cdakb_expiry: e.target.value })}
                      />
                    </div>
                    {!form.cdakb_active && (
                      <p className="text-[11px] text-[var(--color-muted)]">
                        Nonaktif — tidak ditampilkan di kop dokumen/laporan dan tidak memicu peringatan kadaluwarsa.
                      </p>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Apoteker Penanggung Jawab (APJ)</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <Label htmlFor="apj_name">Nama APJ + Gelar</Label>
                  <Input
                    id="apj_name"
                    required
                    value={form.apj_name}
                    onChange={(e) => setForm({ ...form, apj_name: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="apj_sipa">No. SIPA APJ</Label>
                    <LicenseExpiryBadge
                      expiry={form.apj_sipa_expiry}
                      alertDays={Number(form.license_alert_days)}
                    />
                  </div>
                  <Input
                    id="apj_sipa"
                    required
                    value={form.apj_sipa}
                    onChange={(e) => setForm({ ...form, apj_sipa: e.target.value })}
                  />
                  <Input
                    type="date"
                    className="h-8 text-xs mt-1"
                    value={form.apj_sipa_expiry}
                    onChange={(e) => setForm({ ...form, apj_sipa_expiry: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="apj_stra">No. STRA APJ</Label>
                    {straLifetime ? (
                      form.apj_stra.trim() ? (
                        <Badge variant="success" className="text-[10px]">
                          SEUMUR HIDUP
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px] text-slate-500">
                          Belum diisi
                        </Badge>
                      )
                    ) : (
                      <LicenseExpiryBadge
                        expiry={form.apj_stra_expiry}
                        alertDays={Number(form.license_alert_days)}
                      />
                    )}
                  </div>
                  <Input
                    id="apj_stra"
                    placeholder="Nomor STRA (opsional)"
                    value={form.apj_stra}
                    onChange={(e) => setForm({ ...form, apj_stra: e.target.value })}
                  />
                  <label
                    htmlFor="apj_stra_lifetime"
                    className="flex items-center gap-1.5 pt-1 text-xs text-slate-700 cursor-pointer select-none"
                  >
                    <input
                      id="apj_stra_lifetime"
                      type="checkbox"
                      className="rounded border-slate-300"
                      checked={straLifetime}
                      onChange={(e) => {
                        const checked = e.target.checked
                        setStraLifetime(checked)
                        if (checked) {
                          setForm({ ...form, apj_stra_expiry: '' })
                        }
                      }}
                    />
                    <span>Berlaku Seumur Hidup (Tanpa Masa Berakhir)</span>
                  </label>
                  {straLifetime ? (
                    <p className="text-[11px] text-emerald-700 pt-0.5">
                      STRA berlaku seumur hidup — tidak terkena notifikasi kadaluarsa.
                    </p>
                  ) : (
                    <Input
                      id="apj_stra_expiry"
                      type="date"
                      className="h-8 text-xs mt-1"
                      value={form.apj_stra_expiry}
                      onChange={(e) => setForm({ ...form, apj_stra_expiry: e.target.value })}
                    />
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Penanggung Jawab Teknis (PJT) Alkes</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <Label htmlFor="pjt_alkes_name">Nama PJT Alkes + Gelar</Label>
                  <Input
                    id="pjt_alkes_name"
                    placeholder="Contoh: apt. Budi Santoso, S.Farm / Nama PJT Alkes"
                    value={form.pjt_alkes_name}
                    onChange={(e) => setForm({ ...form, pjt_alkes_name: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="pjt_alkes_sip">No. SIPA PJT Alkes</Label>
                    <LicenseExpiryBadge
                      expiry={form.pjt_alkes_sipa_expiry}
                      alertDays={Number(form.license_alert_days)}
                    />
                  </div>
                  <Input
                    id="pjt_alkes_sip"
                    placeholder="Nomor SIPA PJT Alkes"
                    value={form.pjt_alkes_sip}
                    onChange={(e) => setForm({ ...form, pjt_alkes_sip: e.target.value })}
                  />
                  <Input
                    type="date"
                    className="h-8 text-xs mt-1"
                    value={form.pjt_alkes_sipa_expiry}
                    onChange={(e) => setForm({ ...form, pjt_alkes_sipa_expiry: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="pjt_alkes_stra">No. STRA PJT Alkes</Label>
                    {pjtStraLifetime ? (
                      form.pjt_alkes_stra.trim() ? (
                        <Badge variant="success" className="text-[10px]">
                          SEUMUR HIDUP
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px] text-slate-500">
                          Belum diisi
                        </Badge>
                      )
                    ) : (
                      <LicenseExpiryBadge
                        expiry={form.pjt_alkes_stra_expiry}
                        alertDays={Number(form.license_alert_days)}
                      />
                    )}
                  </div>
                  <Input
                    id="pjt_alkes_stra"
                    placeholder="Nomor STRA PJT Alkes (opsional)"
                    value={form.pjt_alkes_stra}
                    onChange={(e) => setForm({ ...form, pjt_alkes_stra: e.target.value })}
                  />
                  <label
                    htmlFor="pjt_alkes_stra_lifetime"
                    className="flex items-center gap-1.5 pt-1 text-xs text-slate-700 cursor-pointer select-none"
                  >
                    <input
                      id="pjt_alkes_stra_lifetime"
                      type="checkbox"
                      className="rounded border-slate-300"
                      checked={pjtStraLifetime}
                      onChange={(e) => {
                        const checked = e.target.checked
                        setPjtStraLifetime(checked)
                        if (checked) {
                          setForm({ ...form, pjt_alkes_stra_expiry: '' })
                        }
                      }}
                    />
                    <span>Berlaku Seumur Hidup (Tanpa Masa Berakhir)</span>
                  </label>
                  {pjtStraLifetime ? (
                    <p className="text-[11px] text-emerald-700 pt-0.5">
                      STRA berlaku seumur hidup — tidak terkena notifikasi kadaluarsa.
                    </p>
                  ) : (
                    <Input
                      id="pjt_alkes_stra_expiry"
                      type="date"
                      className="h-8 text-xs mt-1"
                      value={form.pjt_alkes_stra_expiry}
                      onChange={(e) => setForm({ ...form, pjt_alkes_stra_expiry: e.target.value })}
                    />
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="rules" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Proteksi Expired Date (ED Guard)</CardTitle>
                <CardDescription>
                  Aturan jarak minimal ED pada Penerimaan Barang (GRN) ke rak salable, Pengeluaran FEFO (DO), dan pemantauan Batas Retur vendor di halaman Stok Kadaluarsa.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <Label htmlFor="min_ed_months_receive">Minimal Jarak ED Penerimaan (Bulan)</Label>
                    <Input
                      id="min_ed_months_receive"
                      type="number"
                      min={0}
                      required
                      value={form.min_ed_months_receive}
                      onChange={(e) =>
                        setForm({ ...form, min_ed_months_receive: Number(e.target.value) })
                      }
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Default 6 bulan. Berlaku untuk penerimaan GRN ke lokasi salable.
                    </p>
                  </div>

                  <div>
                    <Label htmlFor="min_ed_months_outbound">Minimal Jarak ED Pengeluaran FEFO (Bulan)</Label>
                    <Input
                      id="min_ed_months_outbound"
                      type="number"
                      min={0}
                      required
                      value={form.min_ed_months_outbound}
                      onChange={(e) =>
                        setForm({ ...form, min_ed_months_outbound: Number(e.target.value) })
                      }
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Default 3 bulan. Batch di bawah batas tidak dialokasikan keluar.
                    </p>
                  </div>

                  <div>
                    <Label htmlFor="default_return_window_days">Batas Retur Default (Hari sblm ED)</Label>
                    <Input
                      id="default_return_window_days"
                      type="number"
                      min={0}
                      required
                      value={form.default_return_window_days}
                      onChange={(e) =>
                        setForm({ ...form, default_return_window_days: Number(e.target.value) })
                      }
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Acuan fallback jika item tidak punya batas retur khusus.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <input
                    id="block_short_ed_receive"
                    type="checkbox"
                    checked={form.block_short_ed_receive}
                    onChange={(e) =>
                      setForm({ ...form, block_short_ed_receive: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <Label htmlFor="block_short_ed_receive" className="text-sm font-normal">
                    Blokir penerimaan GRN ke rak Salable jika jarak ED di bawah batas minimal (arahkan ke rak non-salable / karantina)
                  </Label>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Notifikasi & Validasi Izin Vendor / Customer</CardTitle>
                <CardDescription>
                  Kontrol peringatan dini izin mendekati tidak aktif serta pemblokiran transaksi terhadap mitra yang izinnya sudah expired.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="max-w-xs">
                  <Label htmlFor="license_alert_days">Notifikasi Izin Mendekati Expired (Hari Sebelumnya)</Label>
                  <Input
                    id="license_alert_days"
                    type="number"
                    min={0}
                    required
                    value={form.license_alert_days}
                    onChange={(e) =>
                      setForm({ ...form, license_alert_days: Number(e.target.value) })
                    }
                  />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="block_expired_license_tx"
                    type="checkbox"
                    checked={form.block_expired_license_tx}
                    onChange={(e) =>
                      setForm({ ...form, block_expired_license_tx: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-slate-300"
                  />
                  <Label htmlFor="block_expired_license_tx" className="text-sm font-normal">
                    Blokir pembuatan PO, Permintaan Barang, dan Pengeluaran (DO) jika izin Vendor atau Customer sudah expired
                  </Label>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Jadwal Stok Opname Berkala &amp; Daily Cycle Count</CardTitle>
                <CardDescription>
                  Atur pengingat Stok Opname berkala (misal setiap 14 hari) serta jadwal Daily Cycle Count harian (09:00, 18:00, atau keduanya).
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <Label htmlFor="opname_interval_days">Interval Stok Opname Berkala (Hari)</Label>
                    <Input
                      id="opname_interval_days"
                      type="number"
                      min={1}
                      max={365}
                      required
                      value={form.opname_interval_days}
                      onChange={(e) =>
                        setForm({ ...form, opname_interval_days: Number(e.target.value) || 14 })
                      }
                    />
                  </div>
                  <div>
                    <Label htmlFor="cycle_count_schedule">Frekuensi &amp; Jam Daily Cycle Count</Label>
                    <select
                      id="cycle_count_schedule"
                      className="mt-1 h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm"
                      value={form.cycle_count_schedule}
                      onChange={(e) =>
                        setForm({ ...form, cycle_count_schedule: e.target.value as CycleCountSchedule })
                      }
                    >
                      {CYCLE_COUNT_SCHEDULE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex flex-col gap-2 pt-1">
                  <div className="flex items-center gap-2">
                    <input
                      id="cycle_count_enabled"
                      type="checkbox"
                      checked={form.cycle_count_enabled}
                      onChange={(e) =>
                        setForm({ ...form, cycle_count_enabled: e.target.checked })
                      }
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    <Label htmlFor="cycle_count_enabled" className="text-sm font-normal">
                      Aktifkan pengingat Daily Cycle Count di Dashboard dan modul Stok Opname
                    </Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id="cycle_count_blind"
                      type="checkbox"
                      checked={form.cycle_count_blind}
                      onChange={(e) =>
                        setForm({ ...form, cycle_count_blind: e.target.checked })
                      }
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    <Label htmlFor="cycle_count_blind" className="text-sm font-normal">
                      Aktifkan mode Blind Count secara default saat memulai sesi hitung fisik
                    </Label>
                  </div>
                </div>
              </CardContent>
            </Card>

          </TabsContent>
        </Tabs>

        <div className="flex justify-end">
          <Button type="submit" disabled={saving || !canEdit} className="gap-2">
            {saving ? (
              <RefreshCw className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            {saving ? 'Menyimpan...' : 'Simpan Profil & Aturan Gudang'}
          </Button>
        </div>
      </form>
    </div>
  )
}
