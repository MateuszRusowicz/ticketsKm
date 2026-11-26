'use client'

import { useState } from 'react'
import { TIMEZONE } from '@/lib/shared/locale'

// These types are inlined here rather than imported from @/lib/server/scan-list
// because ESLint forbids @/lib/server/* imports in client components.
type AdmittedTicketRow = {
  code: string
  holderName: string | null
  ticketTypeLabel: string
  usedAt: Date
  usedByName: string | null
}

type ScanAttemptRow = {
  at: Date
  action: string
  actorName: string | null
  codeSuffix: string | null
  holderName: string | null
}

// ---------------------------------------------------------------------------
// Polish glossary
// ---------------------------------------------------------------------------

const PL = {
  admissions: 'Wejścia',
  attempts: 'Próby',
  filterPlaceholder: 'Filtruj po imieniu i nazwisku',
  admitted: 'Wpuszczonych',
  capacity: 'pojemność',
  colTime: 'Czas',
  colName: 'Imię i nazwisko',
  colTicketType: 'Typ biletu',
  colCode: 'Kod',
  colScannedBy: 'Wpuścił',
  colAction: 'Zdarzenie',
  colSuffix: 'Sufiks kodu',
  empty: 'Brak wejść — jeszcze nikt nie zeskanował biletu na ten koncert.',
  emptyAttempts: 'Brak prób skanowania.',
}

const ACTION_LABELS: Record<string, string> = {
  'ticket.scan.valid': '✓ Wpuszczono',
  'ticket.scan.alreadyUsed': '⚠ Już użyty',
  'ticket.scan.revoked': '✗ Nieważny',
  'ticket.scan.wrongEvent': '✗ Zły koncert',
  'ticket.scan.notFound': '✗ Nie znaleziono',
  'ticket.scan.malformed': '✗ Błędny format',
}

// ---------------------------------------------------------------------------
// Formatters
// ---------------------------------------------------------------------------

const timeFormat = new Intl.DateTimeFormat('pl-PL', {
  timeStyle: 'medium',
  timeZone: TIMEZONE,
})

const dtFormat = new Intl.DateTimeFormat('pl-PL', {
  dateStyle: 'short',
  timeStyle: 'medium',
  timeZone: TIMEZONE,
})

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

type Props = {
  eventId: string
  eventLabel: string
  eventCapacity: number
  isAdmin: boolean
  admitted: AdmittedTicketRow[]
  attempts: ScanAttemptRow[] | null
}

export function ScansClient({
  eventLabel,
  eventCapacity,
  isAdmin,
  admitted,
  attempts,
}: Props) {
  const [activeTab, setActiveTab] = useState<'admissions' | 'attempts'>('admissions')
  const [filter, setFilter] = useState('')

  const filteredAdmitted = filter
    ? admitted.filter((r) =>
        (r.holderName ?? '').toLowerCase().includes(filter.toLowerCase()),
      )
    : admitted

  return (
    <main className="mx-auto max-w-[900px] px-4 py-8">
      <h1 className="mb-1 font-serif text-2xl font-bold">{eventLabel}</h1>
      <p className="mb-6 text-sm text-[var(--color-text-secondary)]">
        {PL.admitted}: <strong>{admitted.length}</strong> / {eventCapacity}{' '}
        {PL.capacity}
      </p>

      {/* Tabs */}
      <div className="mb-4 flex gap-4 border-b border-[var(--color-border)]">
        <button
          type="button"
          onClick={() => setActiveTab('admissions')}
          className={`min-h-[44px] px-4 pb-2 text-sm font-semibold ${
            activeTab === 'admissions'
              ? 'border-b-2 border-accent text-accent'
              : 'text-[var(--color-text-secondary)]'
          }`}
        >
          {PL.admissions}
        </button>
        {isAdmin && attempts !== null && (
          <button
            type="button"
            onClick={() => setActiveTab('attempts')}
            className={`min-h-[44px] px-4 pb-2 text-sm font-semibold ${
              activeTab === 'attempts'
                ? 'border-b-2 border-accent text-accent'
                : 'text-[var(--color-text-secondary)]'
            }`}
          >
            {PL.attempts}
          </button>
        )}
      </div>

      {/* Admissions tab */}
      {activeTab === 'admissions' && (
        <div>
          <input
            type="search"
            placeholder={PL.filterPlaceholder}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="mb-4 w-full rounded border border-[var(--color-border-input)] px-3 py-2 text-sm"
          />

          {filteredAdmitted.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)]">
              {admitted.length === 0 ? PL.empty : 'Brak wyników dla tego filtra.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--color-border)]">
                    <th className="py-2 pr-4">{PL.colTime}</th>
                    <th className="py-2 pr-4">{PL.colName}</th>
                    <th className="py-2 pr-4">{PL.colTicketType}</th>
                    <th className="py-2 pr-4">{PL.colCode}</th>
                    <th className="py-2">{PL.colScannedBy}</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAdmitted.map((row, i) => (
                    // Using index+time as key since we don't have a unique id here
                    <tr key={`${i}-${row.usedAt.getTime()}`} className="border-b border-[var(--color-border)]">
                      <td className="py-2 pr-4 font-mono">
                        {timeFormat.format(row.usedAt)}
                      </td>
                      <td className="py-2 pr-4">{row.holderName ?? '—'}</td>
                      <td className="py-2 pr-4 text-[var(--color-text-secondary)]">
                        {row.ticketTypeLabel || '—'}
                      </td>
                      <td className="py-2 pr-4 font-mono text-xs">
                        {row.code}
                      </td>
                      <td className="py-2 text-[var(--color-text-secondary)]">
                        {row.usedByName ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Attempts tab — admin only */}
      {activeTab === 'attempts' && isAdmin && attempts !== null && (
        <div>
          {attempts.length === 0 ? (
            <p className="text-sm text-[var(--color-text-secondary)]">{PL.emptyAttempts}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--color-border)]">
                    <th className="py-2 pr-4">{PL.colTime}</th>
                    <th className="py-2 pr-4">{PL.colAction}</th>
                    <th className="py-2 pr-4">{PL.colName}</th>
                    <th className="py-2 pr-4">{PL.colSuffix}</th>
                    <th className="py-2">{PL.colScannedBy}</th>
                  </tr>
                </thead>
                <tbody>
                  {attempts.map((row, i) => (
                    <tr key={`${i}-${row.at.getTime()}`} className="border-b border-[var(--color-border)]">
                      <td className="py-2 pr-4 font-mono">
                        {dtFormat.format(row.at)}
                      </td>
                      <td className="py-2 pr-4">
                        {ACTION_LABELS[row.action] ?? row.action}
                      </td>
                      <td className="py-2 pr-4">{row.holderName ?? '—'}</td>
                      <td className="py-2 pr-4 font-mono text-xs">
                        {row.codeSuffix ?? '—'}
                      </td>
                      <td className="py-2 text-[var(--color-text-secondary)]">
                        {row.actorName ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </main>
  )
}
