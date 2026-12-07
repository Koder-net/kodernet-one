// Quotation parsing (QT2, QT3) and exact calculation (QT1; D12, D13). Pure module: no framework or DB imports.
import { asRecord, readDate, readQuantity, readText, type Parsed } from "../input.ts";
import { fromDbNumeric, parseRupees, percentOf, toDbNumeric, type Cents } from "../money.ts";

export type QuoteDiscount =
  | { kind: "percent"; percent: string }
  | { kind: "fixed"; cents: Cents };

export type QuotationStatus = "draft" | "issued" | "accepted" | "declined" | "expired";

export const QUOTATION_STATUSES: readonly QuotationStatus[] = [
  "draft",
  "issued",
  "accepted",
  "declined",
  "expired",
];

const STATUS_TRANSITIONS: Record<QuotationStatus, readonly QuotationStatus[]> = {
  draft: ["issued"],
  issued: ["accepted", "declined", "expired"],
  accepted: [],
  declined: [],
  expired: [],
};

export function isQuotationStatus(value: unknown): value is QuotationStatus {
  return typeof value === "string" && (QUOTATION_STATUSES as readonly string[]).includes(value);
}

export function canTransitionQuotationStatus(from: QuotationStatus, to: QuotationStatus): boolean {
  return STATUS_TRANSITIONS[from].includes(to);
}

export type NewQuotation = { customerName: string; lines: { itemId: string; quantity: number }[] };

export type QuotationDraftLine = {
  itemId: string;
  quantity: number;
  discount?: QuoteDiscount;
};

export type QuotationDraftInput = {
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  validUntil?: string;
  quoteDiscount?: QuoteDiscount;
  taxRate: string;
  notes?: string;
  businessType?: string;
  deliveryCents?: Cents;
  advanceCents?: Cents;
  lines: QuotationDraftLine[];
  issueNow: boolean;
};

export type QuoteDiscountInput = { kind: "none" } | { kind: "percent"; percent: string } | { kind: "fixed"; amount: string };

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
  deliveryCents: Cents;
  totalCents: Cents;
  advanceCents: Cents;
  balanceCents: Cents;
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
 * Delivery is added after discount and tax. The advance only lowers the balance (QT6).
 */
export function calculateQuote(
  lines: readonly QuoteLineInput[],
  options: { quoteDiscount?: QuoteDiscount; taxRate: string; deliveryCents?: Cents; advanceCents?: Cents },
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
  const deliveryCents = options.deliveryCents ?? ZERO;
  if (deliveryCents < ZERO) return { ok: false, reason: "Delivery charge cannot be negative" };
  const totalCents = taxableCents + taxCents + deliveryCents;
  const advanceCents = options.advanceCents ?? ZERO;
  if (advanceCents < ZERO) return { ok: false, reason: "Advance payment cannot be negative" };
  if (advanceCents > totalCents) return { ok: false, reason: "Advance payment cannot exceed the total" };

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
      deliveryCents,
      totalCents,
      advanceCents,
      balanceCents: totalCents - advanceCents,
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

/** Converts a QuoteDiscount into database columns (`discount_kind`, `discount_value`). */
export function discountToColumns(discount: QuoteDiscount | undefined): {
  kind: "none" | "percent" | "fixed";
  value: string | null;
} {
  if (!discount) return { kind: "none", value: null };
  if (discount.kind === "percent") return { kind: "percent", value: discount.percent };
  return { kind: "fixed", value: toDbNumeric(discount.cents) };
}

/** Rebuilds a QuoteDiscount from database columns. */
export function discountFromColumns(kind: string, value: string | null): Parsed<QuoteDiscount | undefined> {
  if (kind === "none" || !kind) return { ok: true, value: undefined };
  if (kind === "percent") {
    const pct = parsePercentText(value, "Stored discount percentage");
    if (!pct.ok) return pct;
    return { ok: true, value: { kind: "percent", percent: pct.value } };
  }
  if (kind === "fixed") {
    if (typeof value !== "string") return { ok: false, reason: "Stored fixed discount amount is missing" };
    return { ok: true, value: { kind: "fixed", cents: fromDbNumeric(value) } };
  }
  return { ok: false, reason: `Unsupported stored discount kind "${kind}"` };
}

/** Formats a QuoteDiscount back into form/API input shape for UI display. */
export function discountToInput(discount: QuoteDiscount | undefined): QuoteDiscountInput {
  if (!discount) return { kind: "none" };
  if (discount.kind === "percent") return { kind: "percent", percent: discount.percent };
  return { kind: "fixed", amount: toDbNumeric(discount.cents) };
}

export function readOptionalPhone(raw: unknown): Parsed<string | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "string") return { ok: false, reason: "Customer phone must be text" };
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: undefined };
  if (!/^[+0-9 ()-]{6,30}$/.test(trimmed)) {
    return { ok: false, reason: "Customer phone must be 6 to 30 characters of digits, spaces, +, -, or parentheses" };
  }
  return { ok: true, value: trimmed };
}

export function readOptionalEmail(raw: unknown): Parsed<string | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "string") return { ok: false, reason: "Customer email must be text" };
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: undefined };
  if (trimmed.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return { ok: false, reason: "Customer email must be a valid email address" };
  }
  return { ok: true, value: trimmed };
}

export function readOptionalText(raw: unknown, label: string, max: number): Parsed<string | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "string") return { ok: false, reason: `${label} must be text` };
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: undefined };
  if (trimmed.length > max) return { ok: false, reason: `${label} must be at most ${max} characters` };
  return { ok: true, value: trimmed };
}

/** An amount that may be left empty, which means zero. */
export function parseOptionalAmount(raw: unknown, label: string): Parsed<Cents> {
  if (raw === undefined || raw === null) return { ok: true, value: ZERO };
  if (typeof raw !== "string") return { ok: false, reason: `${label} must be text, such as "5,000.00"` };
  if (raw.trim() === "") return { ok: true, value: ZERO };
  const money = parseRupees(raw);
  if (!money.ok) return { ok: false, reason: `${label}: ${money.reason}` };
  return { ok: true, value: money.cents };
}

/** Parses create/edit payload for QT3 quotations. Defaults taxRate to "0" (D12). */
export function parseQuotationDraft(body: unknown): Parsed<QuotationDraftInput> {
  const input = asRecord(body);
  const customerName = readText(input.customerName, "The customer name", 200);
  if (!customerName.ok) return customerName;

  const customerPhone = readOptionalPhone(input.customerPhone);
  if (!customerPhone.ok) return customerPhone;

  const customerEmail = readOptionalEmail(input.customerEmail);
  if (!customerEmail.ok) return customerEmail;

  let validUntil: string | undefined;
  if (input.validUntil !== undefined && input.validUntil !== null && input.validUntil !== "") {
    const parsedDate = readDate(input.validUntil, "Valid until");
    if (!parsedDate.ok) return parsedDate;
    validUntil = parsedDate.value;
  }

  const quoteDiscount = parseQuoteDiscount(input.discount ?? input.quoteDiscount, "Quotation discount");
  if (!quoteDiscount.ok) return quoteDiscount;

  const rawTax = input.taxRate === undefined || input.taxRate === null || input.taxRate === "" ? "0" : input.taxRate;
  const taxRate = parsePercentText(rawTax, "Tax rate");
  if (!taxRate.ok) return taxRate;

  const notes = readOptionalText(input.notes, "Notes", 2000);
  if (!notes.ok) return notes;

  const businessType = readOptionalText(input.businessType, "Business type", 100);
  if (!businessType.ok) return businessType;
  const delivery = parseOptionalAmount(input.deliveryCharge, "Delivery charge");
  if (!delivery.ok) return delivery;
  const advance = parseOptionalAmount(input.advanceAmount, "Advance payment");
  if (!advance.ok) return advance;

  if (!Array.isArray(input.lines) || input.lines.length === 0 || input.lines.length > 100) {
    return { ok: false, reason: "A quotation needs 1 to 100 lines" };
  }

  const lines: QuotationDraftLine[] = [];
  for (const [index, raw] of input.lines.entries()) {
    const line = asRecord(raw);
    const itemId = readText(line.itemId, `The item on line ${index + 1}`, 100);
    if (!itemId.ok) return itemId;
    const quantity = readQuantity(line.quantity, `The quantity on line ${index + 1}`);
    if (!quantity.ok) return quantity;
    const discount = parseQuoteDiscount(line.discount, `Line ${index + 1} discount`);
    if (!discount.ok) return discount;
    lines.push({ itemId: itemId.value, quantity: quantity.value, discount: discount.value });
  }

  const issueNow = input.issueNow === true;

  return {
    ok: true,
    value: {
      customerName: customerName.value,
      customerPhone: customerPhone.value,
      customerEmail: customerEmail.value,
      validUntil,
      quoteDiscount: quoteDiscount.value,
      taxRate: taxRate.value,
      notes: notes.value,
      businessType: businessType.value,
      deliveryCents: delivery.value,
      advanceCents: advance.value,
      lines,
      issueNow,
    },
  };
}
