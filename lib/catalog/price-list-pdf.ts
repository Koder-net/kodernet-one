// Renders the Kodernet POS Price List as an A4 PDF with the official letterhead,
// product photographs, custom packages, and Asia/Colombo generated timestamp (F32).
// Pure module: zero Next.js, filesystem, or database imports.
import { jsPDF } from "jspdf";
import { colomboDate } from "../input.ts";
import { formatRs, fromDbNumeric } from "../money.ts";
import { LETTERHEAD_HEIGHT_PX, LETTERHEAD_PNG_BASE64, LETTERHEAD_WIDTH_PX } from "../sales/letterhead.ts";
import type { UnifiedCatalogRow } from "../db/catalog-packages.ts";
import { matchProductImage } from "./product-images.ts";

const PAGE_WIDTH = 210;
const PAGE_HEIGHT = 297;
const LEFT = 16;
const RIGHT = PAGE_WIDTH - 16;
const CONTENT_WIDTH = RIGHT - LEFT;
const HEADER_HEIGHT = (PAGE_WIDTH * LETTERHEAD_HEIGHT_PX) / LETTERHEAD_WIDTH_PX;
const TOP = Math.ceil(HEADER_HEIGHT) + 8;
const BOTTOM = PAGE_HEIGHT - 18;

const COLOMBO_STAMP = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Colombo",
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

export function formatPriceListTimestamp(now: Date): string {
  return `${COLOMBO_STAMP.format(now)} (Asia/Colombo)`;
}

export function priceListFilename(now: Date): string {
  const date = colomboDate(now).replace(/[^0-9-]+/g, "");
  return `Kodernet POS Price List - ${date}.pdf`;
}

export interface PriceListPdfOptions {
  items: readonly UnifiedCatalogRow[];
  imagesByPath: ReadonlyMap<string, Uint8Array>;
  generatedAt: Date;
  compress?: boolean;
}

function detectImageFormat(bytes: Uint8Array, imgPath: string): "WEBP" | "PNG" | "JPEG" {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "JPEG";
  }
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "PNG";
  }
  const lower = imgPath.toLowerCase();
  if (lower.endsWith(".png")) return "PNG";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "JPEG";
  return "WEBP";
}

/** Generates raw bytes for an A4 Price List PDF with letterhead, product images, and timestamp. */
export function renderPriceListPdfBytes(options: PriceListPdfOptions): Uint8Array {
  const { items, imagesByPath, generatedAt, compress = true } = options;
  const doc = new jsPDF({ unit: "mm", format: "a4", compress });
  const headerDataUri = `data:image/png;base64,${LETTERHEAD_PNG_BASE64}`;
  let y = TOP;

  const drawHeader = (): void => {
    doc.addImage(headerDataUri, "PNG", 0, 0, PAGE_WIDTH, HEADER_HEIGHT, "letterhead", "FAST");
  };

  const nextPage = (): void => {
    doc.addPage();
    drawHeader();
    y = TOP;
  };

  const ensureRoom = (needed: number): void => {
    if (y + needed > BOTTOM) nextPage();
  };

  const drawSectionBar = (title: string, count: number): void => {
    ensureRoom(18);
    doc.setFillColor(230, 239, 220); // --accent-soft
    doc.roundedRect(LEFT, y, CONTENT_WIDTH, 8.5, 2, 2, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(28, 38, 32);
    doc.text(title, LEFT + 3.5, y + 5.7);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(93, 102, 95);
    doc.text(`${count} ${count === 1 ? "item" : "items"}`, RIGHT - 3.5, y + 5.7, { align: "right" });
    y += 12;
  };

  drawHeader();

  // Document title & Colombo timestamp
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(28, 38, 32);
  doc.text("PRICE LIST", LEFT, y);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(93, 102, 95);
  doc.text(`Generated: ${formatPriceListTimestamp(generatedAt)}`, RIGHT, y - 0.5, { align: "right" });
  y += 5.5;
  doc.text("All prices are in Sri Lankan Rupees (LKR).", LEFT, y);
  y += 4;
  doc.setDrawColor(63, 90, 69);
  doc.setLineWidth(0.5);
  doc.line(LEFT, y, RIGHT, y);
  doc.setLineWidth(0.2);
  y += 7;

  const packages = items.filter((item) => item.kind === "package");
  const software = items.filter((item) => item.kind === "software");
  const hardware = items.filter((item) => item.kind === "hardware");

  // 1. Packages
  if (packages.length > 0) {
    drawSectionBar("Packages & Bundles", packages.length);
    for (const pkg of packages) {
      const priceText = formatRs(fromDbNumeric(pkg.price));
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      const titleLines = doc.splitTextToSize(pkg.name, CONTENT_WIDTH - 46) as string[];
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      const descLines = pkg.description
        ? (doc.splitTextToSize(pkg.description, CONTENT_WIDTH - 46) as string[])
        : [];
      const includedLines = (pkg.packageItems ?? []).map(
        (sub) => `• ${sub.quantity} x ${sub.name}${sub.itemCondition ? ` (${sub.itemCondition})` : ""}`,
      );

      // Collect up to 3 matched hardware thumbnails for the bundle
      const pkgImages: { path: string; bytes: Uint8Array }[] = [];
      for (const sub of pkg.packageItems ?? []) {
        if (pkgImages.length >= 3) break;
        const p = matchProductImage(sub.name, { kind: sub.kind });
        const bytes = p ? imagesByPath.get(p) : undefined;
        if (p && bytes && !pkgImages.some((existing) => existing.path === p)) {
          pkgImages.push({ path: p, bytes });
        }
      }

      const textHeight =
        titleLines.length * 5 +
        descLines.length * 4 +
        includedLines.length * 4 +
        (pkgImages.length > 0 ? 15 : 0) +
        6;
      ensureRoom(textHeight);

      doc.setFillColor(250, 251, 250);
      doc.setDrawColor(224, 229, 225);
      doc.roundedRect(LEFT, y, CONTENT_WIDTH, textHeight - 2, 2.5, 2.5, "FD");

      let cy = y + 5.5;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.setTextColor(20, 27, 22);
      doc.text(titleLines, LEFT + 4, cy);
      doc.text(priceText, RIGHT - 4, cy, { align: "right" });
      cy += titleLines.length * 5;

      if (descLines.length > 0) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(9);
        doc.setTextColor(93, 102, 95);
        doc.text(descLines, LEFT + 4, cy);
        cy += descLines.length * 4 + 1;
      }

      if (includedLines.length > 0) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.8);
        doc.setTextColor(28, 38, 32);
        for (const line of includedLines) {
          doc.text(line, LEFT + 5, cy);
          cy += 4;
        }
      }

      if (pkgImages.length > 0) {
        cy += 1;
        let ix = LEFT + 4;
        for (const img of pkgImages) {
          doc.setFillColor(244, 246, 244);
          doc.roundedRect(ix, cy, 12, 12, 1.5, 1.5, "F");
          doc.addImage(img.bytes, detectImageFormat(img.bytes, img.path), ix + 0.8, cy + 0.8, 10.4, 10.4, img.path, "FAST");
          ix += 14;
        }
      }

      y += textHeight + 2;
    }
    y += 3;
  }

  // 2. Software Packages
  if (software.length > 0) {
    drawSectionBar("Software Packages", software.length);
    const featColX = LEFT + 3;
    const featColW = 46;
    const incColX = LEFT + 52;
    const incColW = RIGHT - incColX - 3;
    const lineStep = 3.8;

    const drawTextLines = (lines: readonly string[], x: number, baselineY: number): void => {
      for (let i = 0; i < lines.length; i++) {
        doc.text(lines[i], x, baselineY + i * lineStep);
      }
    };

    const drawFeatureHeaderBar = (): void => {
      doc.setFillColor(238, 243, 234);
      doc.setDrawColor(216, 226, 215);
      doc.rect(LEFT, y, CONTENT_WIDTH, 6.5, "FD");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.2);
      doc.setTextColor(39, 56, 44);
      doc.text("Feature", featColX, y + 4.4);
      doc.text("What it includes", incColX, y + 4.4);
      y += 6.5;
    };

    const drawContinuationHeader = (pkgName: string, priceText: string): void => {
      doc.setFillColor(244, 247, 242);
      doc.setDrawColor(216, 226, 215);
      doc.rect(LEFT, y, CONTENT_WIDTH, 6.2, "FD");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(39, 56, 44);
      doc.text(`${pkgName} — Features (continued)`, LEFT + 3, y + 4.3);
      doc.setFont("helvetica", "normal");
      doc.text(priceText, RIGHT - 3, y + 4.3, { align: "right" });
      y += 6.2;
      drawFeatureHeaderBar();
    };

    for (const item of software) {
      const priceText = formatRs(fromDbNumeric(item.price));
      const features = item.features ?? [];
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      const nameLines = doc.splitTextToSize(item.name, CONTENT_WIDTH - 48) as string[];
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.8);
      const cleanDesc = item.description.replace(/\s*\n+\s*/g, " · ").trim();
      const descLines = cleanDesc ? (doc.splitTextToSize(cleanDesc, CONTENT_WIDTH - 48) as string[]) : [];

      if (features.length === 0) {
        const rowHeight = Math.max(12, nameLines.length * 4.8 + descLines.length * 4 + 5);
        ensureRoom(rowHeight);

        doc.setFont("helvetica", "bold");
        doc.setFontSize(10.5);
        doc.setTextColor(20, 27, 22);
        drawTextLines(nameLines, LEFT + 2, y + 4.5);
        doc.text(priceText, RIGHT - 2, y + 4.5, { align: "right" });

        if (descLines.length > 0) {
          doc.setFont("helvetica", "normal");
          doc.setFontSize(9);
          doc.setTextColor(93, 102, 95);
          drawTextLines(descLines, LEFT + 2, y + 4.5 + nameLines.length * 4.8);
        }

        doc.setDrawColor(224, 229, 225);
        doc.line(LEFT, y + rowHeight - 1, RIGHT, y + rowHeight - 1);
        y += rowHeight + 1;
        continue;
      }

      const featureRows = features.map((entry) => {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8.3);
        const featLines = doc.splitTextToSize(entry.feature, featColW) as string[];
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.3);
        const incText = entry.includes.replace(/\s*\n+\s*/g, " ").trim() || "-";
        const incLines = doc.splitTextToSize(incText, incColW) as string[];
        const rowH = Math.max(featLines.length, incLines.length) * lineStep + 3;
        return { featLines, incLines, rowH };
      });

      const headerBoxH = Math.max(
        11.5,
        nameLines.length * 4.8 + (descLines.length > 0 ? descLines.length * 3.8 + 1.5 : 0) + 5.5,
      );
      // Keep package header attached to its table header and first feature row.
      ensureRoom(headerBoxH + 6.5 + featureRows[0].rowH + 1);

      doc.setFillColor(244, 247, 242);
      doc.setDrawColor(216, 226, 215);
      doc.rect(LEFT, y, CONTENT_WIDTH, headerBoxH, "FD");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.setTextColor(20, 27, 22);
      drawTextLines(nameLines, LEFT + 3, y + 5.2);
      doc.text(priceText, RIGHT - 3, y + 5.2, { align: "right" });

      if (descLines.length > 0) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.8);
        doc.setTextColor(93, 102, 95);
        drawTextLines(descLines, LEFT + 3, y + 5.2 + nameLines.length * 4.8);
      }

      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(93, 102, 95);
      doc.text(
        `${features.length} ${features.length === 1 ? "feature" : "features"}`,
        RIGHT - 3,
        y + headerBoxH - 2.4,
        { align: "right" },
      );

      y += headerBoxH;
      drawFeatureHeaderBar();

      featureRows.forEach((row, idx) => {
        if (y + row.rowH > BOTTOM) {
          nextPage();
          drawContinuationHeader(item.name, priceText);
        }

        if (idx % 2 === 1) {
          doc.setFillColor(250, 251, 250);
        } else {
          doc.setFillColor(255, 255, 255);
        }
        doc.setDrawColor(224, 229, 225);
        doc.rect(LEFT, y, CONTENT_WIDTH, row.rowH, "FD");

        doc.setFont("helvetica", "bold");
        doc.setFontSize(8.3);
        doc.setTextColor(28, 38, 32);
        drawTextLines(row.featLines, featColX, y + 4);

        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.3);
        doc.setTextColor(75, 85, 78);
        drawTextLines(row.incLines, incColX, y + 4);

        y += row.rowH;
      });

      y += 5;
    }
    y += 3;
  }

  // 3. Hardware (with product photos)
  if (hardware.length > 0) {
    drawSectionBar("Hardware", hardware.length);
    const thumbSize = 16;
    const textX = LEFT + thumbSize + 5;
    const textWidth = CONTENT_WIDTH - thumbSize - 5 - 38;

    for (const item of hardware) {
      const priceText = formatRs(fromDbNumeric(item.price));
      const condLabel = item.item_condition === "used" ? "Used" : "Brand New";
      const heading = `${item.name} (${condLabel})`;

      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      const nameLines = doc.splitTextToSize(heading, textWidth) as string[];
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.8);
      const cleanDesc = item.description.replace(/\s*\n+\s*/g, " · ").trim();
      const descLines = cleanDesc ? (doc.splitTextToSize(cleanDesc, textWidth) as string[]) : [];
      const textBlockHeight = nameLines.length * 4.6 + descLines.length * 3.8;
      const rowHeight = Math.max(thumbSize + 4, textBlockHeight + 6);

      ensureRoom(rowHeight);

      const imgPath = matchProductImage(item.name, { kind: "hardware" });
      const imgBytes = imgPath ? imagesByPath.get(imgPath) : undefined;

      doc.setFillColor(244, 246, 244);
      doc.roundedRect(LEFT, y + 1, thumbSize, thumbSize, 2, 2, "F");
      if (imgPath && imgBytes) {
        doc.addImage(
          imgBytes,
          detectImageFormat(imgBytes, imgPath),
          LEFT + 1,
          y + 2,
          thumbSize - 2,
          thumbSize - 2,
          imgPath,
          "FAST",
        );
      }

      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(20, 27, 22);
      doc.text(nameLines, textX, y + 5);
      doc.text(priceText, RIGHT - 2, y + 5, { align: "right" });

      if (descLines.length > 0) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.8);
        doc.setTextColor(93, 102, 95);
        doc.text(descLines, textX, y + 5 + nameLines.length * 4.6);
      }

      doc.setDrawColor(224, 229, 225);
      doc.line(LEFT, y + rowHeight - 0.5, RIGHT, y + rowHeight - 0.5);
      y += rowHeight + 1.5;
    }
  }

  // Page footer on every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(110, 119, 112);
    doc.text("Kodernet · Prices subject to change without prior notice.", LEFT, PAGE_HEIGHT - 8);
    doc.text(`Page ${p} of ${totalPages}`, RIGHT, PAGE_HEIGHT - 8, { align: "right" });
  }

  return new Uint8Array(doc.output("arraybuffer"));
}
