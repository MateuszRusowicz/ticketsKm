import 'server-only'
import { db } from './db'
import { recordAudit } from './audit'
import { isValidTicketCode } from '@/lib/shared/ticket-code'
import type { ScanResult, ScannedTicket } from '@/lib/shared/scan-result'

export type { ScanResult, ScannedTicket }

// ---------------------------------------------------------------------------
// scanTicket — the only function that transitions Ticket VALID → USED
// ---------------------------------------------------------------------------

/**
 * Atomically scans a ticket.
 *
 * The conditional UPDATE is the sole lock. No SELECT precedes it.
 * Two staff members scanning simultaneously get exactly one VALID and one
 * ALREADY_USED — the UPDATE's WHERE clause is the arbiter.
 *
 * Returns NOT_FOUND for both unknown codes and malformed codes; the caller
 * cannot distinguish them from the result, which prevents a code-existence
 * oracle.
 */
export async function scanTicket(args: {
  code: string
  eventId: string
  adminId: string
  locale?: 'pl' | 'en' | 'de'
}): Promise<ScanResult> {
  const { code, eventId, adminId, locale = 'pl' } = args

  // Step 1: Shape check — short-circuit before touching the Ticket table.
  if (!isValidTicketCode(code)) {
    await recordAudit({
      actorId: adminId,
      action: 'ticket.scan.malformed',
      entityType: 'Ticket',
      entityId: code,
      meta: { eventId, codeSuffix: code.slice(-6) },
    })
    return { state: 'NOT_FOUND' }
  }

  // Step 2: Attempt the atomic UPDATE.
  // Single conditional write — if it returns a row, we won the race.
  // The WHERE status = 'VALID' AND eventId = $2 clause is the entire lock.
  const updated = await db.$queryRawUnsafe<
    Array<{ id: string; holderName: string | null; eventId: string }>
  >(
    `UPDATE "Ticket"
        SET status = 'USED',
            "usedAt" = now(),
            "usedByAdminId" = $3
      WHERE code = $1
        AND "eventId" = $2
        AND status = 'VALID'
      RETURNING id, "holderName", "eventId"`,
    code,
    eventId,
    adminId,
  )

  if (updated.length > 0) {
    // Step 3: UPDATE succeeded — we admitted this ticket.
    const row = updated[0]

    // Load the event title for the response.
    const event = await db.event.findUnique({
      where: { id: eventId },
      select: {
        translations: { select: { locale: true, title: true } },
        slug: true,
      },
    })

    const concertTitle =
      event?.translations.find((t) => t.locale === locale)?.title ??
      event?.translations[0]?.title ??
      ''

    const ticket: ScannedTicket = {
      code,
      holderName: row.holderName,
      concertTitle,
      eventId,
    }

    await recordAudit({
      actorId: adminId,
      action: 'ticket.scan.valid',
      entityType: 'Ticket',
      entityId: row.id,
      meta: {
        eventId,
        codeSuffix: code.slice(-6),
        holderName: row.holderName,
      },
    })

    return { state: 'VALID', ticket }
  }

  // Step 4: UPDATE returned zero rows — classify why.
  // This SELECT is purely read-only. It never updates.
  const existing = await db.ticket.findUnique({
    where: { code },
    select: {
      id: true,
      status: true,
      holderName: true,
      usedAt: true,
      eventId: true,
      usedByAdmin: { select: { name: true } },
      event: {
        select: {
          slug: true,
          translations: { select: { locale: true, title: true } },
        },
      },
    },
  })

  if (!existing) {
    await recordAudit({
      actorId: adminId,
      action: 'ticket.scan.notFound',
      entityType: 'Ticket',
      entityId: code,
      meta: { eventId, codeSuffix: code.slice(-6) },
    })
    return { state: 'NOT_FOUND' }
  }

  // Helper: build ScannedTicket from the existing row's event translation.
  const concertTitleFor = (e: typeof existing['event']) =>
    e.translations.find((t) => t.locale === locale)?.title ?? e.translations[0]?.title ?? ''

  const ticket: ScannedTicket = {
    code,
    holderName: existing.holderName,
    concertTitle: concertTitleFor(existing.event),
    eventId: existing.eventId,
  }

  if (existing.status === 'USED') {
    await recordAudit({
      actorId: adminId,
      action: 'ticket.scan.alreadyUsed',
      entityType: 'Ticket',
      entityId: existing.id,
      meta: {
        eventId,
        codeSuffix: code.slice(-6),
        holderName: existing.holderName,
      },
    })
    return {
      state: 'ALREADY_USED',
      ticket,
      usedAt: existing.usedAt!,
      usedByName: existing.usedByAdmin?.name ?? null,
    }
  }

  if (existing.status === 'REVOKED') {
    await recordAudit({
      actorId: adminId,
      action: 'ticket.scan.revoked',
      entityType: 'Ticket',
      entityId: existing.id,
      meta: {
        eventId,
        codeSuffix: code.slice(-6),
        holderName: existing.holderName,
      },
    })
    return { state: 'REVOKED', ticket }
  }

  if (existing.status === 'VALID' && existing.eventId !== eventId) {
    // Ticket is valid but for a different event.
    const correctEvent = await db.event.findUnique({
      where: { id: existing.eventId },
      select: {
        slug: true,
        startsAt: true,
        translations: { select: { locale: true, title: true } },
      },
    })

    const correctTitle =
      correctEvent?.translations.find((t) => t.locale === locale)?.title ??
      correctEvent?.translations[0]?.title ??
      ''

    await recordAudit({
      actorId: adminId,
      action: 'ticket.scan.wrongEvent',
      entityType: 'Ticket',
      entityId: existing.id,
      meta: {
        eventId,
        codeSuffix: code.slice(-6),
        holderName: existing.holderName,
        correctEventId: existing.eventId,
      },
    })

    return {
      state: 'WRONG_EVENT',
      ticket,
      correctEvent: {
        title: correctTitle,
        slug: correctEvent?.slug ?? '',
        startsAt: correctEvent?.startsAt ?? new Date(),
      },
    }
  }

  // Impossible under atomic UPDATE semantics: VALID ticket with matching eventId
  // was not caught by the UPDATE. This is an internal error — fail closed.
  console.error('[scanner] impossible state: VALID ticket with matching eventId escaped UPDATE', {
    code: code.slice(-6),
    eventId,
  })
  return { state: 'NOT_FOUND' }
}
