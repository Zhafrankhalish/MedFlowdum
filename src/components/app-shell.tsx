'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Menu, ShieldAlert } from 'lucide-react'
import Sidebar from '@/components/sidebar'
import IdleLogoutWatcher from '@/components/idle-logout-watcher'
import ThemeToggle from '@/components/theme-toggle'
import type { SessionUserDTO } from '@/lib/auth-types'

export default function AppShell({
  children,
  currentUser = null,
}: {
  children: React.ReactNode
  currentUser?: SessionUserDTO | null
}) {
  const pathname = usePathname()
  const [hovered, setHovered] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [suppressHover, setSuppressHover] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setMobileOpen(false)
  }, [pathname])

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth >= 1024) setMobileOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false)
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('keydown', onKeyDown)
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
    }
  }, [])

  if (pathname === '/login' || !currentUser) {
    return <>{children}</>
  }

  const isCollapsed = !pinned && (!hovered || suppressHover)

  const handleTogglePin = () => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
    if (pinned) {
      setPinned(false)
      setHovered(false)
      setSuppressHover(true)
    } else {
      setPinned(true)
      setSuppressHover(false)
    }
  }

  const handleDesktopMouseEnter = () => {
    if (suppressHover) return
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
    hoverTimerRef.current = setTimeout(() => {
      setHovered(true)
    }, 45)
  }

  const handleDesktopMouseLeave = () => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
    setHovered(false)
    setSuppressHover(false)
  }

  const handleOpenPasswordSettings = () => {
    const buttons = document.querySelectorAll<HTMLButtonElement>('#account-settings-btn')
    if (typeof window !== 'undefined' && window.innerWidth < 1024 && buttons.length > 1) {
      setMobileOpen(true)
      buttons[1].click()
    } else {
      buttons[0]?.click()
    }
  }

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[var(--color-paper)] text-[var(--color-ink)] print:block print:h-auto print:overflow-visible print:bg-white print:text-black">
      <IdleLogoutWatcher />

      {/* Desktop responsive in-flow sidebar: main content smoothly adapts width (52px <-> 288px) */}
      <div className="no-print hidden lg:flex flex-shrink-0 h-screen">
        <Sidebar
          collapsed={isCollapsed}
          pinned={pinned}
          onTogglePin={handleTogglePin}
          onMouseEnter={handleDesktopMouseEnter}
          onMouseLeave={handleDesktopMouseLeave}
          currentUser={currentUser}
        />
      </div>

      {/* Mobile / Tablet (<1024px) backdrop + smooth slide-over drawer */}
      <div
        className={`no-print lg:hidden fixed inset-0 bg-black/40 z-30 transition-opacity duration-200 ${
          mobileOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        onClick={() => setMobileOpen(false)}
      />
      <div
        className={`no-print lg:hidden fixed inset-y-0 left-0 z-40 max-w-[85vw] flex-shrink-0 shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <Sidebar
          collapsed={false}
          pinned={true}
          onTogglePin={() => setMobileOpen(false)}
          onNavigate={() => setMobileOpen(false)}
          currentUser={currentUser}
        />
      </div>

      <main className="relative flex-1 h-screen overflow-y-auto overflow-x-hidden min-w-0 print:block print:h-auto print:overflow-visible">
        {/* Desktop (>=1024px) unified sticky top bar: combines default-password warning (if active) + ThemeToggle in 1 row */}
        <header
          className={`no-print hidden lg:flex sticky top-0 z-20 min-h-12 items-center gap-4 border-b px-6 py-2 backdrop-blur ${
            currentUser.using_default_password
              ? 'justify-between border-[var(--color-warn-border)] bg-[var(--color-warn-bg)]/95 text-[var(--color-warn-ink)]'
              : 'justify-end border-[var(--color-rule)] bg-[var(--color-paper)]/90'
          }`}
        >
          {currentUser.using_default_password && (
            <div
              role="status"
              data-testid="default-password-banner"
              className="flex items-center gap-2.5 min-w-0 text-xs xl:text-[13px]"
            >
              <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
              <span className="truncate">
                <strong className="font-semibold">Peringatan Keamanan:</strong> Akun{' '}
                <span className="font-mono font-semibold">@{currentUser.username}</span> masih
                menggunakan password bawaan sistem. Segera ganti password Anda.
              </span>
            </div>
          )}
          <div className="flex items-center gap-3 shrink-0">
            {currentUser.using_default_password && (
              <button
                type="button"
                onClick={handleOpenPasswordSettings}
                className="shrink-0 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-amber-700 transition-colors cursor-pointer"
              >
                Ganti Password Sekarang
              </button>
            )}
            <ThemeToggle />
          </div>
        </header>

        {/* Mobile & Tablet (<1024px) sticky top bar */}
        <header className="no-print lg:hidden sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-[var(--color-rule)] bg-[var(--color-surface)]/95 backdrop-blur px-4 py-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open sidebar"
              className="rounded-full p-2 text-[var(--color-ink-2)] hover:bg-[var(--color-surface-hover)] transition-colors"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-[var(--color-ink)] min-w-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo-mark-light.png"
                alt="MedFlow WMS"
                className="brand-logo-light h-7 w-7 object-contain shrink-0"
              />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo-mark-dark.png"
                alt="MedFlow WMS"
                className="brand-logo-dark h-7 w-7 object-contain shrink-0"
              />
              <span className="text-sm tracking-tight truncate">
                <span className="font-bold text-[var(--color-ink)]">MedFlow</span>{' '}
                <span className="font-normal text-[var(--color-coral)]">MedSupply</span>
              </span>
            </div>
          </div>
          <ThemeToggle />
        </header>
        {currentUser.using_default_password && (
          <div
            role="status"
            className="no-print lg:hidden border-b border-[var(--color-warn-border)] bg-[var(--color-warn-bg)] px-4 py-2.5 text-[var(--color-warn-ink)] flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0 text-xs">
              <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
              <span>
                <strong className="font-semibold">Peringatan Keamanan:</strong> Akun{' '}
                <span className="font-mono font-semibold">@{currentUser.username}</span> masih
                menggunakan password bawaan sistem. Segera ganti password Anda.
              </span>
            </div>
            <button
              type="button"
              onClick={handleOpenPasswordSettings}
              className="shrink-0 rounded-md bg-amber-600 px-3 py-1 text-xs font-semibold text-white shadow-xs hover:bg-amber-700 transition-colors cursor-pointer"
            >
              Ganti Password Sekarang
            </button>
          </div>
        )}
        {children}
      </main>
    </div>
  )
}
