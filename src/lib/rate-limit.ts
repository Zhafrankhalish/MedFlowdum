export const LOGIN_MAX_ATTEMPTS = 5
export const LOGIN_USER_MAX_ATTEMPTS = 15
export const LOGIN_WINDOW_MS = 15 * 60 * 1000 // 15 minutes

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  retryAfterSeconds: number
  attempts: number
}

const MAX_TRACKED_KEYS = 5000

const globalForRateLimit = globalThis as unknown as {
  __wmsLoginRateLimitStore?: Map<string, number[]>
}

function getStore(): Map<string, number[]> {
  if (!globalForRateLimit.__wmsLoginRateLimitStore) {
    globalForRateLimit.__wmsLoginRateLimitStore = new Map<string, number[]>()
  }
  return globalForRateLimit.__wmsLoginRateLimitStore
}

function pruneKey(
  store: Map<string, number[]>,
  key: string,
  now: number,
  windowMs: number
): number[] {
  const existing = store.get(key)
  if (!existing || existing.length === 0) {
    if (existing) store.delete(key)
    return []
  }
  const cutoff = now - windowMs
  const active = existing.filter((ts) => ts > cutoff)
  if (active.length === 0) {
    store.delete(key)
  } else if (active.length !== existing.length) {
    store.set(key, active)
  }
  return active
}

function pruneExpiredIfOversized(store: Map<string, number[]>, now: number, windowMs: number) {
  if (store.size <= MAX_TRACKED_KEYS) return
  const cutoff = now - windowMs
  for (const [k, timestamps] of store.entries()) {
    const active = timestamps.filter((ts) => ts > cutoff)
    if (active.length === 0) {
      store.delete(k)
    } else {
      store.set(k, active)
    }
  }
}

export function extractClientIp(headers: Headers): string {
  // Only trust proxy forwarding headers when explicitly deployed behind a trusted reverse proxy
  if (process.env.WMS_TRUST_PROXY === 'true') {
    const forwarded = headers.get('x-forwarded-for')
    if (forwarded) {
      const first = forwarded.split(',')[0]?.trim()
      if (first) return first.slice(0, 64)
    }
    const realIp = headers.get('x-real-ip')?.trim()
    if (realIp) return realIp.slice(0, 64)
  }
  return 'direct'
}

export function buildLoginRateLimitKey(ip: string, username: string): string {
  const safeIp = (ip || 'direct').trim() || 'direct'
  const safeUser = (username || '').trim().toLowerCase() || 'unknown'
  return `${safeIp}:${safeUser}`
}

export function buildUsernameRateLimitKey(username: string): string {
  const safeUser = (username || '').trim().toLowerCase() || 'unknown'
  return `user:${safeUser}`
}

export function checkLoginRateLimit(
  key: string,
  now: number = Date.now(),
  maxAttempts: number = LOGIN_MAX_ATTEMPTS,
  windowMs: number = LOGIN_WINDOW_MS
): RateLimitResult {
  const store = getStore()
  const active = pruneKey(store, key, now, windowMs)
  if (active.length >= maxAttempts) {
    const oldestInWindow = active[0]
    const retryAfterSeconds = Math.max(1, Math.ceil((oldestInWindow + windowMs - now) / 1000))
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
      attempts: active.length,
    }
  }
  return {
    allowed: true,
    remaining: Math.max(0, maxAttempts - active.length),
    retryAfterSeconds: 0,
    attempts: active.length,
  }
}

export function recordLoginFailure(
  key: string,
  now: number = Date.now(),
  maxAttempts: number = LOGIN_MAX_ATTEMPTS,
  windowMs: number = LOGIN_WINDOW_MS
): RateLimitResult {
  const store = getStore()
  pruneExpiredIfOversized(store, now, windowMs)
  const active = pruneKey(store, key, now, windowMs)
  active.push(now)
  store.set(key, active)

  if (active.length >= maxAttempts) {
    const oldestInWindow = active[0]
    const retryAfterSeconds = Math.max(1, Math.ceil((oldestInWindow + windowMs - now) / 1000))
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds,
      attempts: active.length,
    }
  }

  return {
    allowed: true,
    remaining: Math.max(0, maxAttempts - active.length),
    retryAfterSeconds: 0,
    attempts: active.length,
  }
}

export function clearLoginFailures(key: string): void {
  getStore().delete(key)
}
