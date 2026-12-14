'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Search, X } from 'lucide-react'

export interface SearchableOption {
  value: string
  label: string
  sublabel?: string
  searchText?: string
  disabled?: boolean
}

interface SearchableSelectProps {
  options: SearchableOption[]
  value: string
  onChange: (value: string) => void
  placeholder?: string
  searchPlaceholder?: string
  emptyMessage?: string
  disabled?: boolean
  className?: string
  ariaLabel?: string
}

const MAX_RENDERED_OPTIONS = 80

export default function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = 'Pilih item...',
  searchPlaceholder = 'Cari kode SKU atau nama item...',
  emptyMessage = 'Item tidak ditemukan',
  disabled = false,
  className = '',
  ariaLabel,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlightIdx, setHighlightIdx] = useState(0)
  const [coords, setCoords] = useState<{ top: number; left: number; width: number; openUp: boolean } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value) || null,
    [options, value]
  )

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    const tokens = q.split(/\s+/).filter(Boolean)
    return options.filter((o) => {
      const hay = `${o.label} ${o.sublabel || ''} ${o.searchText || ''}`.toLowerCase()
      return tokens.every((t) => hay.includes(t))
    })
  }, [options, query])

  const visibleOptions = useMemo(
    () => filteredOptions.slice(0, MAX_RENDERED_OPTIONS),
    [filteredOptions]
  )

  const updatePosition = () => {
    if (!triggerRef.current) return
    const rect = triggerRef.current.getBoundingClientRect()
    const spaceBelow = window.innerHeight - rect.bottom
    const openUp = spaceBelow < 260 && rect.top > spaceBelow
    setCoords({
      top: openUp ? rect.top - 4 : rect.bottom + 4,
      left: rect.left,
      width: Math.max(rect.width, 280),
      openUp,
    })
  }

  useEffect(() => {
    if (!open) return
    updatePosition()
    setHighlightIdx(0)
    const timer = setTimeout(() => inputRef.current?.focus(), 10)

    const onDocMouseDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
    }
    const onScrollOrResize = () => updatePosition()

    document.addEventListener('mousedown', onDocMouseDown)
    window.addEventListener('resize', onScrollOrResize)
    window.addEventListener('scroll', onScrollOrResize, true)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('mousedown', onDocMouseDown)
      window.removeEventListener('resize', onScrollOrResize)
      window.removeEventListener('scroll', onScrollOrResize, true)
    }
  }, [open])

  const handleSelect = (opt: SearchableOption) => {
    if (opt.disabled) return
    onChange(opt.value)
    setOpen(false)
    setQuery('')
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setHighlightIdx((i) => Math.min(visibleOptions.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setHighlightIdx((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const target = visibleOptions[highlightIdx]
      if (target) handleSelect(target)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setOpen(false)
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => {
          if (disabled) return
          setOpen((v) => !v)
        }}
        className={`w-full flex items-center justify-between gap-2 border border-slate-300 rounded-md px-2 py-1.5 text-xs text-left transition-colors ${
          disabled
            ? 'bg-slate-100 text-slate-500 cursor-not-allowed'
            : 'bg-white hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500'
        } ${className}`}
      >
        <span className={`truncate ${selectedOption ? 'text-slate-900' : 'text-slate-400'}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
      </button>

      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: 'fixed',
              left: Math.min(coords.left, window.innerWidth - coords.width - 8),
              width: Math.min(coords.width, window.innerWidth - 16),
              ...(coords.openUp
                ? { bottom: window.innerHeight - coords.top }
                : { top: coords.top }),
              zIndex: 9999,
            }}
            className="rounded-md border border-slate-200 bg-white shadow-xl overflow-hidden"
          >
            <div className="flex items-center gap-1.5 border-b border-slate-200 px-2.5 py-1.5 bg-slate-50">
              <Search className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setHighlightIdx(0)
                }}
                onKeyDown={handleKeyDown}
                placeholder={searchPlaceholder}
                className="w-full bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('')
                    inputRef.current?.focus()
                  }}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="max-h-60 overflow-y-auto py-1">
              {visibleOptions.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-400">{emptyMessage}</div>
              ) : (
                visibleOptions.map((opt, idx) => {
                  const isSelected = opt.value === value
                  const isHighlighted = idx === highlightIdx
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={opt.disabled}
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onClick={() => handleSelect(opt)}
                      className={`w-full flex items-start justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors ${
                        opt.disabled
                          ? 'opacity-50 cursor-not-allowed'
                          : isHighlighted
                            ? 'bg-blue-50 text-blue-900'
                            : 'text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className={`truncate ${isSelected ? 'font-semibold text-blue-700' : 'font-medium'}`}>
                          {opt.label}
                        </div>
                        {opt.sublabel && (
                          <div className="text-[10.5px] text-slate-500 truncate">{opt.sublabel}</div>
                        )}
                      </div>
                      {isSelected && <Check className="h-3.5 w-3.5 text-blue-600 shrink-0 mt-0.5" />}
                    </button>
                  )
                })
              )}
            </div>

            {filteredOptions.length > MAX_RENDERED_OPTIONS && (
              <div className="border-t border-slate-100 bg-slate-50 px-2.5 py-1 text-[10px] text-slate-500 text-center">
                Menampilkan {MAX_RENDERED_OPTIONS} dari {filteredOptions.length} item — ketik untuk mempersempit pencarian
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  )
}
