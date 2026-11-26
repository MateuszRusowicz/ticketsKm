import { describe, expect, it } from 'vitest'
import { viewForResult } from '@/lib/shared/scan-view'
import type { ScanResult } from '@/lib/shared/scan-result'

const EVENT_ID = '550e8400-e29b-41d4-a716-446655440001'

const TICKET = {
  code: '0123456789ABCDEFGHJKMNPQRS',
  holderName: 'Jan Kowalski',
  concertTitle: 'Test Concert',
  eventId: EVENT_ID,
}

describe('viewForResult', () => {
  it('VALID → green, ok, correct keys, holderName present', () => {
    const result: ScanResult = { state: 'VALID', ticket: TICKET }
    const view = viewForResult(result, 'pl')

    expect(view.colour).toBe('green')
    expect(view.tone).toBe('ok')
    expect(view.headline).toBe('scan.state.valid.heading')
    expect(view.subtitle).toBe('scan.state.valid.body')
    expect(view.holderName).toBe('Jan Kowalski')
    expect(view.context.usedAt).toBeNull()
    expect(view.context.correctEventSlug).toBeNull()
  })

  it('ALREADY_USED → amber, warn, correct keys, holderName present, usedAt in context', () => {
    const usedAt = new Date('2026-08-14T19:00:00Z')
    const result: ScanResult = {
      state: 'ALREADY_USED',
      ticket: TICKET,
      usedAt,
      usedByName: 'Admin Skanujący',
    }
    const view = viewForResult(result, 'pl')

    expect(view.colour).toBe('amber')
    expect(view.tone).toBe('warn')
    expect(view.headline).toBe('scan.state.alreadyUsed.heading')
    expect(view.subtitle).toContain('scan.state.alreadyUsed.body')
    expect(view.subtitle).toContain('Admin Skanujący')
    expect(view.holderName).toBe('Jan Kowalski')
    expect(view.context.usedAt).toBe(usedAt)
    expect(view.context.usedByName).toBe('Admin Skanujący')
    expect(view.context.correctEventSlug).toBeNull()
  })

  it('REVOKED → red, error, correct keys, holderName present', () => {
    const result: ScanResult = { state: 'REVOKED', ticket: TICKET }
    const view = viewForResult(result, 'pl')

    expect(view.colour).toBe('red')
    expect(view.tone).toBe('error')
    expect(view.headline).toBe('scan.state.revoked.heading')
    expect(view.subtitle).toBe('scan.state.revoked.body')
    expect(view.holderName).toBe('Jan Kowalski')
    expect(view.context.correctEventSlug).toBeNull()
  })

  it('WRONG_EVENT → red, error, correct keys, holderName present, correctEventSlug in context', () => {
    const result: ScanResult = {
      state: 'WRONG_EVENT',
      ticket: TICKET,
      correctEvent: {
        title: 'Inny Koncert',
        slug: 'inny-koncert',
        startsAt: new Date('2026-08-15T18:00:00Z'),
      },
    }
    const view = viewForResult(result, 'pl')

    expect(view.colour).toBe('red')
    expect(view.tone).toBe('error')
    expect(view.headline).toBe('scan.state.wrongEvent.heading')
    expect(view.subtitle).toContain('scan.state.wrongEvent.body')
    expect(view.subtitle).toContain('Inny Koncert')
    expect(view.holderName).toBe('Jan Kowalski')
    expect(view.context.correctEventSlug).toBe('inny-koncert')
    expect(view.context.usedAt).toBeNull()
  })

  it('NOT_FOUND → red, error, correct keys, holderName null', () => {
    const result: ScanResult = { state: 'NOT_FOUND' }
    const view = viewForResult(result, 'pl')

    expect(view.colour).toBe('red')
    expect(view.tone).toBe('error')
    expect(view.headline).toBe('scan.state.notFound.heading')
    expect(view.subtitle).toBe('scan.state.notFound.body')
    expect(view.holderName).toBeNull()
    expect(view.context.code).toBeNull()
    expect(view.context.usedAt).toBeNull()
    expect(view.context.correctEventSlug).toBeNull()
  })
})
