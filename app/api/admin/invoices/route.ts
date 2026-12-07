import { NextRequest } from 'next/server'
import { getPool, sql } from '@/lib/db.ts'
import { getActor, isAuthorized } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parseNewInvoice } from '@/lib/sales/invoice.ts'
import { issueInvoice } from '@/lib/db/invoices.ts'
import { QUOTE_NUMBER_OFFSET } from '@/lib/db/quotations.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** The latest 200 invoices. Amounts are NUMERIC strings. */
export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) return unauthorized()

  const invoices = await sql`
    SELECT id, number, customer_name, issued_at, voided_by, voided_at, void_reason, total, paid,
           quotation_number,
           (CASE WHEN voided_at IS NOT NULL THEN 0 ELSE total - paid END)::numeric(14,2) AS balance
    FROM (
      SELECT i.id, i.number, i.customer_name, i.issued_at, i.year, i.seq,
             i.voided_by, i.voided_at, i.void_reason,
        (SELECT q.quote_number + ${QUOTE_NUMBER_OFFSET}::int FROM quotations q WHERE q.id = i.quotation_id)::int AS quotation_number,
        ((SELECT COALESCE(SUM(l.unit_price * l.quantity), 0) FROM invoice_lines l WHERE l.invoice_id = i.id)
           - i.discount_amount)::numeric(14,2) AS total,
        (SELECT COALESCE(SUM(p.amount), 0) FROM invoice_payments p WHERE p.invoice_id = i.id AND p.reversed_at IS NULL)::numeric(14,2) AS paid
      FROM invoices i
    ) AS found
    ORDER BY year DESC, seq DESC
    LIMIT 200
  `
  return ok({ invoices })
}

/** Issues an invoice. It cannot be changed or deleted afterwards. */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const parsed = parseNewInvoice(await req.json().catch(() => null))
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const invoice = await issueInvoice(client, parsed.value, actor.id, new Date())
    await logAdminAction(actor.id, 'invoice_create', invoice.id, { number: invoice.number }, clientIp(req.headers))
    return ok({ success: true, ...invoice }, { status: 201 })
  } finally {
    client.release()
  }
}
