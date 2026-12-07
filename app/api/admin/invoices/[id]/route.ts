import { NextRequest } from 'next/server'
import { sql } from '@/lib/db.ts'
import { isAuthorized } from '@/lib/auth.ts'
import { ok, fail, unauthorized, preflight } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** One invoice with its lines and payments. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAuthorized(req))) return unauthorized()
  const { id } = await ctx.params

  const [invoice] = await sql`
    SELECT id, number, customer_name, customer_phone, business_type, notes, discount_amount,
           issued_at, voided_by, voided_at, void_reason
    FROM invoices WHERE id = ${id}
  `
  if (!invoice) return fail('There is no such invoice', 404)

  const lines = await sql`
    SELECT line_no, description, unit_price, quantity
    FROM invoice_lines WHERE invoice_id = ${id} ORDER BY line_no
  `
  // The date as text: the driver would shift a DATE into the server's time zone.
  const payments = await sql`
    SELECT p.id, p.amount, p.method, p.paid_on::text AS paid_on, p.created_at,
           p.reversed_by, p.reversed_at, p.reversal_reason, p.account_id, a.name AS account_name
    FROM invoice_payments p
    LEFT JOIN accounts a ON a.id = p.account_id
    WHERE p.invoice_id = ${id} ORDER BY p.paid_on, p.created_at
  `
  return ok({ invoice, lines, payments })
}
