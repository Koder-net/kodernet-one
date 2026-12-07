// What a quotation or an invoice says, in the Kodernet letterhead layout (QT7, S5).
// The Google Doc, the Word file and the PDF are all drawn from this, so they cannot
// differ in wording or amounts. Pure module.
import type { QuotationDetail } from "../db/quotations.ts";
import { formatRs, fromDbNumeric, type Cents } from "../money.ts";

export type DocumentRow = { no: number; title: string; bullets: string[]; amount: string };

export type TermsBlock =
  | { type: "heading"; text: string }
  | { type: "text"; text: string }
  | { type: "bullet"; level: 0 | 1; text: string }
  | { type: "pageBreak" };

export type DocumentContent = {
  title: string;
  details: string[];
  customer: string[];
  rows: DocumentRow[];
  /** All rows added up, before any discount. */
  rowsTotal: string;
  payment: { label: string; amount: string }[];
  notes: string | null;
  terms: TermsBlock[];
  signature: string[];
};

export type LineKind = "software" | "hardware" | "delivery" | null;

/** What an invoice document needs. Amounts are NUMERIC text. */
export type InvoiceDocumentData = {
  number: string;
  issuedAt: string;
  voided: boolean;
  customerName: string;
  customerPhone: string | null;
  businessType: string | null;
  notes: string | null;
  discount: string;
  /** Payments recorded and not reversed. */
  paid: string;
  lines: { description: string; unitPrice: string; quantity: number; kind: LineKind }[];
};

const ZERO = BigInt(0);

/** "LKR.40,000.00", as the printed template writes amounts. */
export function formatLkr(cents: Cents): string {
  return formatRs(cents).replace("Rs. ", "LKR.");
}

/** "RS. 12,500" inside a hardware bullet: cents only when there are any. */
function bulletPrice(cents: Cents): string {
  return formatRs(cents).replace("Rs.", "RS.").replace(/\.00$/, "");
}

/** The number the customer sees: the quotation number, or the start of the id for old rows. */
export function quotationReference(quote: Pick<QuotationDetail, "id" | "number">): string {
  return quote.number === null ? quote.id.slice(0, 8).toUpperCase() : String(quote.number);
}

/** DD-MM-YYYY in Sri Lanka. A plain date (YYYY-MM-DD) is only turned round. */
function documentDate(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.split("-").reverse().join("-");
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Colombo", day: "2-digit", month: "2-digit", year: "numeric" })
    .format(parsed)
    .replaceAll("/", "-");
}

function withQuantity(text: string, quantity: number): string {
  return quantity > 1 ? `${text} x ${quantity}` : text;
}

type Item = { name: string; unitPrice: Cents; quantity: number; kind: LineKind };

/** One row per line, except that hardware is one row with a bullet per item. Delivery comes last. */
function buildRows(items: readonly Item[]): DocumentRow[] {
  const amountOf = (item: Item): Cents => item.unitPrice * BigInt(item.quantity);
  const total = (list: readonly Item[]): Cents => list.reduce((sum, item) => sum + amountOf(item), ZERO);
  const single = (item: Item): Omit<DocumentRow, "no"> => ({
    title: withQuantity(item.name, item.quantity),
    bullets: [],
    amount: formatLkr(amountOf(item)),
  });

  const hardware = items.filter((item) => item.kind === "hardware");
  const rows = items.filter((item) => item.kind !== "hardware" && item.kind !== "delivery").map(single);
  if (hardware.length > 0) {
    rows.push({
      title: "POS hardware components",
      bullets: hardware.map((item) =>
        withQuantity(`${item.name.toUpperCase()} - ${bulletPrice(item.unitPrice)}`, item.quantity),
      ),
      amount: formatLkr(total(hardware)),
    });
  }
  rows.push(...items.filter((item) => item.kind === "delivery").map(single));

  return rows.map((row, index) => ({ no: index + 1, ...row }));
}

const heading = (text: string): TermsBlock => ({ type: "heading", text });
const text = (value: string): TermsBlock => ({ type: "text", text: value });
const point = (value: string): TermsBlock => ({ type: "bullet", level: 0, text: value });
const detail = (value: string): TermsBlock => ({ type: "bullet", level: 1, text: value });

/** The owner's standard terms, as on the template. Only the closing sentence names the document. */
export function documentTerms(noun: "quotation" | "invoice"): TermsBlock[] {
  return [
    heading("Terms, Conditions & Warranty Policy"),
    text("Hardware Warranty"),
    point("Manufacturer defects are covered under the valid hardware warranty period."),
    point("Warranty does NOT cover damages caused by:"),
    detail("Water or liquid damage"),
    detail("Physical damage / drops / crashes"),
    detail("Power surge, high voltage, lightning"),
    detail("Incorrect electrical connections"),
    detail("Unauthorized repairs or modifications"),
    point("Customers must provide proof of purchase (invoice/receipt) to make a warranty claim."),
    text("Warranty claims are subject to supplier/manufacturer inspection and approval."),
    heading("Software & POS System"),
    point("POS software is delivered fully functional at the time of installation."),
    point("Software license is non-transferable and valid only for the installed system."),
    point("Any additional features, custom changes, or new modules requested after installation will be charged separately."),
    { type: "pageBreak" },
    heading("After-Sales Service & Support"),
    point("Online / Remote Support: LKR 3,000.00 per request"),
    point("On-site / Offline Support:"),
    detail("Service charge: LKR 5,000.00"),
    detail("Transport cost: Charged separately"),
    point("Support charges apply after the free support period (if any)."),
    heading("Payment Terms"),
    point("An advance payment is required to confirm the order."),
    point("Full balance payment must be settled after installation."),
    point("Advance payments are NON-REFUNDABLE under any circumstances."),
    point("Ownership of software and hardware remains with KODERNET until full payment is completed."),
    heading("Delivery & Installation"),
    point("Transport charges are not included unless clearly mentioned."),
    point("Customer must ensure:"),
    detail("Proper power supply"),
    detail("Stable internet connection (if required)"),
    detail("Safe environment for hardware setup"),
    heading("Additional Features & Custom Work"),
    point("Any new feature, report, integration, or modification requested after installation will be:"),
    detail("Evaluated"),
    detail("Priced separately"),
    detail("Implemented only after customer approval and payment"),
    text(`By accepting this ${noun}, the customer agrees to all Terms, Conditions, Warranty, and Payment Policies stated above.`),
  ];
}

const SIGNATURE = ["_ _ _ _ _ _ _ _ _ _ _ _ _ _", "Director", "Best regards", "KODERNET"];

function customerBlock(name: string, phone: string | null, businessType: string | null): string[] {
  const lines = [`Customer Name: ${name}`];
  if (phone) lines.push(`Contact Number: ${phone}`);
  if (businessType) lines.push(`Business Type: ${businessType}`);
  return lines;
}

export function buildQuotationContent(quote: QuotationDetail): DocumentContent {
  const delivery = fromDbNumeric(quote.deliveryCharge);
  const advance = fromDbNumeric(quote.advanceAmount);
  const discount = fromDbNumeric(quote.lineDiscounts) + fromDbNumeric(quote.quoteDiscount);
  const tax = fromDbNumeric(quote.taxAmount);
  const rowsTotal = formatLkr(fromDbNumeric(quote.linesGross) + delivery);

  const payment = [{ label: "Total Amount", amount: rowsTotal }];
  if (advance > ZERO) payment.push({ label: "Advance Payment", amount: formatLkr(advance) });
  if (discount > ZERO) payment.push({ label: "Discount", amount: formatLkr(-discount) });
  if (tax > ZERO) payment.push({ label: `Tax (${quote.taxRate}%)`, amount: formatLkr(tax) });
  payment.push({ label: "Balance payment", amount: formatLkr(fromDbNumeric(quote.balanceDue)) });

  const details = [
    `Quotation NO: ${quotationReference(quote)}`,
    `Quotation Date: ${documentDate(quote.issuedAt ?? quote.createdAt)}`,
  ];
  if (quote.validUntil) details.push(`Valid Until: ${documentDate(quote.validUntil)}`);

  const items: Item[] = quote.lines.map((line) => ({
    name: line.itemName,
    unitPrice: fromDbNumeric(line.unitPrice),
    quantity: line.quantity,
    kind: line.itemKind,
  }));
  if (delivery > ZERO) items.push({ name: "Delivery Charges", unitPrice: delivery, quantity: 1, kind: "delivery" });

  return {
    title: "QUOTATION",
    details,
    customer: customerBlock(quote.customerName, quote.customerPhone, quote.businessType),
    rows: buildRows(items),
    rowsTotal,
    payment,
    notes: quote.notes,
    terms: documentTerms("quotation"),
    signature: SIGNATURE,
  };
}

export function buildInvoiceContent(invoice: InvoiceDocumentData): DocumentContent {
  const items: Item[] = invoice.lines.map((line) => ({
    // The template does not mark an item as new. "(used)" stays: the customer should see it.
    name: line.description.replace(/\s*\(new\)$/i, ""),
    unitPrice: fromDbNumeric(line.unitPrice),
    quantity: line.quantity,
    kind: line.kind,
  }));
  const gross = items.reduce((sum, item) => sum + item.unitPrice * BigInt(item.quantity), ZERO);
  const discount = fromDbNumeric(invoice.discount);
  const paid = fromDbNumeric(invoice.paid);
  const balance = gross - discount - paid;

  const payment = [{ label: "Total Amount", amount: formatLkr(gross) }];
  // Until it is settled, what has been received is the advance of the template.
  if (paid > ZERO) payment.push({ label: balance > ZERO ? "Advance Payment" : "Amount Paid", amount: formatLkr(paid) });
  if (discount > ZERO) payment.push({ label: "Discount", amount: formatLkr(-discount) });
  payment.push({ label: "Balance payment", amount: formatLkr(balance) });

  return {
    title: invoice.voided ? "INVOICE (VOID)" : "INVOICE",
    details: [`Invoice NO: ${invoice.number}`, `Invoice Date: ${documentDate(invoice.issuedAt)}`],
    customer: customerBlock(invoice.customerName, invoice.customerPhone, invoice.businessType),
    rows: buildRows(items),
    rowsTotal: formatLkr(gross),
    payment,
    notes: invoice.notes,
    terms: documentTerms("invoice"),
    signature: SIGNATURE,
  };
}
