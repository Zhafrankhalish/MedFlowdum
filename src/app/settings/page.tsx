import { getWarehouseConfig } from '@/lib/actions'
import { requirePageModule } from '@/lib/auth'
import { hasModuleAction } from '@/lib/auth-types'
import ModuleAccessDenied from '@/components/module-access-denied'
import SettingsClient from './settings-client'

export const dynamic = 'force-dynamic'

export default async function SettingsPage() {
  const access = await requirePageModule('SETTINGS')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="SETTINGS" user={access.user} />
  }

  const config = await getWarehouseConfig()
  const canEdit = hasModuleAction(access.user, 'SETTINGS', 'EDIT')
  return <SettingsClient initialConfig={config} canEdit={canEdit} />
}
