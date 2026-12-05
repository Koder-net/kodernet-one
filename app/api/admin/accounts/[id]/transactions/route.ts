import { NextRequest } from 'next/server'
import { getPool, sql } from '@/lib/db.ts'
import { getActor, isAuthorized } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parseTransaction } from '@/lib/finance/account.ts'
import { addTransaction } from '@/lib/db/accounts.ts'
import { toDbNumeric } from '@/lib/money.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** The latest 200 transactions of one account. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAuthorized(req))) return unauthorized()
  const { id } = await ctx.params

  const [account] = await sql`SELECT id, name FROM accounts WHERE id = ${id}`
  if (!account) return fail('There is no such account', 404)

  // The date as text: the driver would shift a DATE into the server's time zone.
  const transactions = await sql`
    SELECT id, amount, description, occurred_on::text AS occurred_on, recorded_by, created_at
    FROM account_transactions
    WHERE account_id = ${id}
    ORDER BY account_transactions.occurred_on DESC, created_at DESC
    LIMIT 200
  `
  return ok({ account, transactions })
}

/** Adds a transaction. A mistake is corrected by an opposite one, never by an edit. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  const { id } = await ctx.params

  const parsed = parseTransaction(await req.json().catch(() => null), new Date())
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const transactionId = await addTransaction(client, id, parsed.value, actor.id)
    if (transactionId === null) return fail('There is no such account', 404)
    await logAdminAction(
      actor.id,
      'account_transaction_add',
      id,
      { transaction_id: transactionId, amount: toDbNumeric(parsed.value.amountCents) },
      clientIp(req.headers)
    )
    return ok({ success: true, id: transactionId }, { status: 201 })
  } finally {
    client.release()
  }
}
