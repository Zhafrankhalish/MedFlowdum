export const SESSION_COOKIE_NAME = 'wms_session'
export const SESSION_IDLE_TIMEOUT_SECONDS = 60 * 5 // 5 minutes idle timeout
export const SESSION_MAX_AGE_SECONDS = SESSION_IDLE_TIMEOUT_SECONDS
export const MIN_PRODUCTION_SECRET_LENGTH = 32

const DEV_FALLBACK_SESSION_SECRET = 'medflow-wms-cdob-local-session-secret-v1'

export function resolveSessionSecret(
  envSecret: string | undefined = process.env.WMS_SESSION_SECRET,
  nodeEnv: string | undefined = process.env.NODE_ENV
): string {
  const trimmed = (envSecret || '').trim()
  if (nodeEnv === 'production') {
    if (!trimmed || trimmed.length < MIN_PRODUCTION_SECRET_LENGTH) {
      throw new Error(
        `[Security] WMS_SESSION_SECRET wajib diset minimal ${MIN_PRODUCTION_SECRET_LENGTH} karakter pada environment production.`
      )
    }
    if (trimmed === DEV_FALLBACK_SESSION_SECRET) {
      throw new Error(
        '[Security] WMS_SESSION_SECRET pada production tidak boleh menggunakan nilai fallback development.'
      )
    }
    return trimmed
  }
  return trimmed || DEV_FALLBACK_SESSION_SECRET
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4)
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    return bytes
  } catch {
    return null
  }
}

async function getHmacKey(): Promise<CryptoKey> {
  const secret = resolveSessionSecret()
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
}

async function hmacSign(payloadB64: string): Promise<string> {
  const key = await getHmacKey()
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64))
  return toBase64Url(new Uint8Array(sig))
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

export async function computePasswordHashTag(passwordHash: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(passwordHash || ''))
  const bytes = new Uint8Array(digest)
  let hex = ''
  for (let i = 0; i < 6; i++) {
    hex += bytes[i].toString(16).padStart(2, '0')
  }
  return hex
}

export async function signSessionToken(uid: number, pvh?: string): Promise<string> {
  const exp = Date.now() + SESSION_MAX_AGE_SECONDS * 1000
  const payload = pvh ? { uid, exp, pvh } : { uid, exp }
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)))
  const sigB64 = await hmacSign(payloadB64)
  return `${payloadB64}.${sigB64}`
}

export async function verifySessionToken(
  token: string | undefined | null
): Promise<{ uid: number; exp: number; pvh?: string } | null> {
  resolveSessionSecret()
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [payloadB64, sigB64] = parts
  if (!payloadB64 || !sigB64) return null

  const expectedSig = await hmacSign(payloadB64)
  if (!constantTimeEqual(sigB64, expectedSig)) return null

  const rawBytes = fromBase64Url(payloadB64)
  if (!rawBytes) return null

  try {
    const parsed = JSON.parse(decoder.decode(rawBytes)) as {
      uid?: unknown
      exp?: unknown
      pvh?: unknown
    }
    if (
      typeof parsed.uid !== 'number' ||
      !Number.isInteger(parsed.uid) ||
      parsed.uid <= 0 ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now() ||
      typeof parsed.pvh !== 'string' ||
      parsed.pvh.length !== 12
    ) {
      return null
    }
    return { uid: parsed.uid, exp: parsed.exp, pvh: parsed.pvh }
  } catch {
    return null
  }
}
