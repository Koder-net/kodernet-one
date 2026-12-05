import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { mayVoidOrReverse, parseReason } from '@/lib/sales/invoice.ts'
import { reversePayment } from '@/lib/db/invoices.ts'
import { colomboDate } from '@/lib/input.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Reverses a payment row while preserving its audit trail. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string; paymentId: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  if (!mayVoidOrReverse(actor)) return fail('Only owners and admins may reverse a payment', 403)
  const { id, paymentId } = await ctx.params

  const parsed = parseReason(await req.json().catch(() => null))
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const result = await reversePayment(client, id, paymentId, parsed.value, actor.id, colomboDate(new Date()))
    if (!result.ok) return fail(result.reason, result.status)
    await logAdminAction(
      actor.id,
      'invoice_payment_reverse',
      id,
      { payment_id: paymentId, reason: parsed.value },
      clientIp(req.headers),
    )
    return ok({ success: true })
  } finally {
    client.release()
  }
}
