import { requirePageModule } from '@/lib/auth'
import ModuleAccessDenied from '@/components/module-access-denied'
import ImportClient from './import-client'

export const dynamic = 'force-dynamic'

export default async function ImportPage() {
  const access = await requirePageModule('IMPORT')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="IMPORT" user={access.user} />
  }

  return <ImportClient />
}
