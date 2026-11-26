import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/lib/server/db'
import { listAdmittedTickets, listScanAttempts } from '@/lib/server/scan-list'
import { ticketCode } from '@/lib/shared/ticket-code'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function makeAdmin() {
  return db.adminUser.create({
    data: {
      email: `scan-list-${crypto.randomUUID()}@example.test`,
      name: 'Scan List Admin',
      role: 'ADMIN',
      passwordHash: 'x',
    },
    select: { id: true },
  })
}

async function makeEvent() {
  const venue = await db.venue.create({
    data: {
      name: `Scan list venue ${crypto.randomUUID()}`,
      city: 'Test',
      address: 'Test',
      defaultCapacity: 200,
    },
  })
  const event = await db.event.create({
    data: {
      slug: `scan-list-${crypto.randomUUID()}`,
      venueId: venue.id,
      capacity: 200,
      startsAt: new Date(Date.now() + 30 * 86_400_000),
      status: 'ON_SALE',
      translations: {
        create: (['pl', 'en', 'de'] as const).map((locale) => ({
          locale,
          title: 'Scan List Concert',
          description: 'Test',
          performers: 'Test',
        })),
      },
      ticketTypes: {
        create: [{ pricePln: 5000, priceEur: 1200, maxPerOrder: 10, active: true }],
      },
    },
    include: { ticketTypes: true },
  })
  return event
}

async function makeTicket(
  eventId: string,
  ticketTypeId: string,
  status: 'VALID' | 'USED' | 'REVOKED',
  adminId?: string,
  usedAt?: Date,
) {
  const order = await db.order.create({
    data: {
      reference: `KM-TEST-${crypto.randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`,
      email: 'buyer@example.test',
      firstName: 'Jan',
      lastName: 'Kowalski',
      locale: 'pl',
      currency: 'PLN',
      subtotal: 5000,
      total: 5000,
      status: 'PAID',
    },
  })

  return db.ticket.create({
    data: {
      code: ticketCode(),
      orderId: order.id,
      eventId,
      ticketTypeId,
      holderName: `Holder ${crypto.randomUUID().slice(0, 8)}`,
      status,
      usedAt: usedAt ?? (status === 'USED' ? new Date() : null),
      usedByAdminId: adminId ?? null,
    },
  })
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach(async () => {
  await db.$executeRawUnsafe(`
    TRUNCATE TABLE "AuditLog", "Ticket", "OrderItem", "Order", "TicketType",
                   "EventTranslation", "Event", "Venue", "AdminSession", "AdminUser"
    RESTART IDENTITY CASCADE
  `)
  await db.$executeRawUnsafe('ALTER SEQUENCE "order_reference_seq" RESTART')
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('listAdmittedTickets', () => {
  it('case 1: returns USED tickets ordered by usedAt DESC', async () => {
    const admin = await makeAdmin()
    const event = await makeEvent()
    const ttId = event.ticketTypes[0].id

    const t1 = await makeTicket(event.id, ttId, 'USED', admin.id, new Date(Date.now() - 10_000))
    const t2 = await makeTicket(event.id, ttId, 'USED', admin.id, new Date(Date.now() - 5_000))
    const t3 = await makeTicket(event.id, ttId, 'USED', admin.id, new Date(Date.now() - 1_000))
    void t1 // referenced to keep linter happy

    const rows = await listAdmittedTickets(event.id)

    expect(rows).toHaveLength(3)
    // Ordered by usedAt DESC: t3 first (most recent)
    expect(rows[0].code).toBe(t3.code.slice(-6))
    expect(rows[1].code).toBe(t2.code.slice(-6))
  })

  it('case 2: code field is exactly 6 characters', async () => {
    const admin = await makeAdmin()
    const event = await makeEvent()
    await makeTicket(event.id, event.ticketTypes[0].id, 'USED', admin.id)

    const rows = await listAdmittedTickets(event.id)

    expect(rows).toHaveLength(1)
    expect(rows[0].code).toHaveLength(6)
  })

  it('case 3: VALID and REVOKED tickets do NOT appear', async () => {
    const admin = await makeAdmin()
    const event = await makeEvent()
    const ttId = event.ticketTypes[0].id

    await makeTicket(event.id, ttId, 'VALID')
    await makeTicket(event.id, ttId, 'REVOKED')
    await makeTicket(event.id, ttId, 'USED', admin.id)

    const rows = await listAdmittedTickets(event.id)

    expect(rows).toHaveLength(1)
    // No VALID or REVOKED tickets
  })

  it('case 4: does not query Order table (buyer PII containment)', async () => {
    const admin = await makeAdmin()
    const event = await makeEvent()
    await makeTicket(event.id, event.ticketTypes[0].id, 'USED', admin.id)

    const spy = vi.spyOn(db.order, 'findMany')
    const firstSpy = vi.spyOn(db.order, 'findFirst')
    const uniqueSpy = vi.spyOn(db.order, 'findUnique')

    await listAdmittedTickets(event.id)

    expect(spy).not.toHaveBeenCalled()
    expect(firstSpy).not.toHaveBeenCalled()
    expect(uniqueSpy).not.toHaveBeenCalled()
  })

  it('case 7: listAdmittedTickets never returns Order-level PII fields', async () => {
    // This test verifies the function's output shape at the type level AND at
    // runtime. The spy in case 4 proves the Order table is never queried;
    // this test proves the returned rows do not contain buyer PII even if
    // a future refactor adds Order joins.
    const admin = await makeAdmin()
    const event = await makeEvent()
    await makeTicket(event.id, event.ticketTypes[0].id, 'USED', admin.id)

    const rows = await listAdmittedTickets(event.id)
    expect(rows).toHaveLength(1)

    const row = rows[0]
    // These keys must NOT be present:
    const forbidden = ['email', 'phone', 'total', 'subtotal', 'reference',
      'companyName', 'nip', 'invoiceAddress', 'firstName', 'lastName']
    for (const key of forbidden) {
      expect(key in row).toBe(false)
    }
    // These keys MUST be present:
    expect('code' in row).toBe(true)
    expect('holderName' in row).toBe(true)
    expect('usedAt' in row).toBe(true)
    expect('usedByName' in row).toBe(true)
  })

  it('case 8: rows capped at 500 even when 600 USED tickets exist', async () => {
    const admin = await makeAdmin()
    const event = await makeEvent()
    const ttId = event.ticketTypes[0].id

    // Create 600 USED tickets via bulk insert
    const baseTime = Date.now() - 600_000
    await Promise.all(
      Array.from({ length: 600 }, (_, i) =>
        makeTicket(event.id, ttId, 'USED', admin.id, new Date(baseTime + i * 1000)),
      ),
    )

    const rows = await listAdmittedTickets(event.id)
    expect(rows.length).toBe(500)
  })
})

describe('listScanAttempts', () => {
  it('case 5: returns audit rows for all six scan actions, filtered to event', async () => {
    const admin = await makeAdmin()
    const event = await makeEvent()

    const ACTIONS = [
      'ticket.scan.valid',
      'ticket.scan.alreadyUsed',
      'ticket.scan.revoked',
      'ticket.scan.wrongEvent',
      'ticket.scan.notFound',
      'ticket.scan.malformed',
    ]

    await Promise.all(
      ACTIONS.map((action) =>
        db.auditLog.create({
          data: {
            actorId: admin.id,
            action,
            entityType: 'Ticket',
            entityId: ticketCode(),
            meta: { eventId: event.id, codeSuffix: 'ABC123' },
          },
        }),
      ),
    )

    const rows = await listScanAttempts(event.id)

    expect(rows).toHaveLength(6)
    const actions = new Set(rows.map((r) => r.action))
    for (const a of ACTIONS) {
      expect(actions.has(a)).toBe(true)
    }
  })

  it('case 6: returns zero rows for a different event (meta.eventId filter is load-bearing)', async () => {
    const admin = await makeAdmin()
    const event1 = await makeEvent()
    const event2 = await makeEvent()

    await db.auditLog.create({
      data: {
        actorId: admin.id,
        action: 'ticket.scan.valid',
        entityType: 'Ticket',
        entityId: ticketCode(),
        meta: { eventId: event1.id, codeSuffix: 'ABC123' },
      },
    })

    const rows = await listScanAttempts(event2.id)
    expect(rows).toHaveLength(0)
  })
})
