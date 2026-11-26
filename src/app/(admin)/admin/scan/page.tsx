import { requireStaff } from '@/lib/server/auth'
import { db } from '@/lib/server/db'
import { TIMEZONE } from '@/lib/shared/locale'
import { ScannerClient } from './ScannerClient'

// Events visible to the scanner: concerts within a 2-hour past / 12-hour
// future window around now, or all concerts in the next 14 days as a fallback
// for off-season setup and testing.
async function getTonightEvents() {
  const now = new Date()
  const windowStart = new Date(now.getTime() - 2 * 60 * 60 * 1000)
  const windowEnd = new Date(now.getTime() + 12 * 60 * 60 * 1000)

  const tonight = await db.event.findMany({
    where: {
      startsAt: { gte: windowStart, lte: windowEnd },
      status: { in: ['ON_SALE', 'SOLD_OUT'] },
    },
    select: {
      id: true,
      slug: true,
      startsAt: true,
      translations: { where: { locale: 'pl' }, select: { title: true } },
    },
    orderBy: { startsAt: 'asc' },
  })

  if (tonight.length > 0) return tonight

  // Fallback: next 14 days
  const twoWeeksOut = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000)
  return db.event.findMany({
    where: {
      startsAt: { gte: now, lte: twoWeeksOut },
      status: { in: ['ON_SALE', 'SOLD_OUT'] },
    },
    select: {
      id: true,
      slug: true,
      startsAt: true,
      translations: { where: { locale: 'pl' }, select: { title: true } },
    },
    orderBy: { startsAt: 'asc' },
  })
}

export default async function ScanPage() {
  const admin = await requireStaff()
  const events = await getTonightEvents()

  const when = new Intl.DateTimeFormat('pl-PL', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: TIMEZONE,
  })

  const eventsForClient = events.map((e) => ({
    id: e.id,
    title: e.translations[0]?.title ?? e.slug,
    startsAt: e.startsAt.toISOString(),
    label: `${e.translations[0]?.title ?? e.slug} — ${when.format(e.startsAt)}`,
  }))

  return (
    <ScannerClient
      adminId={admin.id}
      adminName={admin.name}
      events={eventsForClient}
    />
  )
}
