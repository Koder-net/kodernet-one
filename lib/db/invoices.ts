// The database side of invoices (S1). Invoices are never changed or deleted,
// which is what keeps the numbers without gaps.
import { randomUUID } from "node:crypto";
import { colomboDate } from "../input.ts";
import { fromDbNumeric, toDbNumeric } from "../money.ts";
import { formatInvoiceNumber, invoiceYear, type NewInvoice, type NewPayment } from "../sales/invoice.ts";
import { addTransaction } from "./accounts.ts";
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
export type InvoiceMutationResult = { ok: true } | { ok: false; status: 404 | 409; reason: string };

/** Records a payment. Voided invoices, reversed payments' offsets, and overpayments are handled atomically. */
export function addPayment(
  client: QueryClient,
  invoiceId: string,
  payment: NewPayment,
  actorId: string,
): Promise<PaymentResult> {
  return inTransaction(client, "BEGIN", async (): Promise<PaymentResult> => {
    // Locks the invoice, so two payments cannot both see the same balance.
    const found = await client.query("SELECT id, number, voided_at FROM invoices WHERE id = $1 FOR UPDATE", [invoiceId]);
    const invoice = found.rows[0] as { id: string; number?: string; voided_at?: string | null } | undefined;
    if (!invoice) return { ok: false, status: 404, reason: "There is no such invoice" };
    if (invoice.voided_at != null) {
      return { ok: false, status: 409, reason: "A voided invoice cannot take a payment" };
    }

    const owed = await client.query(
      `SELECT ((SELECT COALESCE(SUM(unit_price * quantity), 0) FROM invoice_lines WHERE invoice_id = $1)
             - (SELECT COALESCE(SUM(amount), 0) FROM invoice_payments WHERE invoice_id = $1 AND reversed_at IS NULL))::numeric(14,2) AS balance`,
      [invoiceId],
    );
    if (payment.amountCents > fromDbNumeric((owed.rows[0] as { balance: string }).balance)) {
      return { ok: false, status: 409, reason: "The payment is more than is still owed" };
    }

    let transactionId: string | null = null;
    if (payment.accountId) {
      transactionId = await addTransaction(
        client,
        payment.accountId,
        {
          amountCents: payment.amountCents,
          description: `Invoice ${invoice.number ?? invoiceId} payment (${payment.method})`,
          occurredOn: payment.paidOn,
        },
        actorId,
      );
      if (transactionId === null) {
        return { ok: false, status: 404, reason: "There is no such account" };
      }
    }

    const id = randomUUID();
    if (payment.accountId) {
      await client.query(
        `INSERT INTO invoice_payments (id, invoice_id, amount, method, paid_on, recorded_by, account_id, transaction_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          id,
          invoiceId,
          toDbNumeric(payment.amountCents),
          payment.method,
          payment.paidOn,
          actorId,
          payment.accountId,
          transactionId,
        ],
      );
    } else {
      await client.query(
        `INSERT INTO invoice_payments (id, invoice_id, amount, method, paid_on, recorded_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, invoiceId, toDbNumeric(payment.amountCents), payment.method, payment.paidOn, actorId],
      );
    }
    return { ok: true, id };
  });
}

/** Voids an unpaid (or fully reversed) invoice while keeping its number in sequence. */
export function voidInvoice(
  client: QueryClient,
  invoiceId: string,
  reason: string,
  actorId: string,
): Promise<InvoiceMutationResult> {
  return inTransaction(client, "BEGIN", async (): Promise<InvoiceMutationResult> => {
    const found = await client.query("SELECT id, voided_at FROM invoices WHERE id = $1 FOR UPDATE", [invoiceId]);
    const invoice = found.rows[0] as { id: string; voided_at?: string | null } | undefined;
    if (!invoice) return { ok: false, status: 404, reason: "There is no such invoice" };
    if (invoice.voided_at != null) return { ok: false, status: 409, reason: "This invoice is already voided" };

    const active = await client.query(
      "SELECT COUNT(*)::int AS active_payments FROM invoice_payments WHERE invoice_id = $1 AND reversed_at IS NULL",
      [invoiceId],
    );
    if (((active.rows[0] as { active_payments?: number } | undefined)?.active_payments ?? 0) > 0) {
      return { ok: false, status: 409, reason: "Reverse all active payments before voiding this invoice" };
    }

    await client.query(
      `UPDATE invoices
       SET voided_by = $2, voided_at = now(), void_reason = $3
       WHERE id = $1 AND voided_at IS NULL`,
      [invoiceId, actorId, reason],
    );
    return { ok: true };
  });
}

/** Marks a payment reversed while keeping its row on record, posting an offsetting account withdrawal if linked. */
export function reversePayment(
  client: QueryClient,
  invoiceId: string,
  paymentId: string,
  reason: string,
  actorId: string,
  todayColombo = colomboDate(new Date()),
): Promise<InvoiceMutationResult> {
  return inTransaction(client, "BEGIN", async (): Promise<InvoiceMutationResult> => {
    const foundInvoice = await client.query("SELECT id, number, voided_at FROM invoices WHERE id = $1 FOR UPDATE", [
      invoiceId,
    ]);
    const invoice = foundInvoice.rows[0] as { id: string; number?: string; voided_at?: string | null } | undefined;
    if (!invoice) return { ok: false, status: 404, reason: "There is no such invoice" };
    if (invoice.voided_at != null) return { ok: false, status: 409, reason: "A voided invoice cannot reverse a payment" };

    const updated = await client.query(
      `UPDATE invoice_payments
       SET reversed_by = $3, reversed_at = now(), reversal_reason = $4
       WHERE id = $1 AND invoice_id = $2 AND reversed_at IS NULL
       RETURNING id, amount, method, account_id`,
      [paymentId, invoiceId, actorId, reason],
    );
    const reversed = updated.rows[0] as
      | { id: string; amount?: string; method?: string; account_id?: string | null }
      | undefined;
    if (reversed) {
      if (reversed.account_id && reversed.amount) {
        await addTransaction(
          client,
          reversed.account_id,
          {
            amountCents: -fromDbNumeric(reversed.amount),
            description: `Reversal: Invoice ${invoice.number ?? invoiceId} payment (${reversed.method ?? "payment"})`,
            occurredOn: todayColombo,
          },
          actorId,
        );
      }
      return { ok: true };
    }

    const foundPayment = await client.query(
      "SELECT reversed_at FROM invoice_payments WHERE id = $1 AND invoice_id = $2",
      [paymentId, invoiceId],
    );
    const payment = foundPayment.rows[0] as { reversed_at?: string | null } | undefined;
    if (!payment) return { ok: false, status: 404, reason: "There is no such payment on this invoice" };
    return { ok: false, status: 409, reason: "This payment is already reversed" };
  });
}
