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
    SELECT id, number, customer_name, issued_at, voided_by, voided_at, void_reason
    FROM invoices WHERE id = ${id}
  `
  if (!invoice) return fail('There is no such invoice', 404)

  const lines = await sql`
    SELECT line_no, description, unit_price, quantity
    FROM invoice_lines WHERE invoice_id = ${id} ORDER BY line_no
  `
  // The date as text: the driver would shift a DATE into the server's time zone.
  const payments = await sql`
    SELECT id, amount, method, paid_on::text AS paid_on, created_at,
           reversed_by, reversed_at, reversal_reason
    FROM invoice_payments WHERE invoice_id = ${id} ORDER BY paid_on, created_at
  `
  return ok({ invoice, lines, payments })
}
