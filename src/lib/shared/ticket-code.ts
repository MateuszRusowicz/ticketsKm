import { randomBytes } from 'node:crypto'

// ---------------------------------------------------------------------------
// Crockford base32 alphabet and constants
// ---------------------------------------------------------------------------

// Crockford alphabet: 0–9 A–Z excluding I L O U (32 symbols).
const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const CROCKFORD_RE = /^[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$/

// ---------------------------------------------------------------------------
// Code generation
// ---------------------------------------------------------------------------

/**
 * Generates a 26-character Crockford base32 ticket code from 16 random bytes.
 *
 * 16 bytes × 8 bits = 128 bits; ⌈128/5⌉ = 26 characters.
 *
 * 128-bit random Crockford base32 (26 chars). Collision probability at 10M
 * codes is ~1.5 × 10^-26 — negligible, but if `Ticket.code`'s unique
 * constraint ever throws inside `fulfilOrder` the transaction rolls back and
 * Stripe retries, so even then the outcome is a one-second delay, not lost
 * money.
 */
export function ticketCode(): string {
  const bytes = randomBytes(16)
  let out = ''
  let value = 0
  let bits = 0
  for (const b of bytes) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) {
      out += CROCKFORD_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += CROCKFORD_ALPHABET[(value << (5 - bits)) & 31]
  return out
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Returns true when the code looks like a valid 26-character Crockford
 * base32 ticket code. Does not check whether it exists in the DB.
 */
export function isValidTicketCode(code: string): boolean {
  return CROCKFORD_RE.test(code)
}
