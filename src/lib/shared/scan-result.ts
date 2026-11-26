// Discriminated-union result type for a ticket scan operation.
// Lives in shared/ so both the server scanner and the client UI can import it
// without violating the ESLint @/lib/server/* ban on components.

export type ScannedTicket = {
  code: string
  holderName: string | null
  concertTitle: string
  eventId: string
}

export type ScanResult =
  | { state: 'VALID'; ticket: ScannedTicket }
  | { state: 'ALREADY_USED'; ticket: ScannedTicket; usedAt: Date; usedByName: string | null }
  | { state: 'REVOKED'; ticket: ScannedTicket }
  | {
      state: 'WRONG_EVENT'
      ticket: ScannedTicket
      correctEvent: { title: string; slug: string; startsAt: Date }
    }
  | { state: 'NOT_FOUND' }
