// Quotation PDF layout and safe filenames (QT4; QT1, D12). Pure module: no Next or DB imports.
import { jsPDF } from "jspdf";
import type { QuotationDetail } from "../db/quotations.ts";
import { formatRs, fromDbNumeric } from "../money.ts";

export type QuotePdfTotals = {
  linesGrossText: string;
  lineDiscountsText: string;
  subtotalText: string;
  quoteDiscountText: string;
  taxLabel: string | null;
  taxAmountText: string | null;
  totalText: string;
};

/** Strips disallowed characters so filenames contain only [A-Za-z0-9 ._-] and end in .pdf. */
export function sanitizeQuoteFilename(customerName: string, quotationId: string): string {
  const safeCustomer = customerName
    .replace(/[^A-Za-z0-9 ._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 48)
    .trim();
  const safeId = quotationId
    .replace(/[^A-Za-z0-9_-]+/g, "")
    .slice(0, 8) || "quote";
  const prefix = safeCustomer ? `Quotation - ${safeCustomer} - ${safeId}` : `Quotation - ${safeId}`;
  return `${prefix.replace(/[^A-Za-z0-9 ._-]/g, "")}.pdf`;
}

/** Builds formatted rupee strings straight from QT1-computed fields. */
export function buildQuotePdfTotals(quote: QuotationDetail): QuotePdfTotals {
  const taxCents = fromDbNumeric(quote.taxAmount);
  const showTax = taxCents > BigInt(0) || (quote.taxRate !== "0" && quote.taxRate !== "0.00");
  return {
    linesGrossText: formatRs(fromDbNumeric(quote.linesGross)),
    lineDiscountsText: `-${formatRs(fromDbNumeric(quote.lineDiscounts))}`,
    subtotalText: formatRs(fromDbNumeric(quote.subtotal)),
    quoteDiscountText: `-${formatRs(fromDbNumeric(quote.quoteDiscount))}`,
    taxLabel: showTax ? `Tax (${quote.taxRate}%)` : null,
    taxAmountText: showTax ? formatRs(taxCents) : null,
    totalText: formatRs(fromDbNumeric(quote.total)),
  };
}

function formatDateText(value: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-GB", {
    timeZone: "Asia/Colombo",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/** Renders an A4 PDF document for a snapshotted quotation and returns raw PDF bytes. */
export function renderQuotationPdfBytes(quote: QuotationDetail): Uint8Array {
  // Compress disabled so PDF text stream stays compact and deterministically inspectable without custom decoders.
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: false });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 15;
  const contentWidth = pageWidth - margin * 2;
  let y = 18;

  // Header
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("KODERNET", margin, y);

  doc.setFontSize(16);
  doc.text("QUOTATION", pageWidth - margin, y, { align: "right" });
  y += 6;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(`Ref: ${quote.id.slice(0, 8).toUpperCase()}`, pageWidth - margin, y, { align: "right" });
  doc.text(`Status: ${quote.status.toUpperCase()}`, margin, y);
  y += 5;
  doc.text(`Issued: ${formatDateText(quote.issuedAt ?? quote.createdAt)}`, pageWidth - margin, y, {
    align: "right",
  });
  if (quote.validUntil) {
    y += 5;
    doc.text(`Valid until: ${formatDateText(quote.validUntil)}`, pageWidth - margin, y, {
      align: "right",
    });
  }
  y += 8;

  // Customer block
  doc.setDrawColor(210, 210, 210);
  doc.line(margin, y, pageWidth - margin, y);
  y += 6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("Prepared for:", margin, y);
  y += 5;
  doc.setFont("helvetica", "normal");
  doc.text(quote.customerName, margin, y);
  if (quote.customerPhone) {
    y += 5;
    doc.text(`WhatsApp / Phone: ${quote.customerPhone}`, margin, y);
  }
  if (quote.customerEmail) {
    y += 5;
    doc.text(`Email: ${quote.customerEmail}`, margin, y);
  }
  y += 8;

  // Line items table header
  const colItemX = margin;
  const colPriceX = margin + 104;
  const colQtyX = margin + 122;
  const colDiscX = margin + 148;
  const colTotalX = pageWidth - margin;

  function drawTableHeader() {
    doc.setFillColor(242, 244, 247);
    doc.rect(margin, y - 4, contentWidth, 7, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text("#  Description", colItemX + 1, y);
    doc.text("Unit Price", colPriceX, y, { align: "right" });
    doc.text("Qty", colQtyX, y, { align: "right" });
    doc.text("Discount", colDiscX, y, { align: "right" });
    doc.text("Net", colTotalX - 1, y, { align: "right" });
    y += 6;
    doc.setFont("helvetica", "normal");
  }

  drawTableHeader();

  for (const line of quote.lines) {
    const label = `${line.lineNo}. ${line.itemName}`;
    const wrapped = doc.splitTextToSize(label, 78) as string[];
    const rowHeight = Math.max(6, wrapped.length * 4.5 + 2);
    if (y + rowHeight > 265) {
      doc.addPage();
      y = 18;
      drawTableHeader();
    }

    doc.setFontSize(9);
    doc.text(wrapped, colItemX + 1, y);
    doc.text(formatRs(fromDbNumeric(line.unitPrice)), colPriceX, y, { align: "right" });
    doc.text(String(line.quantity), colQtyX, y, { align: "right" });
    const discLabel =
      line.discount.kind === "none"
        ? "-"
        : formatRs(fromDbNumeric(line.discountAmount));
    doc.text(discLabel, colDiscX, y, { align: "right" });
    doc.text(formatRs(fromDbNumeric(line.netAmount)), colTotalX - 1, y, { align: "right" });
    y += rowHeight;
  }

  // Totals block
  if (y + 42 > 275) {
    doc.addPage();
    y = 18;
  }
  y += 4;
  doc.line(margin, y, pageWidth - margin, y);
  y += 7;

  const totals = buildQuotePdfTotals(quote);
  const labelX = pageWidth - margin - 48;
  const valX = pageWidth - margin - 1;

  const summaryRows: [string, string][] = [
    ["Lines Gross:", totals.linesGrossText],
    ["Line Discounts:", totals.lineDiscountsText],
    ["Subtotal:", totals.subtotalText],
    ["Quote Discount:", totals.quoteDiscountText],
  ];
  if (totals.taxLabel && totals.taxAmountText) {
    summaryRows.push([`${totals.taxLabel}:`, totals.taxAmountText]);
  }

  doc.setFontSize(9.5);
  for (const [label, value] of summaryRows) {
    doc.setFont("helvetica", "normal");
    doc.text(label, labelX, y, { align: "right" });
    doc.text(value, valX, y, { align: "right" });
    y += 5.5;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("Total:", labelX, y + 1, { align: "right" });
  doc.text(totals.totalText, valX, y + 1, { align: "right" });
  y += 10;

  if (quote.notes) {
    if (y + 20 > 275) {
      doc.addPage();
      y = 18;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.text("Notes:", margin, y);
    y += 5;
    doc.setFont("helvetica", "normal");
    const wrappedNotes = doc.splitTextToSize(quote.notes, contentWidth) as string[];
    doc.text(wrappedNotes, margin, y);
  }

  return new Uint8Array(doc.output("arraybuffer"));
}
