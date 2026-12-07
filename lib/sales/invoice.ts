// Invoices and payments (S1, S5, QT8). Pure module. No tax: D12.
import { asRecord, colomboDate, readAmount, readDate, readQuantity, readText, type Parsed } from "../input.ts";
import type { Cents } from "../money.ts";
import type { Actor } from "../staff.ts";
import type { LineKind } from "./document-content.ts";
import { parseOptionalAmount, readOptionalEmail, readOptionalPhone, readOptionalText } from "./quotation.ts";

/** The prefix of D25 (proposed). Changing it affects only invoices issued afterwards. */
export const INVOICE_PREFIX = "KN";

// Largest amount NUMERIC(14,2) holds.
const MAX_TOTAL = BigInt("99999999999999");

export type InvoiceLine = { description: string; unitPriceCents: Cents; quantity: number; itemKind?: LineKind };
export type NewInvoice = {
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  businessType?: string;
  notes?: string;
  /** Taken off the lines' total. */
  discountCents?: Cents;
  /** The quotation this invoice was made from. */
  quotationId?: string;
  lines: InvoiceLine[];
};
export type NewPayment = { amountCents: Cents; method: string; paidOn: string; accountId?: string };

/** `KN-2026-0001`. The sequence starts again each year and may pass four digits. */
export function formatInvoiceNumber(year: number, sequence: number): string {
  if (!Number.isInteger(year) || !Number.isInteger(sequence) || sequence < 1) {
    throw new Error("An invoice number needs a year and a sequence from 1");
  }
  return `${INVOICE_PREFIX}-${year}-${String(sequence).padStart(4, "0")}`;
}

/** The year an invoice issued at `now` belongs to, by the calendar in Sri Lanka. */
export function invoiceYear(now: Date): number {
  return Number(colomboDate(now).slice(0, 4));
}

export function invoiceTotal(lines: readonly InvoiceLine[]): Cents {
  return lines.reduce((sum, line) => sum + line.unitPriceCents * BigInt(line.quantity), BigInt(0));
}

export function parseNewInvoice(body: unknown): Parsed<NewInvoice> {
  const input = asRecord(body);
  const customerName = readText(input.customerName, "The customer name", 200);
  if (!customerName.ok) return customerName;
  const customerPhone = readOptionalPhone(input.customerPhone);
  if (!customerPhone.ok) return customerPhone;
  const customerEmail = readOptionalEmail(input.customerEmail);
  if (!customerEmail.ok) return customerEmail;
  const businessType = readOptionalText(input.businessType, "Business type", 100);
  if (!businessType.ok) return businessType;
  const notes = readOptionalText(input.notes, "Notes", 2000);
  if (!notes.ok) return notes;
  const delivery = parseOptionalAmount(input.deliveryCharge, "Delivery charge");
  if (!delivery.ok) return delivery;
  const discount = parseOptionalAmount(input.discount, "Discount");
  if (!discount.ok) return discount;
  if (!Array.isArray(input.lines) || input.lines.length === 0 || input.lines.length > 100) {
    return { ok: false, reason: "An invoice needs 1 to 100 lines" };
  }

  const lines: InvoiceLine[] = [];
  for (const [index, raw] of input.lines.entries()) {
    const line = asRecord(raw);
    const description = readText(line.description, `The description on line ${index + 1}`, 500);
    if (!description.ok) return description;
    const unitPrice = readAmount(line.unitPrice, `The unit price on line ${index + 1}`);
    if (!unitPrice.ok) return unitPrice;
    const quantity = readQuantity(line.quantity, `The quantity on line ${index + 1}`);
    if (!quantity.ok) return quantity;
    lines.push({ description: description.value, unitPriceCents: unitPrice.value, quantity: quantity.value });
  }
  if (delivery.value > BigInt(0)) {
    lines.push({ description: "Delivery Charges", unitPriceCents: delivery.value, quantity: 1, itemKind: "delivery" });
  }
  const total = invoiceTotal(lines);
  if (total > MAX_TOTAL) return { ok: false, reason: "The invoice total is too large" };
  if (discount.value > total) return { ok: false, reason: "The discount is more than the invoice total" };
  return {
    ok: true,
    value: {
      customerName: customerName.value,
      customerPhone: customerPhone.value,
      customerEmail: customerEmail.value,
      businessType: businessType.value,
      notes: notes.value,
      discountCents: discount.value,
      lines,
    },
  };
}

/** The advance already received when a quotation becomes an invoice. An empty amount records none. */
export function parseConversion(body: unknown, now: Date): Parsed<NewPayment | null> {
  const input = asRecord(body);
  if (input.amount === undefined || input.amount === null || (typeof input.amount === "string" && input.amount.trim() === "")) {
    return { ok: true, value: null };
  }
  const payment = parsePayment(body, now);
  if (!payment.ok) return payment;
  if (!payment.value.accountId) return { ok: false, reason: "Select an account to deposit this payment into" };
  return payment;
}

/** `paidOn` is today in Sri Lanka when the request leaves it out. */
export function parsePayment(body: unknown, now: Date): Parsed<NewPayment> {
  const input = asRecord(body);
  const amount = readAmount(input.amount, "The amount");
  if (!amount.ok) return amount;
  const method = readText(input.method, "The payment method", 40);
  if (!method.ok) return method;
  const today = colomboDate(now);
  const paidOn = readDate(input.paidOn ?? today, "The payment date");
  if (!paidOn.ok) return paidOn;
  if (paidOn.value > today) return { ok: false, reason: "The payment date is in the future" };
  if (input.accountId !== undefined) {
    const accountId = readText(input.accountId, "The account", 100);
    if (!accountId.ok) return accountId;
    return {
      ok: true,
      value: { amountCents: amount.value, method: method.value, paidOn: paidOn.value, accountId: accountId.value },
    };
  }
  return { ok: true, value: { amountCents: amount.value, method: method.value, paidOn: paidOn.value } };
}

export function parseReason(body: unknown): Parsed<string> {
  return readText(asRecord(body).reason, "The reason", 500);
}

/** Voiding an invoice or reversing a payment follows FN1's owner/admin rule (Q12). */
export function mayVoidOrReverse(actor: Actor): boolean {
  return actor.role !== "staff";
}
