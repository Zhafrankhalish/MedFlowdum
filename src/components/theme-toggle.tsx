'use client'

import { useEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import { cn } from '@/lib/utils'

const STORAGE_KEY = 'swc-theme'
const SYNC_EVENT = 'swc-theme-change'

type ThemeMode = 'light' | 'dark'

function readEffectiveTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light'
  const attr = document.documentElement.getAttribute('data-theme')
  if (attr === 'dark' || attr === 'light') return attr
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    if (saved === 'dark' || saved === 'light') return saved
  } catch {
    // ignore storage restrictions
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function applyThemeToDom(theme: ThemeMode) {
  document.documentElement.setAttribute('data-theme', theme)
  if (theme === 'dark') {
    document.documentElement.classList.add('dark')
  } else {
    document.documentElement.classList.remove('dark')
  }
}

/**
 * Accessible Dark/Light Mode Pill Toggle Switch (Tim Silva Dribbble #14199649 A11y Pattern):
 * - Icon-only pill switch (no visible text label; full screen-reader aria-label & role="switch")
 * - Respects OS prefers-color-scheme on first visit + live matchMedia listener
 * - Persists manual override in localStorage and syncs across all mounted toggles
 */
export default function ThemeToggle({ className }: { className?: string }) {
  const [theme, setTheme] = useState<ThemeMode>('light')
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    const initial = readEffectiveTheme()
    setTheme(initial)
    applyThemeToDom(initial)
    setMounted(true)

    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')

    const handleSystemChange = (event: MediaQueryListEvent) => {
      try {
        const manual = window.localStorage.getItem(STORAGE_KEY)
        if (manual === 'light' || manual === 'dark') return
      } catch {
        // proceed with OS update
      }
      const next: ThemeMode = event.matches ? 'dark' : 'light'
      applyThemeToDom(next)
      setTheme(next)
    }

    const handleSync = () => {
      setTheme(readEffectiveTheme())
    }

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return
      const next = readEffectiveTheme()
      applyThemeToDom(next)
      setTheme(next)
    }

    mq?.addEventListener?.('change', handleSystemChange)
    window.addEventListener(SYNC_EVENT, handleSync)
    window.addEventListener('storage', handleStorage)

    return () => {
      mq?.removeEventListener?.('change', handleSystemChange)
      window.removeEventListener(SYNC_EVENT, handleSync)
      window.removeEventListener('storage', handleStorage)
    }
  }, [])

  const isDark = mounted ? theme === 'dark' : false

  const handleToggle = () => {
    const next: ThemeMode = isDark ? 'light' : 'dark'
    applyThemeToDom(next)
    setTheme(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // ignore storage restrictions
    }
    window.dispatchEvent(new Event(SYNC_EVENT))
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label={isDark ? 'Ubah ke mode terang' : 'Ubah ke mode gelap'}
      title={isDark ? 'Ubah ke mode terang' : 'Ubah ke mode gelap'}
      onClick={handleToggle}
      className={cn(
        'relative inline-flex h-[28px] w-[52px] shrink-0 items-center rounded-full p-[3px] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-paper)]',
        isDark
          ? 'bg-[#38231d] ring-1 ring-inset ring-[#5c372d]'
          : 'bg-[#e7e1d8] ring-1 ring-inset ring-[#d2cabf]',
        className
      )}
    >
      {/* Subtle dual-state track icons */}
      <Sun
        aria-hidden="true"
        className={cn(
          'h-3.5 w-3.5 ml-1 transition-opacity duration-150',
          isDark ? 'opacity-50 text-[#e4beb3]' : 'opacity-0'
        )}
      />
      <Moon
        aria-hidden="true"
        className={cn(
          'h-3.5 w-3.5 ml-auto mr-1 transition-opacity duration-150',
          isDark ? 'opacity-0' : 'opacity-60 text-[#7d756c]'
        )}
      />

      {/* Sliding circular thumb */}
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute left-[3px] top-[3px] flex h-[22px] w-[22px] items-center justify-center rounded-full shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
          isDark
            ? 'translate-x-[24px] bg-[var(--color-coral)] text-[#1a1210]'
            : 'translate-x-0 bg-[#fcfbf9] text-[#c25236]'
        )}
      >
        {isDark ? <Moon className="h-3 w-3" /> : <Sun className="h-3 w-3" />}
      </span>
    </button>
  )
}
