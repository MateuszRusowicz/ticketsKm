import type { ScanResult } from './scan-result'
import { formatConcertTime } from './format'

export type ScanView = {
  colour: 'green' | 'amber' | 'red'
  tone: 'ok' | 'warn' | 'error'
  headline: string
  subtitle: string | null
  holderName: string | null
  context: {
    code: string | null
    usedAt: Date | null
    usedByName: string | null
    correctEventSlug: string | null
  }
}

export function viewForResult(r: ScanResult, locale: 'pl' | 'en' | 'de'): ScanView {
  switch (r.state) {
    case 'VALID':
      return {
        colour: 'green',
        tone: 'ok',
        headline: 'scan.state.valid.heading',
        subtitle: 'scan.state.valid.body',
        holderName: r.ticket.holderName,
        context: {
          code: r.ticket.code,
          usedAt: null,
          usedByName: null,
          correctEventSlug: null,
        },
      }

    case 'ALREADY_USED': {
      const time = formatConcertTime(r.usedAt, locale)
      return {
        colour: 'amber',
        tone: 'warn',
        headline: 'scan.state.alreadyUsed.heading',
        subtitle: `scan.state.alreadyUsed.body:time=${time}:by=${r.usedByName ?? '?'}`,
        holderName: r.ticket.holderName,
        context: {
          code: r.ticket.code,
          usedAt: r.usedAt,
          usedByName: r.usedByName,
          correctEventSlug: null,
        },
      }
    }

    case 'REVOKED':
      return {
        colour: 'red',
        tone: 'error',
        headline: 'scan.state.revoked.heading',
        subtitle: 'scan.state.revoked.body',
        holderName: r.ticket.holderName,
        context: {
          code: r.ticket.code,
          usedAt: null,
          usedByName: null,
          correctEventSlug: null,
        },
      }

    case 'WRONG_EVENT':
      return {
        colour: 'red',
        tone: 'error',
        headline: 'scan.state.wrongEvent.heading',
        subtitle: `scan.state.wrongEvent.body:concert=${r.correctEvent.title}`,
        holderName: r.ticket.holderName,
        context: {
          code: r.ticket.code,
          usedAt: null,
          usedByName: null,
          correctEventSlug: r.correctEvent.slug,
        },
      }

    case 'NOT_FOUND':
      return {
        colour: 'red',
        tone: 'error',
        headline: 'scan.state.notFound.heading',
        subtitle: 'scan.state.notFound.body',
        holderName: null,
        context: {
          code: null,
          usedAt: null,
          usedByName: null,
          correctEventSlug: null,
        },
      }
  }
}
