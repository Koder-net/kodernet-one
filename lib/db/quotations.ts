// Quotations keep their own copy of each item's name and price (QT2, QT3),
// so a later re-pricing of the catalog never changes an issued quotation.
import { randomUUID } from "node:crypto";
import { fromDbNumeric, toDbNumeric } from "../money.ts";
import {
  calculateQuote,
  canTransitionQuotationStatus,
  discountFromColumns,
  discountToColumns,
  discountToInput,
  type NewQuotation,
  type QuotationDraftInput,
  type QuotationStatus,
  type QuoteDiscountInput,
} from "../sales/quotation.ts";
import { inTransaction, type QueryClient } from "./transaction.ts";

export type QuotationLine = {
  line_no: number;
  item_id: string;
  item_name: string;
  /** NUMERIC as text: read it with fromDbNumeric. */
  unit_price: string;
  quantity: number;
};

export type QuotationLineDetail = {
  lineNo: number;
  itemId: string;
  itemName: string;
  unitPrice: string;
  quantity: number;
  discount: QuoteDiscountInput;
  grossAmount: string;
  discountAmount: string;
  netAmount: string;
};

export type QuotationSummary = {
  id: string;
  status: QuotationStatus;
  customerName: string;
  customerPhone: string | null;
  customerEmail: string | null;
  validUntil: string | null;
  discount: QuoteDiscountInput;
  taxRate: string;
  notes: string | null;
  createdBy: string;
  issuedAt: string | null;
  createdAt: string;
  updatedAt: string;
  lineCount: number;
  linesGross: string;
  lineDiscounts: string;
  subtotal: string;
  quoteDiscount: string;
  taxableAmount: string;
  taxAmount: string;
  total: string;
};

export type QuotationDetail = QuotationSummary & {
  lines: QuotationLineDetail[];
};

type HeaderRow = {
  id: string;
  status: QuotationStatus;
  customer_name: string;
  customer_phone: string | null;
  customer_email: string | null;
  valid_until: string | Date | null;
  discount_kind: string;
  discount_value: string | null;
  tax_rate: string;
  notes: string | null;
  created_by: string;
  issued_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
};

type LineRow = {
  quotation_id: string;
  line_no: number;
  item_id: string;
  item_name: string;
  unit_price: string;
  quantity: number;
  discount_kind: string;
  discount_value: string | null;
};

export type QuotationMutationResult =
  | { ok: true; id: string }
  | { ok: false; reason: string; status: 400 | 404 | 409 };

class QuotationRuleError extends Error {
  readonly status: 400 | 404 | 409;
  constructor(message: string, status: 400 | 404 | 409) {
    super(message);
    this.status = status;
  }
}

function isoOrNull(value: string | Date | null): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function dateTextOrNull(value: string | Date | null): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

async function insertCatalogCopiedLines(
  client: QueryClient,
  quotationId: string,
  lines: QuotationDraftInput["lines"],
  quoteDiscount: QuotationDraftInput["quoteDiscount"],
  taxRate: string,
): Promise<void> {
  const copiedPrices: string[] = [];
  for (const [index, line] of lines.entries()) {
    const discCols = discountToColumns(line.discount);
    const added = await client.query(
      `INSERT INTO quotation_lines
         (id, quotation_id, line_no, item_id, item_name, unit_price, quantity, discount_kind, discount_value)
       SELECT $1, $2, $3, id, name, price, $4, $5, $6 FROM catalog_items WHERE id = $7
       RETURNING unit_price`,
      [randomUUID(), quotationId, index + 1, line.quantity, discCols.kind, discCols.value, line.itemId],
    );
    if (added.rows.length === 0) {
      throw new QuotationRuleError(`Line ${index + 1}: there is no such catalog item`, 400);
    }
    copiedPrices.push(String((added.rows[0] as { unit_price: string }).unit_price));
  }

  const calc = calculateQuote(
    lines.map((line, index) => ({
      unitPriceCents: fromDbNumeric(copiedPrices[index]),
      quantity: line.quantity,
      discount: line.discount,
    })),
    { quoteDiscount, taxRate },
  );
  if (!calc.ok) {
    throw new QuotationRuleError(calc.reason, 400);
  }
}

export function buildQuotationDetail(header: HeaderRow, rows: LineRow[]): QuotationDetail {
  const quoteDiscountParsed = discountFromColumns(header.discount_kind, header.discount_value);
  const quoteDiscount = quoteDiscountParsed.ok ? quoteDiscountParsed.value : undefined;

  const parsedLines = rows.map((row) => {
    const lineDisc = discountFromColumns(row.discount_kind, row.discount_value);
    return {
      row,
      discount: lineDisc.ok ? lineDisc.value : undefined,
      unitPriceCents: fromDbNumeric(row.unit_price),
    };
  });

  const calc = calculateQuote(
    parsedLines.map((entry) => ({
      unitPriceCents: entry.unitPriceCents,
      quantity: entry.row.quantity,
      discount: entry.discount,
    })),
    { quoteDiscount, taxRate: header.tax_rate },
  );

  const computed = calc.ok
    ? calc.value
    : {
        lines: parsedLines.map(() => ({
          grossCents: BigInt(0),
          discountCents: BigInt(0),
          netCents: BigInt(0),
        })),
        linesGrossCents: BigInt(0),
        lineDiscountsCents: BigInt(0),
        subtotalCents: BigInt(0),
        quoteDiscountCents: BigInt(0),
        taxableCents: BigInt(0),
        taxRate: header.tax_rate,
        taxCents: BigInt(0),
        totalCents: BigInt(0),
      };

  const lines: QuotationLineDetail[] = parsedLines.map((entry, idx) => ({
    lineNo: entry.row.line_no,
    itemId: entry.row.item_id,
    itemName: entry.row.item_name,
    unitPrice: toDbNumeric(entry.unitPriceCents),
    quantity: entry.row.quantity,
    discount: discountToInput(entry.discount),
    grossAmount: toDbNumeric(computed.lines[idx].grossCents),
    discountAmount: toDbNumeric(computed.lines[idx].discountCents),
    netAmount: toDbNumeric(computed.lines[idx].netCents),
  }));

  return {
    id: header.id,
    status: header.status,
    customerName: header.customer_name,
    customerPhone: header.customer_phone,
    customerEmail: header.customer_email,
    validUntil: dateTextOrNull(header.valid_until),
    discount: discountToInput(quoteDiscount),
    taxRate: header.tax_rate,
    notes: header.notes,
    createdBy: header.created_by,
    issuedAt: isoOrNull(header.issued_at),
    createdAt: isoOrNull(header.created_at) ?? "",
    updatedAt: isoOrNull(header.updated_at) ?? "",
    lineCount: lines.length,
    linesGross: toDbNumeric(computed.linesGrossCents),
    lineDiscounts: toDbNumeric(computed.lineDiscountsCents),
    subtotal: toDbNumeric(computed.subtotalCents),
    quoteDiscount: toDbNumeric(computed.quoteDiscountCents),
    taxableAmount: toDbNumeric(computed.taxableCents),
    taxAmount: toDbNumeric(computed.taxCents),
    total: toDbNumeric(computed.totalCents),
    lines,
  };
}

/** Creates and issues a quotation at the catalog's prices of this moment. All or nothing. (QT2) */
export async function issueQuotation(
  client: QueryClient,
  input: NewQuotation,
  actorId: string,
): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  const id = randomUUID();
  try {
    await inTransaction(client, "BEGIN", async () => {
      await client.query(
        "INSERT INTO quotations (id, customer_name, status, created_by, issued_at) VALUES ($1, $2, 'issued', $3, now())",
        [id, input.customerName, actorId],
      );
      for (const [index, line] of input.lines.entries()) {
        // PostgreSQL copies the price itself, so it never passes through the app.
        const added = await client.query(
          `INSERT INTO quotation_lines (id, quotation_id, line_no, item_id, item_name, unit_price, quantity)
           SELECT $1, $2, $3, id, name, price, $4 FROM catalog_items WHERE id = $5
           RETURNING id`,
          [randomUUID(), id, index + 1, line.quantity, line.itemId],
        );
        if (added.rows.length === 0) throw new QuotationRuleError(`Line ${index + 1}: there is no such catalog item`, 400);
      }
    });
  } catch (error) {
    if (error instanceof QuotationRuleError) return { ok: false, reason: error.message };
    throw error;
  }
  return { ok: true, id };
}

/** Creates a draft or immediately issued quotation (QT3). */
export async function createQuotation(
  client: QueryClient,
  input: QuotationDraftInput,
  actorId: string,
): Promise<QuotationMutationResult> {
  const id = randomUUID();
  const status: QuotationStatus = input.issueNow ? "issued" : "draft";
  const discCols = discountToColumns(input.quoteDiscount);
  try {
    await inTransaction(client, "BEGIN", async () => {
      await client.query(
        `INSERT INTO quotations
           (id, status, customer_name, customer_phone, customer_email, valid_until,
            discount_kind, discount_value, tax_rate, notes, created_by, issued_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, ${input.issueNow ? "now()" : "NULL"})`,
        [
          id,
          status,
          input.customerName,
          input.customerPhone ?? null,
          input.customerEmail ?? null,
          input.validUntil ?? null,
          discCols.kind,
          discCols.value,
          input.taxRate,
          input.notes ?? null,
          actorId,
        ],
      );
      await insertCatalogCopiedLines(client, id, input.lines, input.quoteDiscount, input.taxRate);
    });
  } catch (error) {
    if (error instanceof QuotationRuleError) return { ok: false, reason: error.message, status: error.status };
    throw error;
  }
  return { ok: true, id };
}

/** Updates a draft quotation in place (and optionally issues it). Non-drafts return 409. */
export async function updateDraftQuotation(
  client: QueryClient,
  quotationId: string,
  input: QuotationDraftInput,
): Promise<QuotationMutationResult> {
  const nextStatus: QuotationStatus = input.issueNow ? "issued" : "draft";
  const discCols = discountToColumns(input.quoteDiscount);
  try {
    await inTransaction(client, "BEGIN", async () => {
      const existing = await client.query(
        "SELECT status FROM quotations WHERE id = $1 FOR UPDATE",
        [quotationId],
      );
      if (existing.rows.length === 0) {
        throw new QuotationRuleError("Quotation not found", 404);
      }
      const currentStatus = (existing.rows[0] as { status: QuotationStatus }).status;
      if (currentStatus !== "draft") {
        throw new QuotationRuleError(`Quotation is ${currentStatus}; only draft quotations can be edited`, 409);
      }

      await client.query(
        `UPDATE quotations
         SET status = $2,
             customer_name = $3,
             customer_phone = $4,
             customer_email = $5,
             valid_until = $6,
             discount_kind = $7,
             discount_value = $8,
             tax_rate = $9,
             notes = $10,
             issued_at = ${input.issueNow ? "COALESCE(issued_at, now())" : "issued_at"},
             updated_at = now()
         WHERE id = $1`,
        [
          quotationId,
          nextStatus,
          input.customerName,
          input.customerPhone ?? null,
          input.customerEmail ?? null,
          input.validUntil ?? null,
          discCols.kind,
          discCols.value,
          input.taxRate,
          input.notes ?? null,
        ],
      );

      await client.query("DELETE FROM quotation_lines WHERE quotation_id = $1", [quotationId]);
      await insertCatalogCopiedLines(client, quotationId, input.lines, input.quoteDiscount, input.taxRate);
    });
  } catch (error) {
    if (error instanceof QuotationRuleError) return { ok: false, reason: error.message, status: error.status };
    throw error;
  }
  return { ok: true, id: quotationId };
}

/** Transitions quotation status (`draft -> issued`, `issued -> accepted | declined | expired`). */
export async function changeQuotationStatus(
  client: QueryClient,
  quotationId: string,
  nextStatus: QuotationStatus,
): Promise<QuotationMutationResult> {
  try {
    await inTransaction(client, "BEGIN", async () => {
      const existing = await client.query(
        "SELECT status FROM quotations WHERE id = $1 FOR UPDATE",
        [quotationId],
      );
      if (existing.rows.length === 0) {
        throw new QuotationRuleError("Quotation not found", 404);
      }
      const currentStatus = (existing.rows[0] as { status: QuotationStatus }).status;
      if (!canTransitionQuotationStatus(currentStatus, nextStatus)) {
        throw new QuotationRuleError(`Cannot change quotation from ${currentStatus} to ${nextStatus}`, 409);
      }
      await client.query(
        `UPDATE quotations
         SET status = $2,
             issued_at = ${nextStatus === "issued" ? "COALESCE(issued_at, now())" : "issued_at"},
             updated_at = now()
         WHERE id = $1`,
        [quotationId, nextStatus],
      );
    });
  } catch (error) {
    if (error instanceof QuotationRuleError) return { ok: false, reason: error.message, status: error.status };
    throw error;
  }
  return { ok: true, id: quotationId };
}

/** Lists up to 200 recent quotations with QT1-computed totals. */
export async function listQuotations(client: QueryClient): Promise<QuotationSummary[]> {
  const headersRes = await client.query(
    `SELECT id, status, customer_name, customer_phone, customer_email, valid_until,
            discount_kind, discount_value, tax_rate, notes, created_by, issued_at, created_at, updated_at
     FROM quotations
     ORDER BY updated_at DESC, created_at DESC
     LIMIT 200`,
  );
  const headers = headersRes.rows as HeaderRow[];
  if (headers.length === 0) return [];

  const ids = headers.map((h) => h.id);
  const linesRes = await client.query(
    `SELECT quotation_id, line_no, item_id, item_name, unit_price, quantity, discount_kind, discount_value
     FROM quotation_lines
     WHERE quotation_id = ANY($1::text[])
     ORDER BY line_no ASC`,
    [ids],
  );
  const byQuote = new Map<string, LineRow[]>();
  for (const row of linesRes.rows as LineRow[]) {
    const arr = byQuote.get(row.quotation_id) ?? [];
    arr.push(row);
    byQuote.set(row.quotation_id, arr);
  }

  return headers.map((h) => {
    const detail = buildQuotationDetail(h, byQuote.get(h.id) ?? []);
    const { lines: _lines, ...summary } = detail;
    void _lines;
    return summary;
  });
}

/** Loads a single quotation and all of its snapshot lines with QT1-computed totals. */
export async function getQuotationDetail(
  client: QueryClient,
  quotationId: string,
): Promise<QuotationDetail | null> {
  const headersRes = await client.query(
    `SELECT id, status, customer_name, customer_phone, customer_email, valid_until,
            discount_kind, discount_value, tax_rate, notes, created_by, issued_at, created_at, updated_at
     FROM quotations
     WHERE id = $1`,
    [quotationId],
  );
  if (headersRes.rows.length === 0) return null;
  const header = headersRes.rows[0] as HeaderRow;
  const linesRes = await client.query(
    `SELECT quotation_id, line_no, item_id, item_name, unit_price, quantity, discount_kind, discount_value
     FROM quotation_lines
     WHERE quotation_id = $1
     ORDER BY line_no ASC`,
    [quotationId],
  );
  return buildQuotationDetail(header, linesRes.rows as LineRow[]);
}

/** The lines as issued. Deliberately no join to the catalog. (QT2) */
export async function quotationLines(client: QueryClient, quotationId: string): Promise<QuotationLine[]> {
  const result = await client.query(
    `SELECT line_no, item_id, item_name, unit_price, quantity
     FROM quotation_lines
     WHERE quotation_id = $1
     ORDER BY line_no`,
    [quotationId],
  );
  return result.rows as QuotationLine[];
}
