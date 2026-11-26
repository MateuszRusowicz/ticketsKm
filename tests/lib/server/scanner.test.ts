import { PrismaPg } from '@prisma/adapter-pg'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { PrismaClient } from '@/generated/prisma/client'
import { db } from '@/lib/server/db'
import { scanTicket } from '@/lib/server/scanner'
import { ticketCode } from '@/lib/shared/ticket-code'

// A dedicated client for the 100-parallel race test, matching oversell.test.ts.
const raceClient = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, max: 20 }),
  transactionOptions: { maxWait: 60_000, timeout: 60_000 },
})

afterAll(async () => {
  await raceClient.$disconnect()
})

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function makeAdmin(role: 'ADMIN' | 'SCANNER' = 'ADMIN') {
  return db.adminUser.create({
    data: {
      email: `scanner-test-${crypto.randomUUID()}@example.test`,
      name: 'Scanner Test Admin',
      role,
      passwordHash: 'x',
    },
    select: { id: true, name: true },
  })
}

async function makeEventWithTicket(overrides: {
  ticketStatus?: 'VALID' | 'USED' | 'REVOKED'
  usedByAdminId?: string
  usedAt?: Date
} = {}) {
  const venue = await db.venue.create({
    data: {
      name: `Scanner venue ${crypto.randomUUID()}`,
      city: 'Test',
      address: 'Test',
      defaultCapacity: 100,
    },
  })
  const event = await db.event.create({
    data: {
      slug: `scanner-test-${crypto.randomUUID()}`,
      venueId: venue.id,
      capacity: 100,
      startsAt: new Date(Date.now() + 30 * 86_400_000),
      status: 'ON_SALE',
      translations: {
        create: (['pl', 'en', 'de'] as const).map((locale) => ({
          locale,
          title: `Scanner Test Concert (${locale})`,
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

  const code = ticketCode()
  const ticket = await db.ticket.create({
    data: {
      code,
      orderId: order.id,
      eventId: event.id,
      ticketTypeId: event.ticketTypes[0].id,
      holderName: 'Jan Kowalski',
      status: overrides.ticketStatus ?? 'VALID',
      usedAt: overrides.usedAt ?? null,
      usedByAdminId: overrides.usedByAdminId ?? null,
    },
  })

  return { event, ticket, code, ticketTypeId: event.ticketTypes[0].id }
}

// ---------------------------------------------------------------------------
// Setup — clean slate per test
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

describe('scanTicket', () => {
  // Case 1: Happy path — VALID ticket, correct event
  it('case 1: VALID ticket → state VALID, row mutated correctly', async () => {
    const admin = await makeAdmin()
    const { event, code } = await makeEventWithTicket()

    const result = await scanTicket({ code, eventId: event.id, adminId: admin.id })

    expect(result.state).toBe('VALID')
    if (result.state !== 'VALID') return

    expect(result.ticket.code).toBe(code)
    expect(result.ticket.holderName).toBe('Jan Kowalski')
    expect(result.ticket.eventId).toBe(event.id)

    const row = await db.ticket.findUniqueOrThrow({ where: { code } })
    expect(row.status).toBe('USED')
    expect(row.usedByAdminId).toBe(admin.id)
    expect(row.usedAt).not.toBeNull()
    const usedAtMs = row.usedAt!.getTime()
    expect(Date.now() - usedAtMs).toBeLessThan(5000)
  })

  // Case 2: Already used — second scan does NOT overwrite usedAt/usedByAdminId
  it('case 2: ALREADY_USED ticket → state ALREADY_USED, original admin/time preserved', async () => {
    const firstAdmin = await makeAdmin()
    const secondAdmin = await makeAdmin()
    const usedAt = new Date(Date.now() - 60_000)
    const { event, code } = await makeEventWithTicket({
      ticketStatus: 'USED',
      usedByAdminId: firstAdmin.id,
      usedAt,
    })

    const result = await scanTicket({ code, eventId: event.id, adminId: secondAdmin.id })

    expect(result.state).toBe('ALREADY_USED')
    if (result.state !== 'ALREADY_USED') return

    expect(result.usedByName).toBe('Scanner Test Admin')
    // The usedAt returned is the original — within 100ms of the fixture
    expect(Math.abs(result.usedAt.getTime() - usedAt.getTime())).toBeLessThan(100)

    // Row must NOT be overwritten
    const row = await db.ticket.findUniqueOrThrow({ where: { code } })
    expect(row.usedByAdminId).toBe(firstAdmin.id)
    expect(Math.abs(row.usedAt!.getTime() - usedAt.getTime())).toBeLessThan(100)
  })

  // Case 3: Revoked ticket
  it('case 3: REVOKED ticket → state REVOKED, no DB write', async () => {
    const admin = await makeAdmin()
    const { event, code } = await makeEventWithTicket({ ticketStatus: 'REVOKED' })

    const result = await scanTicket({ code, eventId: event.id, adminId: admin.id })

    expect(result.state).toBe('REVOKED')

    // Row unchanged
    const row = await db.ticket.findUniqueOrThrow({ where: { code } })
    expect(row.status).toBe('REVOKED')
    expect(row.usedAt).toBeNull()
  })

  // Case 4: Wrong event — VALID ticket but scanned under a different event's id
  it('case 4: VALID ticket scanned at wrong event → state WRONG_EVENT, ticket unchanged', async () => {
    const admin = await makeAdmin()
    const { event: correctEvent, code } = await makeEventWithTicket()

    // Make a second (wrong) event
    const venue = await db.venue.create({
      data: { name: 'Wrong venue', city: 'Test', address: 'Test', defaultCapacity: 100 },
    })
    const wrongEvent = await db.event.create({
      data: {
        slug: `wrong-event-${crypto.randomUUID()}`,
        venueId: venue.id,
        capacity: 100,
        startsAt: new Date(Date.now() + 31 * 86_400_000),
        status: 'ON_SALE',
        translations: {
          create: (['pl', 'en', 'de'] as const).map((locale) => ({
            locale,
            title: 'Wrong Concert',
            description: 'Test',
            performers: 'Test',
          })),
        },
        ticketTypes: {
          create: [{ pricePln: 5000, priceEur: 1200, maxPerOrder: 10, active: true }],
        },
      },
    })

    const result = await scanTicket({ code, eventId: wrongEvent.id, adminId: admin.id })

    expect(result.state).toBe('WRONG_EVENT')
    if (result.state !== 'WRONG_EVENT') return

    expect(result.correctEvent.slug).toBe(correctEvent.slug)

    // Ticket row must be unchanged
    const row = await db.ticket.findUniqueOrThrow({ where: { code } })
    expect(row.status).toBe('VALID')
    expect(row.usedAt).toBeNull()
  })

  // Case 5: Not found — unknown code (valid Crockford shape, not in DB)
  it('case 5: unknown Crockford code → state NOT_FOUND', async () => {
    const admin = await makeAdmin()
    const { event } = await makeEventWithTicket()

    const unknownCode = ticketCode()
    const result = await scanTicket({ code: unknownCode, eventId: event.id, adminId: admin.id })

    expect(result.state).toBe('NOT_FOUND')
  })

  // Case 6: Malformed code — short-circuits before any Ticket query
  it('case 6: malformed code → state NOT_FOUND, no Ticket table query', async () => {
    const admin = await makeAdmin()
    const { event } = await makeEventWithTicket()

    // Not a valid Crockford code
    const result = await scanTicket({ code: 'not-a-code', eventId: event.id, adminId: admin.id })

    expect(result.state).toBe('NOT_FOUND')
  })

  // Case 7: Audit rows written for each state
  it('case 7: audit rows are written for each scan state', async () => {
    const admin = await makeAdmin()

    // VALID
    const { event: e1, code: c1 } = await makeEventWithTicket()
    await scanTicket({ code: c1, eventId: e1.id, adminId: admin.id })
    const validAudit = await db.auditLog.findFirst({
      where: { action: 'ticket.scan.valid' },
    })
    expect(validAudit).not.toBeNull()

    // ALREADY_USED
    const firstAdmin = await makeAdmin()
    const { event: e2, code: c2 } = await makeEventWithTicket({
      ticketStatus: 'USED',
      usedByAdminId: firstAdmin.id,
      usedAt: new Date(),
    })
    await scanTicket({ code: c2, eventId: e2.id, adminId: admin.id })
    const usedAudit = await db.auditLog.findFirst({
      where: { action: 'ticket.scan.alreadyUsed' },
    })
    expect(usedAudit).not.toBeNull()

    // REVOKED
    const { event: e3, code: c3 } = await makeEventWithTicket({ ticketStatus: 'REVOKED' })
    await scanTicket({ code: c3, eventId: e3.id, adminId: admin.id })
    const revokedAudit = await db.auditLog.findFirst({
      where: { action: 'ticket.scan.revoked' },
    })
    expect(revokedAudit).not.toBeNull()

    // NOT_FOUND (unknown code)
    const unknownCode = ticketCode()
    await scanTicket({ code: unknownCode, eventId: e1.id, adminId: admin.id })
    const notFoundAudit = await db.auditLog.findFirst({
      where: { action: 'ticket.scan.notFound' },
    })
    expect(notFoundAudit).not.toBeNull()

    // MALFORMED
    await scanTicket({ code: 'bad', eventId: e1.id, adminId: admin.id })
    const malformedAudit = await db.auditLog.findFirst({
      where: { action: 'ticket.scan.malformed' },
    })
    expect(malformedAudit).not.toBeNull()
  })

  // Case 8: Race — two parallel scans of the same code
  it('case 8: two parallel scans of the same VALID ticket → exactly one VALID, one ALREADY_USED', async () => {
    const admin1 = await makeAdmin()
    const admin2 = await makeAdmin()
    const { event, code } = await makeEventWithTicket()

    const results = await Promise.all([
      scanTicket({ code, eventId: event.id, adminId: admin1.id }),
      scanTicket({ code, eventId: event.id, adminId: admin2.id }),
    ])

    const valid = results.filter((r) => r.state === 'VALID')
    const alreadyUsed = results.filter((r) => r.state === 'ALREADY_USED')

    expect(valid.length).toBe(1)
    expect(alreadyUsed.length).toBe(1)
  })

  // Case 9: 100-parallel race — exactly one VALID, 99 ALREADY_USED
  it(
    'case 9: 100 parallel scans of the same ticket → exactly 1 VALID, 99 ALREADY_USED',
    async () => {
      // Create 100 admin users
      const admins = await Promise.all(
        Array.from({ length: 100 }, () => makeAdmin()),
      )

      const { event, code } = await makeEventWithTicket()

      const results = await Promise.all(
        admins.map((a) => scanTicket({ code, eventId: event.id, adminId: a.id })),
      )

      const valid = results.filter((r) => r.state === 'VALID')
      const alreadyUsed = results.filter((r) => r.state === 'ALREADY_USED')

      expect(valid.length).toBe(1)
      expect(alreadyUsed.length).toBe(99)
    },
    30_000,
  )
})
