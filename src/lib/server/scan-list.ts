import 'server-only'
import { db } from './db'

// ---------------------------------------------------------------------------
// Admitted tickets list — scanner-visible
// ---------------------------------------------------------------------------

export type AdmittedTicketRow = {
  code: string // last 6 chars only — a full code is a bearer credential
  holderName: string | null
  ticketTypeLabel: string // will carry the label once Plan 08 adds ticket type names
  usedAt: Date
  usedByName: string | null
}

/**
 * Returns tickets admitted (status = 'USED') for the given event, ordered by
 * usedAt DESC, capped at 500 rows.
 *
 * Never selects buyer PII: no Order.email, Order.phone, Order.total,
 * Order.reference, Order.companyName, Order.nip, Order.invoiceAddress.
 * Only Ticket.holderName (the per-ticket attendee name) is exposed.
 *
 * Code is trimmed to 6 characters. A full code at a page viewed over
 * a volunteer's shoulder would be a leaked bearer credential.
 */
export async function listAdmittedTickets(eventId: string): Promise<AdmittedTicketRow[]> {
  const rows = await db.ticket.findMany({
    where: { eventId, status: 'USED' },
    select: {
      code: true,
      holderName: true,
      usedAt: true,
      usedByAdmin: { select: { name: true } },
    },
    orderBy: { usedAt: 'desc' },
    take: 500,
  })

  return rows.map((r) => ({
    code: r.code.slice(-6),
    holderName: r.holderName,
    ticketTypeLabel: '', // Plan 08 populates this from the TicketType label
    usedAt: r.usedAt!,
    usedByName: r.usedByAdmin?.name ?? null,
  }))
}

// ---------------------------------------------------------------------------
// Scan attempts list — admin-only
// ---------------------------------------------------------------------------

// All scan action strings written by scanner.ts
const SCAN_ACTIONS = [
  'ticket.scan.valid',
  'ticket.scan.alreadyUsed',
  'ticket.scan.revoked',
  'ticket.scan.wrongEvent',
  'ticket.scan.notFound',
  'ticket.scan.malformed',
] as const

export type ScanAttemptRow = {
  at: Date
  action: string
  actorName: string | null
  codeSuffix: string | null
  holderName: string | null
}

/**
 * Returns all scan attempts (success and failure) for the given event,
 * filtered via AuditLog.meta.eventId.
 *
 * ADMIN-only. Never called from a SCANNER session path — the page component
 * branches on admin.role before calling this function.
 *
 * Ordered by createdAt DESC, capped at 500 rows.
 */
export async function listScanAttempts(eventId: string): Promise<ScanAttemptRow[]> {
  const rows = await db.auditLog.findMany({
    where: {
      entityType: 'Ticket',
      action: { in: [...SCAN_ACTIONS] },
      meta: { path: ['eventId'], equals: eventId },
    },
    select: {
      createdAt: true,
      action: true,
      actor: { select: { name: true } },
      meta: true,
    },
    orderBy: { createdAt: 'desc' },
    take: 500,
  })

  return rows.map((r) => {
    const meta = (r.meta as Record<string, unknown> | null) ?? {}
    return {
      at: r.createdAt,
      action: r.action,
      actorName: r.actor?.name ?? null,
      codeSuffix: typeof meta['codeSuffix'] === 'string' ? meta['codeSuffix'] : null,
      holderName: typeof meta['holderName'] === 'string' ? meta['holderName'] : null,
    }
  })
}
