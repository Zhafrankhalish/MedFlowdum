'use client'

import React, { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { AlertCircle, Eye, EyeOff, Lock, User } from 'lucide-react'
import ThemeToggle from '@/components/theme-toggle'

const QUICK_ROLES = [
  { label: 'Admin', username: 'admin', pw: 'admin123', badge: 'Akses Penuh' },
  { label: 'APJ', username: 'apj', pw: 'apj123', badge: 'Izin & Audit' },
  { label: 'Kepala Gudang', username: 'kepala', pw: 'kepala123', badge: 'Operasional + Retur' },
  { label: 'Staff Gudang', username: 'staff', pw: 'staff123', badge: 'Operasional Harian' },
]

export default function LoginClient({
  nextPath,
  idleTimedOut = false,
  showDemoAccounts = false,
}: {
  nextPath: string
  idleTimedOut?: boolean
  showDemoAccounts?: boolean
}) {
  const router = useRouter()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setErrorMsg(null)

    try {
      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      })
      const json = (await resp.json()) as {
        success?: boolean
        error?: string
        defaultRoute?: string
      }
      if (!resp.ok || !json.success) {
        setErrorMsg(json.error || 'Gagal login. Periksa username dan password.')
        setLoading(false)
        return
      }
      const targetRoute = nextPath && nextPath !== '/' ? nextPath : json.defaultRoute || '/'
      router.push(targetRoute)
      router.refresh()
    } catch {
      setErrorMsg('Koneksi gagal saat menghubungi server.')
      setLoading(false)
    }
  }

  return (
    <div className="relative min-h-screen w-full bg-[var(--color-paper)] text-[var(--color-ink)] flex items-center justify-center p-4 transition-colors duration-200">
      <div className="fixed top-3.5 right-5 z-10">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-md space-y-5">
        <div className="flex flex-col items-center text-center space-y-2.5">
          <div className="h-16 w-16 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-rule)] p-2 shadow-sm flex items-center justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo-mark-light.png"
              alt="MedFlow WMS"
              className="brand-logo-light h-full w-full object-contain"
            />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo-mark-dark.png"
              alt="MedFlow WMS"
              className="brand-logo-dark h-full w-full object-contain"
            />
          </div>
          <h1 className="text-2xl tracking-tight">
            <span className="font-bold text-[var(--color-ink)]">MedFlow</span>{' '}
            <span className="font-normal text-[var(--color-coral)]">MedSupply</span>
          </h1>
        </div>

        <Card className="border-[var(--color-rule)] shadow-sm">
          <CardHeader className="pb-4">
            <CardTitle className="text-lg">Masuk ke Sistem Gudang</CardTitle>
            <CardDescription className="text-xs">
              Gunakan akun sesuai peran Anda. Semua aktivitas tercatat di Audit Trail.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {idleTimedOut && !errorMsg && (
              <div className="p-2.5 bg-amber-50 text-amber-900 border border-amber-200 rounded-md text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-amber-600 flex-shrink-0" />
                <span>Sesi berakhir otomatis karena idle lebih dari 5 menit. Silakan login kembali.</span>
              </div>
            )}
            {errorMsg && (
              <div className="p-2.5 bg-rose-50 text-rose-800 border border-rose-200 rounded-md text-xs flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-rose-600 flex-shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="login_username">Username</Label>
                <div className="relative">
                  <User className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
                  <Input
                    id="login_username"
                    required
                    autoComplete="username"
                    placeholder="Masukkan username (contoh: admin)"
                    className="pl-9"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="login_password">Password</Label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
                  <Input
                    id="login_password"
                    type={showPw ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    placeholder="Masukkan password"
                    className="pl-9 pr-10"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    aria-label={showPw ? 'Sembunyikan password' : 'Lihat password'}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                  >
                    {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? 'Memverifikasi...' : 'Masuk'}
              </Button>
            </form>

            {showDemoAccounts && (
              <div className="pt-3 border-t border-[var(--color-rule)]">
                <p className="text-[11px] font-medium text-[var(--color-muted)] mb-2">
                  Akun Default Sistem (klik untuk isi cepat — hanya mode non-production):
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {QUICK_ROLES.map((r) => (
                    <button
                      key={r.username}
                      type="button"
                      onClick={() => {
                        setUsername(r.username)
                        setPassword(r.pw)
                        setErrorMsg(null)
                      }}
                      className="text-left rounded-md border border-[var(--color-rule)] bg-[var(--color-surface)] px-2.5 py-1.5 hover:bg-[var(--color-surface-hover)] transition-colors"
                    >
                      <div className="text-xs font-semibold text-[var(--color-ink)]">{r.label}</div>
                      <div className="text-[10px] text-[var(--color-muted)] font-mono">
                        {r.username} / {r.pw}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
