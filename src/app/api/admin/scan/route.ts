import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentAdmin } from '@/lib/server/auth'
import { scanTicket } from '@/lib/server/scanner'
import { rateLimit } from '@/lib/server/ratelimit'

export const dynamic = 'force-dynamic'
export const maxDuration = 10

const bodySchema = z.object({
  code: z.string().min(1).max(64),
  eventId: z.uuid(),
})

export async function POST(request: Request): Promise<Response> {
  const admin = await getCurrentAdmin()
  if (!admin) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 })
  if (admin.role !== 'ADMIN' && admin.role !== 'SCANNER') {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  }

  const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'unknown'
  if (!rateLimit(`scan:${admin.id}`, 300, 60_000)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 })
  }
  if (!rateLimit(`scan:ip:${ip}`, 600, 60_000)) {
    return NextResponse.json({ error: 'rate_limited' }, { status: 429 })
  }

  let body: z.infer<typeof bodySchema>
  try {
    body = bodySchema.parse(await request.json())
  } catch {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 })
  }

  const result = await scanTicket({
    code: body.code,
    eventId: body.eventId,
    adminId: admin.id,
  })

  // 200 always: the discriminated union carries the distinction the UI needs.
  // HTTP status codes would collapse NOT_FOUND and REVOKED into 404 and lose
  // information at the one layer that cannot reconstruct it.
  return NextResponse.json(result, { status: 200 })
}
