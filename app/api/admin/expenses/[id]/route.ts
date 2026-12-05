import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { mayApprove, parseExpenseChange } from '@/lib/finance/expense.ts'
import { changeExpense } from '@/lib/db/expenses.ts'
import { colomboDate } from '@/lib/input.ts'
import { toDbNumeric } from '@/lib/money.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** `{ action: "edit" | "approve" | "reverse" }`, see parseExpenseChange. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  const { id } = await ctx.params

  const parsed = parseExpenseChange(await req.json().catch(() => null), new Date())
  if (!parsed.ok) return fail(parsed.reason)
  const change = parsed.value
  if (change.action !== 'edit' && !mayApprove(actor)) {
    return fail('Only owners and admins approve or reverse expenses', 403)
  }
  if (change.action === 'approve' && !change.accountId) {
    return fail('Select an account to pay this expense from')
  }

  const client = await getPool().connect()
  try {
    const result = await changeExpense(client, id, change, actor.id, colomboDate(new Date()))
    if (!result.ok) return fail(result.reason, result.status)
    await logAdminAction(
      actor.id,
      `expense_${change.action}`,
      id,
      change.action === 'edit'
        ? { amount: toDbNumeric(change.expense.amountCents), spent_on: change.expense.spentOn }
        : change.action === 'approve'
          ? { account_id: change.accountId }
          : null,
      clientIp(req.headers)
    )
    return ok({ success: true })
  } finally {
    client.release()
  }
}
