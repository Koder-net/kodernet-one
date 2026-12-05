import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor, isAuthorized } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parseSendRequest } from '@/lib/comms/messaging.ts'
import { listQuotationSends, sendAndLogQuotation } from '@/lib/db/quotation-sends.ts'
import { getQuotationDetail } from '@/lib/db/quotations.ts'
import { clientIp, fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Lists logged send attempts for a quotation. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAuthorized(req))) return unauthorized()
  const { id } = await ctx.params
  const pool = getPool()
  const quotation = await getQuotationDetail(pool, id)
  if (!quotation) return fail('Quotation not found', 404)

  const sends = await listQuotationSends(pool, id)
  return ok({ sends })
}

/** Sends a quotation via WhatsApp primary / Email secondary (D13) with retry logging. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const parsed = parseSendRequest(await req.json().catch(() => null))
  if (!parsed.ok) return fail(parsed.reason)

  const pool = getPool()
  const result = await sendAndLogQuotation(pool, {
    quotationId: id,
    channel: parsed.value.channel,
    mode: parsed.value.mode,
    actorId: actor.id,
  })
  if (!result.ok) return fail(result.reason, result.status)

  await logAdminAction(
    actor.id,
    'quotation_send',
    id,
    {
      channel: parsed.value.channel,
      mode: parsed.value.mode,
      outcomes: result.results.map((r) => ({
        channel: r.channel,
        ok: r.ok,
        attempts: r.attempts,
        provider: r.provider,
      })),
    },
    clientIp(req.headers)
  )

  const allSucceeded = result.results.every((r) => r.ok)
  return ok(
    {
      success: allSucceeded,
      results: result.results,
      sends: result.sends,
    },
    { status: allSucceeded ? 200 : 502 }
  )
}
