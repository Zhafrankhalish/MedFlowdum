import Link from 'next/link'
import { FileQuestion, Home } from 'lucide-react'
import { Button } from '@/components/ui/button'

export default function NotFoundPage() {
  return (
    <div className="min-h-[75vh] flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-xl border border-slate-200 bg-white p-6 shadow-sm text-center space-y-4">
        <div className="mx-auto h-12 w-12 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center">
          <FileQuestion className="h-6 w-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-lg font-bold text-slate-900">Halaman Tidak Ditemukan (404)</h2>
          <p className="text-xs text-slate-600">
            Alamat menu atau dokumen yang Anda tuju tidak tersedia atau telah dipindahkan.
          </p>
        </div>
        <div className="pt-1">
          <Link href="/">
            <Button size="sm" className="gap-1.5">
              <Home className="h-4 w-4" /> Kembali ke Dashboard
            </Button>
          </Link>
        </div>
      </div>
    </div>
  )
}
