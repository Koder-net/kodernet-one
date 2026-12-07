// Quotation and invoice PDFs in the Kodernet letterhead layout, and safe filenames (QT4, QT7, S5).
// Draws the same content as the Google Doc. Pure module: no Next or DB imports.
import { jsPDF } from "jspdf";
import type { DocumentContent } from "./document-content.ts";
import { LETTERHEAD_HEIGHT_PX, LETTERHEAD_PNG_BASE64, LETTERHEAD_WIDTH_PX } from "./letterhead.ts";

// Millimetres on A4.
const PAGE_WIDTH = 210;
const LEFT = 18;
const RIGHT = PAGE_WIDTH - 18;
const TOP = 48;
const BOTTOM = 282;
const LINE = 6;

/** Strips disallowed characters so filenames contain only [A-Za-z0-9 ._-] and end in .pdf. */
export function sanitizeDocumentFilename(
  kind: "Quotation" | "Invoice",
  customerName: string,
  reference: string,
): string {
  const safeCustomer = customerName
    .replace(/[^A-Za-z0-9 ._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 48)
    .trim();
  const safeReference = reference.replace(/[^A-Za-z0-9_-]+/g, "").slice(0, 20) || "draft";
  return `${[kind, safeCustomer, safeReference].filter(Boolean).join(" - ")}.pdf`;
}

/** Renders an A4 PDF document and returns raw PDF bytes. */
export function renderDocumentPdfBytes(content: DocumentContent): Uint8Array {
  // Compress disabled so PDF text stream stays compact and deterministically inspectable without custom decoders.
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: false });
  let y = TOP;

  function letterhead(): void {
    const height = (PAGE_WIDTH * LETTERHEAD_HEIGHT_PX) / LETTERHEAD_WIDTH_PX;
    // The alias stores the picture once, however many pages show it.
    doc.addImage(`data:image/png;base64,${LETTERHEAD_PNG_BASE64}`, "PNG", 0, 0, PAGE_WIDTH, height, "letterhead", "FAST");
  }
  function newPage(): void {
    doc.addPage();
    letterhead();
    y = TOP;
  }
  /** Starts a new page when `height` will not fit on this one. */
  function room(height: number): void {
    if (y + height > BOTTOM) newPage();
  }
  function style(size: number, bold = false): void {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
  }
  /** Writes wrapped text from the cursor and moves the cursor below it. */
  function write(value: string, x: number, width: number, step = LINE): void {
    for (const part of doc.splitTextToSize(value, width) as string[]) {
      room(step);
      doc.text(part, x, y);
      y += step;
    }
  }
  /** A bullet drawn as a shape: the built-in font has no hollow circle. */
  function bullet(value: string, level: 0 | 1, x: number, size = 11): void {
    const indent = x + level * 7;
    style(size);
    room(LINE);
    doc.circle(indent + 2, y - 1.3, 0.65, level === 0 ? "F" : "S");
    write(value, indent + 6, RIGHT - indent - 6);
  }

  letterhead();

  style(14);
  doc.text(content.title, PAGE_WIDTH / 2, y + 2, { align: "center" });
  y += 18;
  style(12);
  for (const value of content.details) write(value, LEFT, RIGHT - LEFT);
  y += 10;
  for (const value of content.customer) write(value, LEFT, RIGHT - LEFT);
  y += 8;
  style(12, true);
  write("SERVICE / PRODUCT DETAILS", LEFT, RIGHT - LEFT, 12);

  style(12);
  doc.text("No", LEFT, y);
  doc.text("Description", PAGE_WIDTH / 2, y, { align: "center" });
  doc.text("Total Price", RIGHT, y, { align: "right" });
  y += 10;
  for (const row of content.rows) {
    style(12);
    room(LINE * 2);
    doc.text(String(row.no), LEFT + 2, y);
    doc.text(row.amount, RIGHT, y, { align: "right" });
    write(row.title, LEFT + 20, 110);
    for (const value of row.bullets) bullet(value, 0, LEFT + 20);
    y += 5;
  }

  // The total sits towards the foot of the page, as on the printed template.
  room(24);
  y = Math.max(y + 6, 250);
  doc.setLineWidth(0.6);
  doc.line(RIGHT - 48, y, RIGHT, y);
  style(12);
  doc.text(content.rowsTotal, RIGHT - 24, y + 7.5, { align: "center" });
  doc.line(RIGHT - 48, y + 12, RIGHT, y + 12);
  doc.setLineWidth(0.2);

  newPage();
  style(12, true);
  write("PAYMENT DETAILS", LEFT, RIGHT - LEFT, 14);
  style(12);
  for (const row of content.payment) {
    room(8);
    doc.text(row.label, LEFT, y);
    doc.text(row.amount, RIGHT, y, { align: "right" });
    y += 8;
  }
  if (content.notes) {
    y += 4;
    style(11);
    write(`Notes: ${content.notes}`, LEFT, RIGHT - LEFT);
  }
  y += 8;

  for (const block of content.terms) {
    if (block.type === "pageBreak") newPage();
    else if (block.type === "heading") {
      if (y > TOP) y += 4;
      style(12, true);
      room(LINE * 3);
      write(block.text, LEFT, RIGHT - LEFT, 8);
    } else if (block.type === "text") {
      // The closing sentence stands apart, as on the template.
      if (block === content.terms.at(-1)) y += 7;
      style(11);
      write(block.text, LEFT, RIGHT - LEFT);
    } else bullet(block.text, block.level, LEFT + 3);
  }

  room(LINE * 6);
  y += 14;
  style(11);
  for (const value of content.signature) {
    doc.text(value, RIGHT - 24, y, { align: "center" });
    y += 5.5;
  }

  return new Uint8Array(doc.output("arraybuffer"));
}
