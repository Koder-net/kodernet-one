import { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'
import { sql } from '@/lib/db.ts'
import { getActor, isAuthorized } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parseExpense } from '@/lib/finance/expense.ts'
import { toDbNumeric } from '@/lib/money.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** The latest 200 expenses by date spent, and the categories. */
export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) return unauthorized()

  // The date as text: the driver would shift a DATE into the server's time zone.
  const expenses = await sql`
    SELECT e.id, e.category_id, c.name AS category, e.description, e.amount, e.spent_on::text AS spent_on,
           e.status, e.created_by, e.approved_by, e.approved_at, e.reversed_by, e.reversed_at, e.reversal_reason,
           e.account_id, a.name AS account_name
    FROM expenses e
    JOIN expense_categories c ON c.id = e.category_id
    LEFT JOIN accounts a ON a.id = e.account_id
    ORDER BY e.spent_on DESC, e.created_at DESC
    LIMIT 200
  `
  const categories = await sql`SELECT id, name FROM expense_categories ORDER BY name`
  return ok({ expenses, categories })
}

/** Records a draft. It counts only once approved. */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const parsed = parseExpense(await req.json().catch(() => null), new Date())
  if (!parsed.ok) return fail(parsed.reason)
  const { categoryId, description, amountCents, spentOn } = parsed.value
  const amount = toDbNumeric(amountCents)

  const id = randomUUID()
  const rows = await sql`
    INSERT INTO expenses (id, category_id, description, amount, spent_on, created_by)
    SELECT ${id}, c.id, ${description}, ${amount}, ${spentOn}, ${actor.id}
    FROM expense_categories c WHERE c.id = ${categoryId}
    RETURNING id
  `
  if (rows.length === 0) return fail('There is no such category', 404)

  await logAdminAction(actor.id, 'expense_create', id, { amount, spent_on: spentOn }, clientIp(req.headers))
  return ok({ success: true, id }, { status: 201 })
}
