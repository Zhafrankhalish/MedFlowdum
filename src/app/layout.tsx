import type { Metadata } from 'next'
import { Plus_Jakarta_Sans } from 'next/font/google'
import './globals.css'
import AppShell from '@/components/app-shell'
import { ensureDefaultUsers, getCurrentUser } from '@/lib/auth'

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-ui',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'MedFlow WMS',
  description: 'MedFlow WMS — Warehouse Management System',
}

const THEME_INIT_SCRIPT = `(function(){try{var k='swc-theme';var s=localStorage.getItem(k);var d=s==='dark'||(s!=='light'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);var t=d?'dark':'light';document.documentElement.setAttribute('data-theme',t);if(d){document.documentElement.classList.add('dark')}else{document.documentElement.classList.remove('dark')}}catch(e){document.documentElement.setAttribute('data-theme','light')}})();`

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await ensureDefaultUsers()
  const currentUser = await getCurrentUser()

  return (
    <html
      lang="id"
      className={plusJakarta.variable}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="antialiased" suppressHydrationWarning>
        <AppShell currentUser={currentUser}>{children}</AppShell>
      </body>
    </html>
  )
}
