'use client'

import { useEffect, useRef } from 'react'

const IDLE_LIMIT_MS = 5 * 60 * 1000 // 5 minutes
const PING_THROTTLE_MS = 45 * 1000
const STORAGE_KEY = 'wms_last_active_at'

export default function IdleLogoutWatcher() {
  const lastActiveRef = useRef<number>(Date.now())
  const lastPingRef = useRef<number>(Date.now())
  const loggingOutRef = useRef<boolean>(false)

  useEffect(() => {
    const now = Date.now()
    lastActiveRef.current = now
    lastPingRef.current = now
    try {
      localStorage.setItem(STORAGE_KEY, String(now))
    } catch {
      // ignore storage errors
    }

    const triggerLogout = async () => {
      if (loggingOutRef.current) return
      loggingOutRef.current = true
      try {
        await fetch('/api/auth/logout', { method: 'POST' })
      } catch {
        // ignore network error on logout
      }
      window.location.href = '/login?reason=idle'
    }

    const markActive = () => {
      if (loggingOutRef.current) return
      const ts = Date.now()
      lastActiveRef.current = ts
      try {
        localStorage.setItem(STORAGE_KEY, String(ts))
      } catch {
        // ignore
      }
      if (ts - lastPingRef.current >= PING_THROTTLE_MS) {
        lastPingRef.current = ts
        fetch('/api/auth/ping', { method: 'GET', cache: 'no-store' })
          .then((res) => {
            if (res.status === 401) {
              triggerLogout()
            }
          })
          .catch(() => {})
      }
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && e.newValue) {
        const parsed = Number(e.newValue)
        if (!isNaN(parsed) && parsed > lastActiveRef.current) {
          lastActiveRef.current = parsed
        }
      }
    }

    const events: (keyof WindowEventMap)[] = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'click',
    ]
    for (const ev of events) {
      window.addEventListener(ev, markActive, { passive: true })
    }
    window.addEventListener('storage', onStorage)

    const timer = window.setInterval(() => {
      let latest = lastActiveRef.current
      try {
        const stored = Number(localStorage.getItem(STORAGE_KEY) || '0')
        if (!isNaN(stored) && stored > latest) {
          latest = stored
          lastActiveRef.current = stored
        }
      } catch {
        // ignore
      }
      if (Date.now() - latest >= IDLE_LIMIT_MS) {
        triggerLogout()
      }
    }, 5000)

    return () => {
      for (const ev of events) {
        window.removeEventListener(ev, markActive)
      }
      window.removeEventListener('storage', onStorage)
      window.clearInterval(timer)
    }
  }, [])

  return null
}
