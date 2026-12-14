'use client'

import React from 'react'
import Link from 'next/link'
import { AlertTriangle, RefreshCw, Home } from 'lucide-react'
import { Button } from '@/components/ui/button'

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="min-h-[75vh] flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-xl border border-rose-200 bg-white p-6 shadow-sm text-center space-y-4">
        <div className="mx-auto h-12 w-12 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-lg font-bold text-slate-900">Terjadi Kendala Saat Memuat Halaman</h2>
          <p className="text-xs text-slate-600">
            Sistem mengalami gangguan sementara saat memproses data halaman ini.
          </p>
        </div>
        {error?.message && (
          <div className="rounded-md bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] font-mono text-slate-700 break-words text-left">
            {error.message}
          </div>
        )}
        <div className="flex items-center justify-center gap-2 pt-1">
          <Button onClick={() => reset()} size="sm" className="gap-1.5">
            <RefreshCw className="h-4 w-4" /> Coba Muat Ulang
          </Button>
          <Link href="/">
            <Button variant="outline" size="sm" className="gap-1.5">
              <Home className="h-4 w-4" /> Dashboard
            </Button>
          </Link>
        </div>
      </div>
    </div>
  )
}
