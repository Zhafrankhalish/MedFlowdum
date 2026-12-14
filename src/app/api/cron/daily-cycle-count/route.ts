import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { ensureAutoDailyCycleCounts } from '@/lib/actions'
import { requireModuleAction } from '@/lib/auth'

export const dynamic = 'force-dynamic'

function isValidCronBearer(request: NextRequest): boolean {
  const configured = (process.env.WMS_CRON_SECRET || '').trim()
  if (!configured) return false
  const authHeader = (request.headers.get('authorization') || '').trim()
  if (!authHeader.startsWith('Bearer ')) return false
  const provided = authHeader.slice(7).trim()
  if (!provided || provided.length !== configured.length) return false
  try {
    return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(configured))
  } catch {
    return false
  }
}

async function authorizeCronRequest(request: NextRequest): Promise<boolean> {
  if (isValidCronBearer(request)) return true
  const guard = await requireModuleAction('STOCK_OPNAME', 'CONFIG')
  return guard.ok
}

export async function POST(request: NextRequest) {
  if (!(await authorizeCronRequest(request))) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }
  const createdCount = await ensureAutoDailyCycleCounts(process.env.WMS_CRON_SECRET)
  return NextResponse.json({ ok: true, createdCount })
}

export async function GET(request: NextRequest) {
  if (!(await authorizeCronRequest(request))) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }
  const createdCount = await ensureAutoDailyCycleCounts(process.env.WMS_CRON_SECRET)
  return NextResponse.json({ ok: true, createdCount })
}
