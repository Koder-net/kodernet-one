// QT4, QT7: the PDF matches QT1 totals, and filenames hold only safe characters.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildQuotationDetail } from "../lib/db/quotations.ts";
import { calculateQuote } from "../lib/sales/quotation.ts";
import { renderDocumentPdfBytes, sanitizeDocumentFilename } from "../lib/sales/document-pdf.ts";
import { buildQuotationContent, formatLkr } from "../lib/sales/document-content.ts";

test("sanitizeDocumentFilename restricts characters to letters, digits, spaces, dot, underscore, hyphen", () => {
  const filename = sanitizeDocumentFilename("Quotation", 'Café & Sons / Colombo: *Retail* "2026" 😀', "abc-1234-def");
  assert.match(filename, /^[A-Za-z0-9 ._-]+\.pdf$/);
  assert.equal(filename.endsWith(".pdf"), true);

  const emptySafe = sanitizeDocumentFilename("Invoice", "///???", "");
  assert.match(emptySafe, /^[A-Za-z0-9 ._-]+\.pdf$/);
});

test("PDF amounts match QT1 calculateQuote output and include tax only when non-zero", () => {
  const header = {
    id: "12345678-aaaa-bbbb-cccc-1234567890ab",
    status: "issued" as const,
    customer_name: "Colombo SuperMart",
    customer_phone: "+94771234567",
    customer_email: "sales@supermart.lk",
    valid_until: "2026-12-31",
    discount_kind: "percent",
    discount_value: "5",
    tax_rate: "0",
    notes: "Valid for 14 days",
    created_by: "owner-1",
    issued_at: "2026-12-05T10:00:00Z",
    created_at: "2026-12-05T10:00:00Z",
    updated_at: "2026-12-05T10:00:00Z",
  };
  const lines = [
    {
      quotation_id: header.id,
      line_no: 1,
      item_id: "i1",
      item_name: "Kodernet POS Pro Online",
      unit_price: "92500.00",
      quantity: 1,
      discount_kind: "none",
      discount_value: null,
    },
    {
      quotation_id: header.id,
      line_no: 2,
      item_id: "i2",
      item_name: "Xprinter 80T Thermal Receipt Printer",
      unit_price: "12500.00",
      quantity: 2,
      discount_kind: "fixed",
      discount_value: "1000.00",
    },
  ];

  const detail = buildQuotationDetail(header, lines);
  const qt1 = calculateQuote(
    [
      { unitPriceCents: BigInt(9_250_000), quantity: 1 },
      { unitPriceCents: BigInt(1_250_000), quantity: 2, discount: { kind: "fixed", cents: BigInt(100_000) } },
    ],
    { quoteDiscount: { kind: "percent", percent: "5" }, taxRate: "0" },
  );
  assert.equal(qt1.ok, true);
  if (!qt1.ok) return;

  const content = buildQuotationContent(detail);
  const amount = (label: string): string | undefined => content.payment.find((row) => row.label === label)?.amount;
  assert.equal(amount("Discount"), formatLkr(-(qt1.value.lineDiscountsCents + qt1.value.quoteDiscountCents)));
  assert.equal(amount("Balance payment"), formatLkr(qt1.value.totalCents));
  assert.equal(content.payment.some((row) => row.label.startsWith("Tax")), false);

  const text = Buffer.from(renderDocumentPdfBytes(content)).toString("latin1");
  assert.equal(text.startsWith("%PDF-"), true);
  assert.equal(text.includes(formatLkr(qt1.value.totalCents)), true);
  assert.equal(text.includes("Colombo SuperMart"), true);
  assert.equal(text.includes("Kodernet POS Pro Online"), true);

  // Explicit 18% tax scenario matches QT1
  const taxedDetail = buildQuotationDetail({ ...header, tax_rate: "18" }, lines);
  const taxedQt1 = calculateQuote(
    [
      { unitPriceCents: BigInt(9_250_000), quantity: 1 },
      { unitPriceCents: BigInt(1_250_000), quantity: 2, discount: { kind: "fixed", cents: BigInt(100_000) } },
    ],
    { quoteDiscount: { kind: "percent", percent: "5" }, taxRate: "18" },
  );
  assert.equal(taxedQt1.ok, true);
  if (!taxedQt1.ok) return;
  const taxedPdfBytes = Buffer.from(renderDocumentPdfBytes(buildQuotationContent(taxedDetail))).toString("latin1");
  assert.equal(taxedPdfBytes.includes("Tax \\(18%\\)"), true);
  assert.equal(taxedPdfBytes.includes(formatLkr(taxedQt1.value.taxCents)), true);
  assert.equal(taxedPdfBytes.includes(formatLkr(taxedQt1.value.totalCents)), true);
});

test("a filename keeps the customer's name as typed", () => {
  assert.equal(sanitizeDocumentFilename("Invoice", "Sunil's Stores", "KN-2026-0001"), "Invoice - Sunil s Stores - KN-2026-0001.pdf");
});
