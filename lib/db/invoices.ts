// The database side of invoices (S1, S5, QT8). Invoices are never changed or deleted,
// which is what keeps the numbers without gaps.
import { randomUUID } from "node:crypto";
import { colomboDate } from "../input.ts";
import { fromDbNumeric, toDbNumeric, type Cents } from "../money.ts";
import type { InvoiceDocumentData, LineKind } from "../sales/document-content.ts";
import { formatInvoiceNumber, invoiceYear, type NewInvoice, type NewPayment } from "../sales/invoice.ts";
import { addTransaction } from "./accounts.ts";
import { getQuotationDetail } from "./quotations.ts";
import { inTransaction, type QueryClient } from "./transaction.ts";

/** Takes the year's next number and stores the invoice. Call it inside a transaction. */
async function storeInvoice(
  client: QueryClient,
  input: NewInvoice,
  actorId: string,
  now: Date,
): Promise<{ id: string; number: string }> {
  const id = randomUUID();
  const year = invoiceYear(now);
  const counter = await client.query(
    `INSERT INTO invoice_sequences (id, year, last_number) VALUES ($1, $2, 1)
     ON CONFLICT (year) DO UPDATE SET last_number = invoice_sequences.last_number + 1
     RETURNING last_number`,
    [randomUUID(), year],
  );
  const sequence = (counter.rows[0] as { last_number: number }).last_number;
  const number = formatInvoiceNumber(year, sequence);

  await client.query(
    `INSERT INTO invoices (id, number, year, seq, customer_name, created_by, issued_at,
                           customer_phone, customer_email, business_type, notes, discount_amount, quotation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      id,
      number,
      year,
      sequence,
      input.customerName,
      actorId,
      now,
      input.customerPhone ?? null,
      input.customerEmail ?? null,
      input.businessType ?? null,
      input.notes ?? null,
      toDbNumeric(input.discountCents ?? BigInt(0)),
      input.quotationId ?? null,
    ],
  );
  for (const [index, line] of input.lines.entries()) {
    await client.query(
      `INSERT INTO invoice_lines (id, invoice_id, line_no, description, unit_price, quantity, item_kind)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [randomUUID(), id, index + 1, line.description, toDbNumeric(line.unitPriceCents), line.quantity, line.itemKind ?? null],
    );
  }
  return { id, number };
}

/**
 * Stores the invoice in one transaction. The counter row stays locked until then,
 * so a failure gives its number back.
 */
export function issueInvoice(
  client: QueryClient,
  input: NewInvoice,
  actorId: string,
  now: Date,
): Promise<{ id: string; number: string }> {
  return inTransaction(client, "BEGIN", () => storeInvoice(client, input, actorId, now));
}

export type PaymentResult = { ok: true; id: string } | { ok: false; status: 404 | 409; reason: string };
export type InvoiceMutationResult = { ok: true } | { ok: false; status: 404 | 409; reason: string };

/** Stores a payment, refusing before it writes anything. Call it inside a transaction. */
async function storePayment(
  client: QueryClient,
  invoiceId: string,
  payment: NewPayment,
  actorId: string,
): Promise<PaymentResult> {
    // Locks the invoice, so two payments cannot both see the same balance.
    const found = await client.query("SELECT id, number, voided_at FROM invoices WHERE id = $1 FOR UPDATE", [invoiceId]);
    const invoice = found.rows[0] as { id: string; number?: string; voided_at?: string | null } | undefined;
    if (!invoice) return { ok: false, status: 404, reason: "There is no such invoice" };
    if (invoice.voided_at != null) {
      return { ok: false, status: 409, reason: "A voided invoice cannot take a payment" };
    }

    const owed = await client.query(
      `SELECT ((SELECT COALESCE(SUM(unit_price * quantity), 0) FROM invoice_lines WHERE invoice_id = $1)
             - (SELECT discount_amount FROM invoices WHERE id = $1)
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
}

/** Records a payment. Voided invoices, reversed payments' offsets, and overpayments are handled atomically. */
export function addPayment(
  client: QueryClient,
  invoiceId: string,
  payment: NewPayment,
  actorId: string,
): Promise<PaymentResult> {
  return inTransaction(client, "BEGIN", () => storePayment(client, invoiceId, payment, actorId));
}

export type ConversionResult =
  | { ok: true; id: string; number: string; paymentId: string | null }
  | { ok: false; status: 404 | 409; reason: string };

class ConversionRefused extends Error {
  readonly status: 404 | 409;
  constructor(reason: string, status: 404 | 409) {
    super(reason);
    this.status = status;
  }
}

/**
 * Makes an invoice from a quotation, with its prices, discount and delivery, and
 * records the advance if one was received. All or nothing. The quotation becomes
 * accepted, and leaves the quotation list while the invoice is not voided (QT8).
 */
export async function convertQuotation(
  client: QueryClient,
  quotationId: string,
  advance: NewPayment | null,
  actorId: string,
  now: Date,
): Promise<ConversionResult> {
  try {
    return await inTransaction(client, "BEGIN", async (): Promise<ConversionResult> => {
      // The lock makes a second conversion wait, then see the first one's invoice.
      await client.query("SELECT id FROM quotations WHERE id = $1 FOR UPDATE", [quotationId]);
      const quotation = await getQuotationDetail(client, quotationId);
      if (!quotation) throw new ConversionRefused("Quotation not found", 404);
      if (quotation.status === "declined" || quotation.status === "expired") {
        throw new ConversionRefused(`A ${quotation.status} quotation cannot become an invoice`, 409);
      }
      const live = await client.query("SELECT number FROM invoices WHERE quotation_id = $1 AND voided_at IS NULL", [
        quotationId,
      ]);
      const existing = live.rows[0] as { number: string } | undefined;
      if (existing) throw new ConversionRefused(`This quotation is already invoice ${existing.number}`, 409);
      if (fromDbNumeric(quotation.taxAmount) > BigInt(0)) {
        throw new ConversionRefused("This quotation has tax, and invoices carry none (Kodernet is not VAT registered)", 409);
      }

      const lines = quotation.lines.map((line) => ({
        description: line.itemName,
        unitPriceCents: fromDbNumeric(line.unitPrice),
        quantity: line.quantity,
        itemKind: line.itemKind as LineKind,
      }));
      if (lines.some((line) => line.unitPriceCents <= BigInt(0))) {
        throw new ConversionRefused("A line with no price cannot be invoiced", 409);
      }
      const delivery: Cents = fromDbNumeric(quotation.deliveryCharge);
      if (delivery > BigInt(0)) {
        lines.push({ description: "Delivery Charges", unitPriceCents: delivery, quantity: 1, itemKind: "delivery" });
      }

      const invoice = await storeInvoice(
        client,
        {
          customerName: quotation.customerName,
          customerPhone: quotation.customerPhone ?? undefined,
          customerEmail: quotation.customerEmail ?? undefined,
          businessType: quotation.businessType ?? undefined,
          notes: quotation.notes ?? undefined,
          discountCents: fromDbNumeric(quotation.lineDiscounts) + fromDbNumeric(quotation.quoteDiscount),
          quotationId,
          lines,
        },
        actorId,
        now,
      );

      let paymentId: string | null = null;
      if (advance) {
        const paid = await storePayment(client, invoice.id, advance, actorId);
        // Thrown, so the invoice and its number are undone with it.
        if (!paid.ok) throw new ConversionRefused(paid.reason, paid.status);
        paymentId = paid.id;
      }

      await client.query(
        "UPDATE quotations SET status = 'accepted', issued_at = COALESCE(issued_at, now()), updated_at = now() WHERE id = $1",
        [quotationId],
      );
      return { ok: true, ...invoice, paymentId };
    });
  } catch (error) {
    if (error instanceof ConversionRefused) return { ok: false, status: error.status, reason: error.message };
    throw error;
  }
}

export type InvoiceDocument = InvoiceDocumentData & { googleDocId: string | null; googleDocHash: string | null };

/** Everything the invoice's document says, with the Google Doc already made for it. */
export async function getInvoiceDocument(client: QueryClient, invoiceId: string): Promise<InvoiceDocument | null> {
  const found = await client.query(
    `SELECT i.number, i.issued_at, i.voided_at, i.customer_name, i.customer_phone, i.business_type, i.notes,
            i.discount_amount, i.google_doc_id, i.google_doc_hash,
            (SELECT COALESCE(SUM(p.amount), 0) FROM invoice_payments p
              WHERE p.invoice_id = i.id AND p.reversed_at IS NULL)::numeric(14,2) AS paid
     FROM invoices i WHERE i.id = $1`,
    [invoiceId],
  );
  const row = found.rows[0] as
    | {
        number: string;
        issued_at: string | Date;
        voided_at: string | Date | null;
        customer_name: string;
        customer_phone: string | null;
        business_type: string | null;
        notes: string | null;
        discount_amount: string;
        google_doc_id: string | null;
        google_doc_hash: string | null;
        paid: string;
      }
    | undefined;
  if (!row) return null;

  // A line typed by hand has no kind: it takes the catalog's when the name is a catalog item's,
  // so that hardware is still grouped on the document.
  const lines = await client.query(
    `SELECT l.description, l.unit_price, l.quantity,
            COALESCE(l.item_kind, (SELECT c.kind FROM catalog_items c
               WHERE lower(c.name) = lower(regexp_replace(l.description, ' *[(](new|used)[)]$', '', 'i')) LIMIT 1)) AS item_kind
     FROM invoice_lines l WHERE l.invoice_id = $1 ORDER BY l.line_no`,
    [invoiceId],
  );
  return {
    number: row.number,
    issuedAt: row.issued_at instanceof Date ? row.issued_at.toISOString() : row.issued_at,
    voided: row.voided_at != null,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    businessType: row.business_type,
    notes: row.notes,
    discount: row.discount_amount,
    paid: row.paid,
    lines: (lines.rows as { description: string; unit_price: string; quantity: number; item_kind: LineKind }[]).map(
      (line) => ({
        description: line.description,
        unitPrice: line.unit_price,
        quantity: line.quantity,
        kind: line.item_kind,
      }),
    ),
    googleDocId: row.google_doc_id,
    googleDocHash: row.google_doc_hash,
  };
}

/** Remembers the Google Doc made for an invoice, and what it said. The invoice itself is unchanged. */
export async function setInvoiceDoc(client: QueryClient, invoiceId: string, docId: string, hash: string): Promise<void> {
  await client.query("UPDATE invoices SET google_doc_id = $2, google_doc_hash = $3 WHERE id = $1", [invoiceId, docId, hash]);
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
