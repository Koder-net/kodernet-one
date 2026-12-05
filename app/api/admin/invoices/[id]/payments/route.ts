import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parsePayment } from '@/lib/sales/invoice.ts'
import { addPayment } from '@/lib/db/invoices.ts'
import { toDbNumeric } from '@/lib/money.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  const { id } = await ctx.params

  const parsed = parsePayment(await req.json().catch(() => null), new Date())
  if (!parsed.ok) return fail(parsed.reason)
  if (!parsed.value.accountId) return fail('Select an account to deposit this payment into')

  const client = await getPool().connect()
  try {
    const result = await addPayment(client, id, parsed.value, actor.id)
    if (!result.ok) return fail(result.reason, result.status)
    await logAdminAction(
      actor.id,
      'invoice_payment_add',
      id,
      {
        payment_id: result.id,
        amount: toDbNumeric(parsed.value.amountCents),
        account_id: parsed.value.accountId,
      },
      clientIp(req.headers)
    )
    return ok({ success: true, id: result.id }, { status: 201 })
  } finally {
    client.release()
  }
}
