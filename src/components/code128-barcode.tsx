import React from 'react'
import { encodeCode128B } from '@/lib/code128'

interface Code128BarcodeProps {
  value: string
  height?: number
  quietZone?: number
  className?: string
  showText?: boolean
}

export default function Code128Barcode({
  value,
  height = 36,
  quietZone = 10,
  className = '',
  showText = true,
}: Code128BarcodeProps) {
  const encoded = encodeCode128B(value, quietZone)

  return (
    <div
      className={`border border-black px-2 py-1 bg-white inline-flex flex-col items-center ${className}`}
    >
      <svg
        viewBox={`0 0 ${encoded.totalModules} ${height}`}
        className="h-9 w-48 block"
        preserveAspectRatio="none"
        role="img"
        aria-label={`Barcode Code128 ${value}`}
        shapeRendering="crispEdges"
      >
        <rect x={0} y={0} width={encoded.totalModules} height={height} fill="#ffffff" />
        {encoded.bars.map((bar, idx) => (
          <rect
            key={idx}
            x={bar.x}
            y={0}
            width={bar.width}
            height={height}
            fill="#000000"
          />
        ))}
      </svg>
      {showText && (
        <span className="font-mono text-[10px] tracking-widest mt-0.5 font-semibold text-black">
          {value}
        </span>
      )}
    </div>
  )
}
