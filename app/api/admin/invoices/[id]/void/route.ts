import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { mayVoidOrReverse, parseReason } from '@/lib/sales/invoice.ts'
import { voidInvoice } from '@/lib/db/invoices.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Voids an unpaid invoice while keeping its gap-free number on record. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  if (!mayVoidOrReverse(actor)) return fail('Only owners and admins may void an invoice', 403)
  const { id } = await ctx.params

  const parsed = parseReason(await req.json().catch(() => null))
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const result = await voidInvoice(client, id, parsed.value, actor.id)
    if (!result.ok) return fail(result.reason, result.status)
    await logAdminAction(actor.id, 'invoice_void', id, { reason: parsed.value }, clientIp(req.headers))
    return ok({ success: true })
  } finally {
    client.release()
  }
}
