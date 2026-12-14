import type { Prisma, PrismaClient } from '@prisma/client'
import { prisma } from './prisma'
import type { SessionUserDTO } from './auth-types'

type AuditClient = PrismaClient | Prisma.TransactionClient

const REDACTED_KEYS = new Set([
  'password',
  'password_hash',
  'current_password',
  'new_password',
  'confirm_password',
  'token',
  'secret',
])

function sanitizeValue(val: unknown, depth = 0): unknown {
  if (val === null || val === undefined) return val
  if (depth > 4) return '[TRUNCATED]'
  if (val instanceof Date) return val.toISOString()
  if (Array.isArray(val)) return val.slice(0, 50).map((item) => sanitizeValue(item, depth + 1))
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>
    if (typeof obj.toNumber === 'function' && typeof obj.toFixed === 'function') {
      return Number((obj as { toString: () => string }).toString())
    }
    const clean: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(obj)) {
      const lower = k.toLowerCase()
      if (REDACTED_KEYS.has(lower)) {
        clean[k] = '[REDACTED]'
      } else if (lower === 'attachment_data' && typeof v === 'string' && v.length > 0) {
        clean[k] = `[ATTACHMENT ${v.length} bytes]`
      } else {
        clean[k] = sanitizeValue(v, depth + 1)
      }
    }
    return clean
  }
  if (typeof val === 'string' && val.length > 2000) {
    return `${val.slice(0, 2000)}...`
  }
  return val
}

function serializeAuditSnapshot(val: unknown): string | null {
  if (val === undefined || val === null) return null
  try {
    const json = JSON.stringify(sanitizeValue(val))
    return json.length > 8000 ? `${json.slice(0, 8000)}...` : json
  } catch {
    return null
  }
}

export async function recordAuditLog(
  entry: {
    actor: SessionUserDTO | null
    actor_override?: {
      username?: string
      full_name?: string
      role?: string
    }
    action: string
    entity_type: string
    entity_id?: string | number | null
    summary: string
    before_data?: unknown
    after_data?: unknown
  },
  client: AuditClient = prisma
): Promise<void> {
  try {
    await client.auditLog.create({
      data: {
        user_id: entry.actor?.id ?? null,
        username: entry.actor?.username || entry.actor_override?.username || 'system',
        user_name: entry.actor?.full_name || entry.actor_override?.full_name || 'System',
        user_role: entry.actor?.role || entry.actor_override?.role || 'SYSTEM',
        action: entry.action,
        entity_type: entry.entity_type,
        entity_id:
          entry.entity_id !== undefined && entry.entity_id !== null
            ? String(entry.entity_id)
            : null,
        summary: entry.summary,
        before_data: serializeAuditSnapshot(entry.before_data),
        after_data: serializeAuditSnapshot(entry.after_data),
      },
    })
  } catch {
    // Non-fatal fallback so logging never crashes primary business flow
  }
}
