import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { SESSION_COOKIE_NAME } from '@/lib/session-token'

export const dynamic = 'force-dynamic'

export async function GET() {
  const user = await getCurrentUser()
  if (!user) {
    const res = NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
    res.cookies.delete(SESSION_COOKIE_NAME)
    return res
  }
  return NextResponse.json({ ok: true })
}
