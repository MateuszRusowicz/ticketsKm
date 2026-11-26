# Plan 07 — Door Scanner Manual Test

Written: 27 October 2026. Run this walkthrough on a real device over HTTPS (Vercel
preview) or `localhost` (secure context for camera). Two test accounts:
`admin@krzyzowa-music.eu` (ADMIN) and `mde@krzyzowa-music.eu` (SCANNER).

> **Prerequisite:** at least one PAID order with VALID tickets must exist.
> Use `pnpm db:seed` locally, then create a test payment via the Stripe
> test flow, or use an existing seeded order.

---

| # | Scenario | Steps | Expected |
|---|---|---|---|
| A | Happy scan | 1. Log in as ADMIN. 2. Navigate to `/admin/scan`. 3. Pick a concert. 4. Click "Włącz skaner". Grant camera permission. 5. Point camera at a QR printed from a Plan 06 PDF. | Green full-screen banner, holder name displayed, counter "Wpuszczone" increments by 1. |
| B | Double scan (same device) | Scan the same QR again immediately after case A. | Amber "Już wykorzystany" banner with the original scan time and admin name from case A. The ticket row's `usedAt` and `usedByAdminId` are unchanged. |
| C | Concurrent double scan (two devices) | Open `/admin/scan` on a second browser profile or phone. Pick the same concert. Point both scanners at the same QR of a NEW (un-scanned) ticket. Release triggers as close to simultaneously as possible. | Exactly one device shows green "Wejście OK", the other shows amber "Już wykorzystany". Both outcomes are correct — the atomic `UPDATE ... WHERE status = 'VALID'` ensures exactly one scan wins. |
| D | Wrong concert | Scan a QR for a ticket that belongs to a DIFFERENT concert than the one selected in the picker. | Red "Nie na ten koncert" banner. The subtitle names the correct concert. The ticket row is unchanged (status still VALID). |
| E | Revoked / refunded ticket | Refund an order via the admin panel (Plan 08) or set `Ticket.status = 'REVOKED'` directly in the DB. Then scan its QR. | Red "Bilet nieważny — zwrócony lub anulowany" banner. |
| F | Not found (unknown code) | Type a 26-character Crockford string that is not in the database into the manual entry field. | Red "Nie znaleziono" banner. No network error (server returns 200 with state=NOT_FOUND). |
| G | Malformed code (not Crockford) | Type `i-am-not-a-code` into the manual entry field. | Red "Nie znaleziono" banner (same copy as F — no oracle leak). The server never queries the Ticket table for malformed codes. |
| H | Camera denied | Click "Włącz skaner", then deny camera permission in the browser prompt. | Camera button shows denied state. Manual entry section is still visible and functional. |
| I | Rate limit | Script 301 rapid POST requests to `/api/admin/scan` with the same admin session, within 60 seconds. The 301st returns HTTP 429. | The scanner page may show a red banner or a network error. Rate limit resets after the window expires. |
| J | SCANNER sees admissions list | 1. Log in as the SCANNER account. 2. Navigate to `/admin/scan`. 3. Pick a concert, scan 2–3 tickets. 4. Click "Zobacz wpuszczone". | `/admin/events/<id>/scans` renders the "Wejścia" tab. Holder names, times, and "Wpuścił" column are present. The "Próby" tab is **absent from the DOM** entirely (not hidden, not present). No `Order.email`, `total`, or `reference` fields appear anywhere in the response. Inspect DevTools → Network. |
| K | ADMIN sees both tabs | Log in as ADMIN, navigate to `/admin/events/<id>/scans`. | Both "Wejścia" and "Próby" tabs are rendered. The "Próby" tab contains NOT_FOUND / MALFORMED / WRONG_EVENT / REVOKED entries from the earlier walkthrough steps. |
| L | SCANNER cannot reach attempts tab by URL | While logged in as SCANNER, navigate directly to `/admin/events/<id>/scans`. Inspect the page HTML. | The "Próby" tab element is not present in the DOM. The page component never calls `listScanAttempts` for a SCANNER session — verify in server logs (no `AuditLog` query in the request trace). |
| M | SCANNER cannot reach event admin page | While logged in as SCANNER, navigate directly to `/admin/events/<id>`. | Redirected to `/admin/scan`. The existing `requireAdmin()` guard at the top of the event page is unchanged. |

---

## Notes for camera testing

- **HTTPS is required for `getUserMedia` in production.** `localhost` works
  as a secure context in Chrome/Firefox/Safari. On a real phone, use the
  Vercel preview URL (starts with `https://`).
- **iOS Safari does not support `navigator.vibrate`.** The audio tone still
  fires. No action required — the guard `if ('vibrate' in navigator)` is in
  the code.
- **WebAudio needs a user gesture on iOS.** The `AudioContext` is created
  inside the camera-start button click handler, so this is handled. If the
  first tone is silent on iOS, tap the camera button again.
- **Dual-camera Android phones.** `facingMode: 'environment'` picks the
  primary rear camera. If scanning quality is poor, the camera-picker
  enhancement (from the plan's Risks section) can be added in a follow-up.
