import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { recordAuditLog } from '@/lib/audit'
import { SESSION_COOKIE_NAME } from '@/lib/session-token'

export async function POST() {
  try {
    const actor = await getCurrentUser()
    if (actor) {
      await recordAuditLog({
        actor,
        action: 'LOGOUT',
        entity_type: 'Auth',
        entity_id: actor.id,
        summary: `Logout oleh ${actor.username} (${actor.role})`,
      })
    }

    const response = NextResponse.json({ success: true })
    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: '',
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    })
    return response
  } catch (error: unknown) {
    return NextResponse.json(
      { success: false, error: (error as Error).message || 'Gagal logout' },
      { status: 500 }
    )
  }
}
