import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { convertQuotation } from '@/lib/db/invoices.ts'
import { parseConversion } from '@/lib/sales/invoice.ts'
import { toDbNumeric } from '@/lib/money.ts'
import { clientIp, fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Turns a quotation into an invoice, with the advance already received if one is given (QT8). */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const parsed = parseConversion(await req.json().catch(() => null), new Date())
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const result = await convertQuotation(client, id, parsed.value, actor.id, new Date())
    if (!result.ok) return fail(result.reason, result.status)

    await logAdminAction(
      actor.id,
      'quotation_convert',
      id,
      {
        invoice_id: result.id,
        number: result.number,
        ...(parsed.value && {
          payment_id: result.paymentId,
          amount: toDbNumeric(parsed.value.amountCents),
          account_id: parsed.value.accountId,
        }),
      },
      clientIp(req.headers)
    )
    return ok({ success: true, id: result.id, number: result.number }, { status: 201 })
  } finally {
    client.release()
  }
}
