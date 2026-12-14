import { NextRequest, NextResponse } from 'next/server'
import {
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifySessionToken,
} from '@/lib/session-token'

const PUBLIC_PATHS = ['/login', '/api/auth/login', '/api/auth/logout', '/api/cron/daily-cycle-count']

export async function middleware(request: NextRequest) {
  // Defense-in-depth against CVE-2025-29927 header spoofing
  if (request.headers.has('x-middleware-subrequest')) {
    return new NextResponse('Forbidden', { status: 403 })
  }

  const { pathname } = request.nextUrl

  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/favicon.ico') ||
    pathname === '/logo.png' ||
    (!pathname.startsWith('/api/') && /\.(?:png|jpg|jpeg|svg|ico|css|js|woff2?)$/i.test(pathname))
  ) {
    return NextResponse.next()
  }

  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value
  const session = await verifySessionToken(token)

  if (!session && !isPublic) {
    if (pathname.startsWith('/api/')) {
      const res = NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
      if (token) res.cookies.delete(SESSION_COOKIE_NAME)
      return res
    }
    const loginUrl = new URL('/login', request.url)
    if (token) {
      loginUrl.searchParams.set('reason', 'idle')
    }
    if (pathname !== '/' && pathname !== '/login') {
      loginUrl.searchParams.set('next', pathname)
    }
    const res = NextResponse.redirect(loginUrl)
    if (token) res.cookies.delete(SESSION_COOKIE_NAME)
    return res
  }

  if (session && (pathname === '/expiry' || pathname.startsWith('/expiry/'))) {
    return NextResponse.redirect(new URL('/adjustment-stock', request.url))
  }

  const res = NextResponse.next()
  if (session && pathname !== '/api/auth/logout' && pathname !== '/login') {
    const refreshed = await signSessionToken(session.uid, session.pvh)
    res.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: refreshed,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: process.env.NODE_ENV === 'production',
    })
  }
  return res
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|logo.png).*)'],
}
