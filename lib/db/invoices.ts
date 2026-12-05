// The database side of invoices (S1). Invoices are never changed or deleted,
// which is what keeps the numbers without gaps.
import { randomUUID } from "node:crypto";
import { fromDbNumeric, toDbNumeric } from "../money.ts";
import { formatInvoiceNumber, invoiceYear, type NewInvoice, type NewPayment } from "../sales/invoice.ts";
import { inTransaction, type QueryClient } from "./transaction.ts";

/**
 * Takes the year's next number and stores the invoice in one transaction. The
 * counter row stays locked until then, so a failure gives its number back.
 */
export function issueInvoice(
  client: QueryClient,
  input: NewInvoice,
  actorId: string,
  now: Date,
): Promise<{ id: string; number: string }> {
  const id = randomUUID();
  const year = invoiceYear(now);

  return inTransaction(client, "BEGIN", async () => {
    const counter = await client.query(
      `INSERT INTO invoice_sequences (id, year, last_number) VALUES ($1, $2, 1)
       ON CONFLICT (year) DO UPDATE SET last_number = invoice_sequences.last_number + 1
       RETURNING last_number`,
      [randomUUID(), year],
    );
    const sequence = (counter.rows[0] as { last_number: number }).last_number;
    const number = formatInvoiceNumber(year, sequence);

    await client.query(
      `INSERT INTO invoices (id, number, year, seq, customer_name, created_by, issued_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, number, year, sequence, input.customerName, actorId, now],
    );
    for (const [index, line] of input.lines.entries()) {
      await client.query(
        `INSERT INTO invoice_lines (id, invoice_id, line_no, description, unit_price, quantity)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [randomUUID(), id, index + 1, line.description, toDbNumeric(line.unitPriceCents), line.quantity],
      );
    }
    return { id, number };
  });
}

export type PaymentResult = { ok: true; id: string } | { ok: false; status: 404 | 409; reason: string };

/** Records a payment. More than is still owed is refused. */
export function addPayment(
  client: QueryClient,
  invoiceId: string,
  payment: NewPayment,
  actorId: string,
): Promise<PaymentResult> {
  return inTransaction(client, "BEGIN", async (): Promise<PaymentResult> => {
    // Locks the invoice, so two payments cannot both see the same balance.
    const found = await client.query("SELECT id FROM invoices WHERE id = $1 FOR UPDATE", [invoiceId]);
    if (found.rows.length === 0) return { ok: false, status: 404, reason: "There is no such invoice" };

    const owed = await client.query(
      `SELECT ((SELECT COALESCE(SUM(unit_price * quantity), 0) FROM invoice_lines WHERE invoice_id = $1)
             - (SELECT COALESCE(SUM(amount), 0) FROM invoice_payments WHERE invoice_id = $1))::numeric(14,2) AS balance`,
      [invoiceId],
    );
    if (payment.amountCents > fromDbNumeric((owed.rows[0] as { balance: string }).balance)) {
      return { ok: false, status: 409, reason: "The payment is more than is still owed" };
    }

    const id = randomUUID();
    await client.query(
      `INSERT INTO invoice_payments (id, invoice_id, amount, method, paid_on, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, invoiceId, toDbNumeric(payment.amountCents), payment.method, payment.paidOn, actorId],
    );
    return { ok: true, id };
  });
}
