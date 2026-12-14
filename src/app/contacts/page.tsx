import { prisma } from '@/lib/prisma'
import { getWarehouseConfig } from '@/lib/actions'
import { requirePageModule } from '@/lib/auth'
import { hasModuleAction } from '@/lib/auth-types'
import { CONTACT_LICENSE_METADATA_SELECT } from '@/lib/query-limits'
import ModuleAccessDenied from '@/components/module-access-denied'
import ContactsClient from './contacts-client'

export const dynamic = 'force-dynamic'

export default async function ContactsPage() {
  const access = await requirePageModule('CONTACTS')
  if (!access.allowed) {
    return <ModuleAccessDenied moduleKey="CONTACTS" user={access.user} />
  }

  const currentUser = access.user
  const [contacts, config] = await Promise.all([
    prisma.contact.findMany({
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
      include: {
        licenses: {
          select: CONTACT_LICENSE_METADATA_SELECT,
          orderBy: { expiry_date: 'asc' },
        },
      },
    }),
    getWarehouseConfig(),
  ])

  const serialized = contacts.map((c) => ({
    id: c.id,
    contact_code: c.contact_code,
    name: c.name,
    type: c.type,
    email: c.email,
    phone: c.phone,
    address: c.address,
    pic_name: c.pic_name,
    is_active: c.is_active,
    licenses: c.licenses.map((l) => ({
      id: l.id,
      contact_id: l.contact_id,
      license_type: l.license_type,
      license_number: l.license_number,
      issued_date: l.issued_date ? l.issued_date.toISOString() : null,
      expiry_date: l.expiry_date.toISOString(),
      renewal_status: l.renewal_status || 'NONE',
      renewal_ref_no: l.renewal_ref_no || null,
      grace_until: l.grace_until ? l.grace_until.toISOString() : null,
      attachment_name: l.attachment_name,
      attachment_data: null,
      notes: l.notes,
    })),
  }))

  return (
    <ContactsClient
      initialContacts={serialized}
      licenseAlertDays={config.license_alert_days}
      canEditContacts={hasModuleAction(currentUser, 'CONTACTS', 'CREATE') || hasModuleAction(currentUser, 'CONTACTS', 'EDIT')}
      canToggleStatus={hasModuleAction(currentUser, 'CONTACTS', 'TOGGLE')}
      canManageLicenses={hasModuleAction(currentUser, 'CONTACTS', 'LICENSE')}
    />
  )
}
