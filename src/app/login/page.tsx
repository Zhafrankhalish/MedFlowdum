import { redirect } from 'next/navigation'
import { ensureDefaultUsers, getCurrentUser } from '@/lib/auth'
import { getDefaultLandingRoute } from '@/lib/auth-types'
import LoginClient from './login-client'

export const dynamic = 'force-dynamic'

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reason?: string }>
}) {
  await ensureDefaultUsers()
  const currentUser = await getCurrentUser()
  if (currentUser) {
    redirect(getDefaultLandingRoute(currentUser))
  }
  const resolved = await searchParams
  const rawNext = resolved?.next || '/'
  const nextPath = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/'
  const idleTimedOut = resolved?.reason === 'idle'
  const showDemoAccounts =
    process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_SHOW_DEMO_ACCOUNTS === 'true'
  return (
    <LoginClient
      nextPath={nextPath}
      idleTimedOut={idleTimedOut}
      showDemoAccounts={showDemoAccounts}
    />
  )
}
