import Link from 'next/link'
import { ShieldAlert, ArrowRight } from 'lucide-react'
import {
  getDefaultLandingRoute,
  getModuleDef,
  getModuleLabel,
  getUserRoleLabel,
  type ModuleKey,
  type SessionUserDTO,
} from '@/lib/auth-types'

export default function ModuleAccessDenied({
  moduleKey,
  user,
}: {
  moduleKey: ModuleKey
  user: SessionUserDTO
}) {
  const deniedLabel = getModuleLabel(moduleKey)
  const fallbackHref = getDefaultLandingRoute(user)
  const showFallbackButton =
    user.allowed_modules.length > 0 && fallbackHref !== getModuleDef(moduleKey).href

  return (
    <div className="p-8 max-w-3xl mx-auto">
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-rose-950 space-y-4 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="h-10 w-10 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center flex-shrink-0">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-rose-950">Akses Ditolak</h1>
            <p className="text-sm text-rose-900">
              Akun <span className="font-mono font-semibold">@{user.username}</span> ({user.role_label || getUserRoleLabel(user.role)})
              tidak memiliki izin untuk membuka modul <strong>{deniedLabel}</strong>.
            </p>
            <p className="text-xs text-rose-700">
              Hubungi Administrator Sistem di menu Manajemen Pengguna jika Anda membutuhkan akses ke modul ini.
            </p>
          </div>
        </div>

        {showFallbackButton && (
          <div className="pt-1">
            <Link
              href={fallbackHref}
              className="inline-flex items-center gap-1.5 rounded-md bg-rose-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-rose-800 transition-colors"
            >
              <span>Kembali ke Modul yang Diizinkan</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        )}
      </div>
    </div>
  )
}
