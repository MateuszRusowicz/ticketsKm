import { notFound } from 'next/navigation'
import { requireStaff } from '@/lib/server/auth'
import { db } from '@/lib/server/db'
import { listAdmittedTickets, listScanAttempts } from '@/lib/server/scan-list'
import { TIMEZONE } from '@/lib/shared/locale'
import { ScansClient } from './ScansClient'

// ---------------------------------------------------------------------------
// Polish glossary — admin area is Polish-only, no next-intl
// ---------------------------------------------------------------------------

export default async function ScansPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireStaff()
  const { id } = await params

  const event = await db.event.findUnique({
    where: { id },
    select: {
      id: true,
      capacity: true,
      slug: true,
      startsAt: true,
      translations: { where: { locale: 'pl' }, select: { title: true } },
    },
  })

  if (!event) notFound()

  const when = new Intl.DateTimeFormat('pl-PL', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: TIMEZONE,
  })

  const eventLabel =
    `${event.translations[0]?.title ?? event.slug} — ${when.format(event.startsAt)}`

  const admitted = await listAdmittedTickets(id)

  // ADMIN sees scan attempts too; SCANNER never queries AuditLog.
  const attempts = admin.role === 'ADMIN' ? await listScanAttempts(id) : null

  return (
    <ScansClient
      eventId={id}
      eventLabel={eventLabel}
      eventCapacity={event.capacity}
      isAdmin={admin.role === 'ADMIN'}
      admitted={admitted}
      attempts={attempts}
    />
  )
}
