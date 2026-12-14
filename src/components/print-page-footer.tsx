import React from 'react'

export default function PrintPageFooter({
  docNumber,
  pageNumber,
  totalPages,
}: {
  docNumber: string
  pageNumber: number
  totalPages: number
}) {
  if (totalPages <= 1) return null

  return (
    <div className="mt-4 pt-1.5 border-t border-black flex items-center justify-between text-[10px] font-mono text-black">
      <span>
        {docNumber} &bull;{' '}
        {pageNumber < totalPages ? 'Bersambung ke halaman berikutnya' : 'Akhir Dokumen'}
      </span>
      <span className="font-bold">
        Halaman {pageNumber} / {totalPages}
      </span>
    </div>
  )
}
