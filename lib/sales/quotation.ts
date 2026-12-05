// Quotation parsing (QT2) and exact calculation (QT1; D12). Pure module: no framework or DB imports.
import { asRecord, readQuantity, readText, type Parsed } from "../input.ts";
import { parseRupees, percentOf, type Cents } from "../money.ts";

export type QuoteDiscount =
  | { kind: "percent"; percent: string }
  | { kind: "fixed"; cents: Cents };

export type NewQuotation = { customerName: string; lines: { itemId: string; quantity: number }[] };

export type QuoteLineInput = {
  unitPriceCents: Cents;
  quantity: number;
  discount?: QuoteDiscount;
};

export type QuoteLineTotals = {
  grossCents: Cents;
  discountCents: Cents;
  netCents: Cents;
};

export type QuoteCalculation = {
  lines: QuoteLineTotals[];
  linesGrossCents: Cents;
  lineDiscountsCents: Cents;
  subtotalCents: Cents;
  quoteDiscountCents: Cents;
  taxableCents: Cents;
  taxRate: string;
  taxCents: Cents;
  totalCents: Cents;
};

const PERCENT_TEXT = /^(\d+)(?:\.(\d{1,2}))?$/;
const ZERO = BigInt(0);

/** Reads a percentage from "0" to "100" as text with up to 2 decimal places. */
export function parsePercentText(value: unknown, label: string): Parsed<string> {
  if (typeof value !== "string") return { ok: false, reason: `${label} must be text, such as "10" or "2.5"` };
  const text = value.trim();
  const match = PERCENT_TEXT.exec(text);
  if (!match) return { ok: false, reason: `${label} must be a percent from 0 to 100` };
  const basisPoints = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(basisPoints) || basisPoints > 10_000) {
    return { ok: false, reason: `${label} cannot exceed 100%` };
  }
  return { ok: true, value: text };
}

/** Reads an optional discount (`percent` or `fixed` rupee text). */
export function parseQuoteDiscount(raw: unknown, label: string): Parsed<QuoteDiscount | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  const obj = asRecord(raw);
  if (obj.kind === "none") return { ok: true, value: undefined };
  if (obj.kind === "percent") {
    const pct = parsePercentText(obj.percent, `${label} percentage`);
    if (!pct.ok) return pct;
    return { ok: true, value: { kind: "percent", percent: pct.value } };
  }
  if (obj.kind === "fixed") {
    if (typeof obj.amount !== "string") {
      return { ok: false, reason: `${label} amount must be text, such as "500.00"` };
    }
    const parsed = parseRupees(obj.amount);
    if (!parsed.ok) return { ok: false, reason: `${label}: ${parsed.reason}` };
    return { ok: true, value: { kind: "fixed", cents: parsed.cents } };
  }
  return { ok: false, reason: `${label} kind must be "percent", "fixed", or "none"` };
}

function discountAmount(gross: Cents, discount: QuoteDiscount | undefined, label: string): Parsed<Cents> {
  if (!discount) return { ok: true, value: ZERO };
  if (discount.kind === "percent") {
    const pct = parsePercentText(discount.percent, `${label} percentage`);
    if (!pct.ok) return pct;
    return { ok: true, value: percentOf(gross, pct.value) };
  }
  if (discount.cents < ZERO) return { ok: false, reason: `${label} cannot be negative` };
  if (discount.cents > gross) return { ok: false, reason: `${label} cannot exceed the gross amount` };
  return { ok: true, value: discount.cents };
}

/**
 * Computes exact line totals, discounts, and tax for a quotation (QT1).
 * `taxRate` is always supplied explicitly as a parameter (e.g. "0" under D12 or "18").
 */
export function calculateQuote(
  lines: readonly QuoteLineInput[],
  options: { quoteDiscount?: QuoteDiscount; taxRate: string },
): Parsed<QuoteCalculation> {
  if (lines.length === 0) return { ok: false, reason: "A quotation needs at least 1 line" };

  const checkedTax = parsePercentText(options.taxRate, "Tax rate");
  if (!checkedTax.ok) return checkedTax;

  const calculatedLines: QuoteLineTotals[] = [];
  let linesGrossCents = ZERO;
  let lineDiscountsCents = ZERO;

  for (const [index, line] of lines.entries()) {
    if (line.unitPriceCents < ZERO) {
      return { ok: false, reason: `Line ${index + 1}: unit price cannot be negative` };
    }
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 100_000) {
      return { ok: false, reason: `Line ${index + 1}: quantity must be a whole number from 1 to 100,000` };
    }
    const grossCents = line.unitPriceCents * BigInt(line.quantity);
    const disc = discountAmount(grossCents, line.discount, `Line ${index + 1} discount`);
    if (!disc.ok) return disc;
    const netCents = grossCents - disc.value;

    calculatedLines.push({ grossCents, discountCents: disc.value, netCents });
    linesGrossCents += grossCents;
    lineDiscountsCents += disc.value;
  }

  const subtotalCents = linesGrossCents - lineDiscountsCents;
  const quoteDisc = discountAmount(subtotalCents, options.quoteDiscount, "Quotation discount");
  if (!quoteDisc.ok) return quoteDisc;

  const taxableCents = subtotalCents - quoteDisc.value;
  const taxCents = percentOf(taxableCents, checkedTax.value);
  const totalCents = taxableCents + taxCents;

  return {
    ok: true,
    value: {
      lines: calculatedLines,
      linesGrossCents,
      lineDiscountsCents,
      subtotalCents,
      quoteDiscountCents: quoteDisc.value,
      taxableCents,
      taxRate: checkedTax.value,
      taxCents,
      totalCents,
    },
  };
}

/** Lines name catalog items only: the price is copied from the catalog, never sent in. */
export function parseNewQuotation(body: unknown): Parsed<NewQuotation> {
  const input = asRecord(body);
  const customerName = readText(input.customerName, "The customer name", 200);
  if (!customerName.ok) return customerName;
  if (!Array.isArray(input.lines) || input.lines.length === 0 || input.lines.length > 100) {
    return { ok: false, reason: "A quotation needs 1 to 100 lines" };
  }

  const lines: NewQuotation["lines"] = [];
  for (const [index, raw] of input.lines.entries()) {
    const line = asRecord(raw);
    const itemId = readText(line.itemId, `The item on line ${index + 1}`, 100);
    if (!itemId.ok) return itemId;
    const quantity = readQuantity(line.quantity, `The quantity on line ${index + 1}`);
    if (!quantity.ok) return quantity;
    lines.push({ itemId: itemId.value, quantity: quantity.value });
  }
  return { ok: true, value: { customerName: customerName.value, lines } };
}
