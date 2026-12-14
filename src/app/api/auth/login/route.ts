import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import {
  buildSessionDTO,
  ensureDefaultUsers,
  getRoleDefinitionByCode,
  hashPassword,
  verifyPassword,
} from '@/lib/auth'
import { getDefaultLandingRoute } from '@/lib/auth-types'
import { recordAuditLog } from '@/lib/audit'
import {
  LOGIN_MAX_ATTEMPTS,
  LOGIN_USER_MAX_ATTEMPTS,
  buildLoginRateLimitKey,
  buildUsernameRateLimitKey,
  checkLoginRateLimit,
  clearLoginFailures,
  extractClientIp,
  recordLoginFailure,
} from '@/lib/rate-limit'
import {
  SESSION_COOKIE_NAME,
  computePasswordHashTag,
  signSessionToken,
} from '@/lib/session-token'

// Precomputed dummy scrypt hash so unknown usernames incur identical scrypt cost (mitigates timing enumeration)
const TIMING_DUMMY_HASH = hashPassword('wms-timing-guard-dummy-password')

export async function POST(request: NextRequest) {
  try {
    await ensureDefaultUsers()
    const body = (await request.json().catch(() => ({}))) as {
      username?: string
      password?: string
    }
    const username = (body.username || '').trim().toLowerCase()
    const password = body.password || ''

    if (!username || !password) {
      return NextResponse.json(
        { success: false, error: 'Username dan password wajib diisi' },
        { status: 400 }
      )
    }

    const clientIp = extractClientIp(request.headers)
    const rateKey = buildLoginRateLimitKey(clientIp, username)
    const userRateKey = buildUsernameRateLimitKey(username)
    const rateCheck = checkLoginRateLimit(rateKey)
    const userRateCheck = checkLoginRateLimit(userRateKey, Date.now(), LOGIN_USER_MAX_ATTEMPTS)

    if (!rateCheck.allowed || !userRateCheck.allowed) {
      const activeBlock = !rateCheck.allowed ? rateCheck : userRateCheck
      await recordAuditLog({
        actor: null,
        actor_override: {
          username,
          full_name: `Blocked IP (${clientIp})`,
          role: 'ANONYMOUS',
        },
        action: 'LOGIN_RATE_LIMITED',
        entity_type: 'Auth',
        entity_id: username,
        summary: `Login diblokir sementara (rate limit) untuk "${username}" dari IP ${clientIp}`,
        after_data: {
          username,
          ip: clientIp,
          attempts: activeBlock.attempts,
          retry_after_seconds: activeBlock.retryAfterSeconds,
        },
      })
      const waitMinutes = Math.max(1, Math.ceil(activeBlock.retryAfterSeconds / 60))
      return NextResponse.json(
        {
          success: false,
          error: `Terlalu banyak percobaan login gagal. Silakan coba lagi dalam ${waitMinutes} menit.`,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(activeBlock.retryAfterSeconds) },
        }
      )
    }

    const user = await prisma.user.findUnique({ where: { username } })
    const passwordValid = user
      ? verifyPassword(password, user.password_hash)
      : (verifyPassword(password, TIMING_DUMMY_HASH), false)

    if (!user || !passwordValid) {
      const failStatus = recordLoginFailure(rateKey)
      recordLoginFailure(userRateKey, Date.now(), LOGIN_USER_MAX_ATTEMPTS)
      await recordAuditLog({
        actor: null,
        actor_override: {
          username,
          full_name: user?.full_name || `Unauthenticated (${clientIp})`,
          role: user?.role || 'ANONYMOUS',
        },
        action: 'LOGIN_FAILED',
        entity_type: 'Auth',
        entity_id: user?.id ?? username,
        summary: `Gagal login untuk username "${username}" dari IP ${clientIp} (percobaan ${failStatus.attempts}/${LOGIN_MAX_ATTEMPTS})`,
        after_data: {
          username,
          ip: clientIp,
          reason: !user ? 'USER_NOT_FOUND' : 'INVALID_PASSWORD',
          attempts: failStatus.attempts,
          remaining_attempts: failStatus.remaining,
        },
      })
      return NextResponse.json(
        { success: false, error: 'Username atau password salah' },
        { status: 401 }
      )
    }

    if (!user.is_active) {
      const failStatus = recordLoginFailure(rateKey)
      await recordAuditLog({
        actor: null,
        actor_override: {
          username: user.username,
          full_name: user.full_name,
          role: user.role,
        },
        action: 'LOGIN_FAILED',
        entity_type: 'Auth',
        entity_id: user.id,
        summary: `Percobaan login ke akun nonaktif "${user.username}" dari IP ${clientIp}`,
        after_data: {
          username: user.username,
          ip: clientIp,
          reason: 'ACCOUNT_INACTIVE',
          attempts: failStatus.attempts,
        },
      })
      return NextResponse.json(
        { success: false, error: 'Akun Anda dinonaktifkan. Hubungi Administrator.' },
        { status: 403 }
      )
    }

    clearLoginFailures(rateKey)
    clearLoginFailures(userRateKey)

    await prisma.user.update({
      where: { id: user.id },
      data: { last_login_at: new Date() },
    })

    const roleDef = await getRoleDefinitionByCode(user.role)
    const sessionUser = buildSessionDTO(user, roleDef)

    await recordAuditLog({
      actor: sessionUser,
      action: 'LOGIN',
      entity_type: 'Auth',
      entity_id: user.id,
      summary: `Login berhasil oleh ${user.username} (${sessionUser.role})`,
      after_data: {
        username: user.username,
        role: sessionUser.role,
        ip: clientIp,
        using_default_password: Boolean(sessionUser.using_default_password),
      },
    })

    const pvh = await computePasswordHashTag(user.password_hash)
    const token = await signSessionToken(user.id, pvh)
    const defaultRoute = getDefaultLandingRoute(sessionUser)
    const response = NextResponse.json({ success: true, user: sessionUser, defaultRoute })
    // Session-only cookie (no maxAge/expires) so closing browser requires login again
    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: token,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: process.env.NODE_ENV === 'production',
    })
    return response
  } catch (error: unknown) {
    return NextResponse.json(
      { success: false, error: (error as Error).message || 'Gagal memproses login' },
      { status: 500 }
    )
  }
}
