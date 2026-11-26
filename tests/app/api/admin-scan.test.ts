import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetRateLimits } from '@/lib/server/ratelimit'
import type { AdminUser } from '@/generated/prisma/client'
import type { ScanResult } from '@/lib/shared/scan-result'

// ---------------------------------------------------------------------------
// Hoisted mocks
// ---------------------------------------------------------------------------

const { mockGetCurrentAdmin, mockScanTicket } = vi.hoisted(() => ({
  mockGetCurrentAdmin: vi.fn<() => Promise<AdminUser | null>>(),
  mockScanTicket: vi.fn<() => Promise<ScanResult>>(),
}))

vi.mock('@/lib/server/auth', () => ({
  getCurrentAdmin: mockGetCurrentAdmin,
}))

vi.mock('@/lib/server/scanner', () => ({
  scanTicket: mockScanTicket,
}))

import { POST } from '@/app/api/admin/scan/route'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const VALID_EVENT_ID = '550e8400-e29b-41d4-a716-446655440001'
const VALID_CODE = '0123456789ABCDEFGHJKMNPQRS'

function makeAdminUser(role: 'ADMIN' | 'SCANNER'): AdminUser {
  return {
    id: `admin-${role.toLowerCase()}-id`,
    email: `${role.toLowerCase()}@example.test`,
    name: `Test ${role}`,
    role,
    passwordHash: 'x',
    active: true,
    lastLoginAt: null,
    failedLoginCount: 0,
    lockedUntil: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as AdminUser
}

const VALID_RESULT: ScanResult = {
  state: 'VALID',
  ticket: {
    code: VALID_CODE,
    holderName: 'Jan Kowalski',
    concertTitle: 'Test Concert',
    eventId: VALID_EVENT_ID,
  },
}

function makeRequest(body?: unknown): Request {
  return new Request('http://localhost/api/admin/scan', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  mockGetCurrentAdmin.mockReset()
  mockScanTicket.mockReset()
  mockScanTicket.mockResolvedValue(VALID_RESULT)
  __resetRateLimits()
})

afterEach(() => {
  __resetRateLimits()
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('POST /api/admin/scan', () => {
  // Case 1: No session → 401
  it('case 1: no session → 401 unauthenticated', async () => {
    mockGetCurrentAdmin.mockResolvedValue(null)

    const res = await POST(makeRequest({ code: VALID_CODE, eventId: VALID_EVENT_ID }))

    expect(res.status).toBe(401)
    const body = await res.json() as { error: string }
    expect(body.error).toBe('unauthenticated')
    expect(mockScanTicket).not.toHaveBeenCalled()
  })

  // Case 2: Non-staff session — covered by case 1 (all admins are ADMIN or SCANNER)

  // Case 3: ADMIN role → 200 VALID
  it('case 3: ADMIN role scans a VALID ticket → 200 { state: "VALID" }', async () => {
    mockGetCurrentAdmin.mockResolvedValue(makeAdminUser('ADMIN'))

    const res = await POST(makeRequest({ code: VALID_CODE, eventId: VALID_EVENT_ID }))

    expect(res.status).toBe(200)
    const body = await res.json() as ScanResult
    expect(body.state).toBe('VALID')
    expect(mockScanTicket).toHaveBeenCalledOnce()
  })

  // Case 4: SCANNER role → 200 VALID
  it('case 4: SCANNER role scans a VALID ticket → 200 { state: "VALID" }', async () => {
    mockGetCurrentAdmin.mockResolvedValue(makeAdminUser('SCANNER'))

    const res = await POST(makeRequest({ code: VALID_CODE, eventId: VALID_EVENT_ID }))

    expect(res.status).toBe(200)
    const body = await res.json() as ScanResult
    expect(body.state).toBe('VALID')
    expect(mockScanTicket).toHaveBeenCalledOnce()
  })

  // Case 5: Rate limit — 301 scans by the same admin in 60s → 429
  it('case 5: 301st scan by the same admin within 60s → 429 rate_limited', async () => {
    const admin = makeAdminUser('ADMIN')
    mockGetCurrentAdmin.mockResolvedValue(admin)
    __resetRateLimits()

    // First 300 should succeed
    for (let i = 0; i < 300; i++) {
      const res = await POST(makeRequest({ code: VALID_CODE, eventId: VALID_EVENT_ID }))
      expect(res.status).toBe(200)
    }

    // 301st should be rate limited
    const res = await POST(makeRequest({ code: VALID_CODE, eventId: VALID_EVENT_ID }))
    expect(res.status).toBe(429)
    const body = await res.json() as { error: string }
    expect(body.error).toBe('rate_limited')
  })

  // Case 6: Bad JSON body → 400
  it('case 6: bad JSON body → 400 bad_request', async () => {
    mockGetCurrentAdmin.mockResolvedValue(makeAdminUser('ADMIN'))

    const req = new Request('http://localhost/api/admin/scan', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not json {{{',
    })

    const res = await POST(req)

    expect(res.status).toBe(400)
    const body = await res.json() as { error: string }
    expect(body.error).toBe('bad_request')
    expect(mockScanTicket).not.toHaveBeenCalled()
  })

  // Case 7: Malformed eventId (not a UUID) → 400
  it('case 7: malformed eventId → 400 bad_request', async () => {
    mockGetCurrentAdmin.mockResolvedValue(makeAdminUser('ADMIN'))

    const res = await POST(makeRequest({ code: VALID_CODE, eventId: 'not-a-uuid' }))

    expect(res.status).toBe(400)
    const body = await res.json() as { error: string }
    expect(body.error).toBe('bad_request')
    expect(mockScanTicket).not.toHaveBeenCalled()
  })
})
