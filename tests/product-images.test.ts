import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import {
  PRODUCT_IMAGE_FILES,
  matchProductImage,
} from "../lib/catalog/product-images.ts";

describe("product image manifest", () => {
  it("matches every file present in public/products", () => {
    const diskFiles = readdirSync(path.join(process.cwd(), "public", "products")).sort();
    assert.deepEqual([...PRODUCT_IMAGE_FILES].sort(), diskFiles);
  });
});

describe("matchProductImage", () => {
  const hardwareCases: [string, string][] = [
    [
      "ABD86 – 15kg Electronic Barcode Label Printing Scale",
      "/products/abd86_15kg_barcode_label_printing_scale.webp",
    ],
    [
      "ABD90 – 30kg Electronic Barcode Label Printing Scale",
      "/products/abd90_30kg_barcode_label_printing_scale.webp",
    ],
    ["Cash Drawer", "/products/cash_drawer.webp"],
    ["Desktop Barcode Scanner", "/products/desktop_barcode_scanner.webp"],
    ["Handheld Barcode Scanner", "/products/handheld_barcode_scanner.webp"],
    ["i5 Full Set PC", "/products/i5_full_set_pc.webp"],
    ["i5 POS Touch Machine", "/products/i5_pos_touch_machine.webp"],
    [
      "Mobile 2-in-1 Receipt and Sticker Printer",
      "/products/mobile_2in1_receipt_sticker_printer.webp",
    ],
    [
      "Xprinter 80T Thermal Receipt Printer",
      "/products/xprinter_80t_thermal_receipt_printer.webp",
    ],
    [
      "Xprinter XP-365B 2-in-1 Barcode & Label Printer",
      "/products/xprinter_xp_365b_2in1_barcode_label_printer.webp",
    ],
    [
      "x printer 4Inch DIRECT thermal barcode usb printer (XP-T451B)",
      "/products/xprinter_xp_t451b_4inch_barcode_printer.webp",
    ],
  ];

  it("matches all 11 hardware catalog items accurately", () => {
    for (const [name, expected] of hardwareCases) {
      assert.equal(matchProductImage(name), expected, `Expected ${name} -> ${expected}`);
    }
  });

  it("matches hardware items even with condition suffixes like (new) or (used)", () => {
    assert.equal(
      matchProductImage("i5 Full Set PC (used)"),
      "/products/i5_full_set_pc.webp",
    );
    assert.equal(
      matchProductImage("ABD90 – 30kg Electronic Barcode Label Printing Scale (new)"),
      "/products/abd90_30kg_barcode_label_printing_scale.webp",
    );
  });

  it("matches abbreviated names without confusing similar models", () => {
    assert.equal(
      matchProductImage("ABD86 15kg Scale"),
      "/products/abd86_15kg_barcode_label_printing_scale.webp",
    );
    assert.equal(
      matchProductImage("ABD90 30kg Scale"),
      "/products/abd90_30kg_barcode_label_printing_scale.webp",
    );
    assert.equal(
      matchProductImage("Xprinter XP-T451B Barcode Printer"),
      "/products/xprinter_xp_t451b_4inch_barcode_printer.webp",
    );
  });

  it("never falsely matches software packages or unrelated text", () => {
    const softwareNames = [
      "Kodernet POS Mobile",
      "Kodernet POS Basic",
      "Kodernet POS Pro Offline",
      "Kodernet POS Pro Online",
      "Kodernet POS Pro Max",
    ];
    for (const name of softwareNames) {
      assert.equal(matchProductImage(name), null, `Unexpected match without kind for ${name}`);
      assert.equal(
        matchProductImage(name, { kind: "software" }),
        null,
        `Unexpected match with software kind for ${name}`,
      );
    }
    assert.equal(matchProductImage(""), null);
    assert.equal(matchProductImage("Delivery charge"), null);
  });
});
