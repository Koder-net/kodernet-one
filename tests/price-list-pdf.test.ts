import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  formatPriceListTimestamp,
  priceListFilename,
  renderPriceListPdfBytes,
} from "../lib/catalog/price-list-pdf.ts";
import { matchProductImage } from "../lib/catalog/product-images.ts";
import type { UnifiedCatalogRow } from "../lib/db/catalog-packages.ts";

describe("price list PDF", () => {
  it("formats Asia/Colombo generated timestamp and safe filename", () => {
    const now = new Date("2026-12-07T14:25:00.000Z"); // 19:55 in Asia/Colombo
    const stamp = formatPriceListTimestamp(now);
    assert.match(stamp, /07 Dec 2026/i);
    assert.match(stamp, /Asia\/Colombo/);
    assert.equal(priceListFilename(now), "Kodernet POS Price List - 2026-12-07.pdf");
  });

  it("renders a valid multi-section A4 PDF with letterhead, packages, software, hardware, images, and timestamp", () => {
    const items: UnifiedCatalogRow[] = [
      {
        id: "pkg-1",
        code: "pkg-starter",
        kind: "package",
        name: "Starter Retail Bundle",
        item_condition: null,
        description: "Complete counter setup",
        price: "90000.00",
        updated_at: "2026-12-07T00:00:00.000Z",
        packageItems: [
          {
            itemId: "sw-1",
            name: "Kodernet POS Pro Offline",
            kind: "software",
            itemCondition: null,
            quantity: 1,
            unitPrice: "80000.00",
          },
          {
            itemId: "hw-1",
            name: "Cash Drawer",
            kind: "hardware",
            itemCondition: "new",
            quantity: 1,
            unitPrice: "12500.00",
          },
        ],
      },
      {
        id: "sw-1",
        code: "kodernet-pos-pro-offline",
        kind: "software",
        name: "Kodernet POS Pro Offline",
        item_condition: null,
        description: "Full local shop management",
        features: [
          { feature: "Cashier sessions", includes: "opening float, payment breakdown, refunds" },
          { feature: "Repairs", includes: "device/accessories, estimate, job board" },
        ],
        price: "80000.00",
        updated_at: "2026-12-07T00:00:00.000Z",
      },
      {
        id: "sw-2",
        code: "kodernet-pos-pro-max",
        kind: "software",
        name: "Kodernet POS Pro Max",
        item_condition: null,
        description: "Pro Online + E-commerce website",
        features: Array.from({ length: 42 }, (_, idx) => ({
          feature: `Max Feature ${idx + 1}`,
          includes: `Included capability detail number ${idx + 1} for online and store sync`,
        })),
        price: "125000.00",
        updated_at: "2026-12-07T00:00:00.000Z",
      },
      {
        id: "hw-1",
        code: "cash-drawer-new",
        kind: "hardware",
        name: "Cash Drawer",
        item_condition: "new",
        description: "5-bill 8-coin heavy duty cash drawer",
        price: "12500.00",
        updated_at: "2026-12-07T00:00:00.000Z",
      },
    ];

    const imgPath = matchProductImage("Cash Drawer", { kind: "hardware" });
    assert.ok(imgPath);
    const diskBytes = readFileSync(path.join(process.cwd(), "public", imgPath.replace(/^\/+/, "")));
    const imagesByPath = new Map<string, Uint8Array>([[imgPath, new Uint8Array(diskBytes)]]);

    const now = new Date("2026-12-07T14:25:00.000Z");
    const pdf = renderPriceListPdfBytes({
      items,
      imagesByPath,
      generatedAt: now,
      compress: false,
    });

    const header = Buffer.from(pdf.slice(0, 8)).toString("ascii");
    assert.ok(header.startsWith("%PDF-"));
    const body = Buffer.from(pdf).toString("latin1");
    assert.ok(body.includes("PRICE LIST"));
    assert.ok(body.includes("Starter Retail Bundle"));
    assert.ok(body.includes("Kodernet POS Pro Offline"));
    assert.ok(body.includes("Cashier sessions"));
    assert.ok(body.includes("opening float, payment breakdown, refunds"));
    assert.ok(body.includes("Max Feature 42"));
    assert.ok(body.includes("Features \\(continued\\)"));
    assert.ok(body.includes("Cash Drawer \\(Brand New\\)"));
    assert.ok(body.includes("Rs. 90,000.00"));
    assert.ok(body.includes("07 Dec 2026"));
  });
});
