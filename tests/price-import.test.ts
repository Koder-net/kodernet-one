import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  importWorkbook,
  parseCsv,
  toSheetRows,
  type ImportResult,
} from "../lib/catalog/price-import.ts";

function csvFixture(name: string): string[][] {
  const text = readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
  const parsed = parseCsv(text);
  assert.ok(parsed.ok);
  return parsed.rows;
}

const SOFTWARE_HEADER = ["Package", "Price", "Included"];
const HARDWARE_HEADER = ["Item name", "Item photo", "Condition", "Price", "Notes"];

/** A workbook with the given data rows under the real headers. */
function workbook(software: string[][], hardware: string[][]): ImportResult {
  return importWorkbook({
    "Software Packages": [SOFTWARE_HEADER, ...software],
    Hardware: [HARDWARE_HEADER, ...hardware],
  });
}

test("the sheet snapshot imports with no issues", () => {
  const result = importWorkbook({
    "Software Packages": csvFixture("software-packages.csv"),
    Hardware: csvFixture("hardware.csv"),
  });

  assert.deepEqual(result.issues, []);
  assert.deepEqual(
    result.items.filter((item) => item.kind === "software").map((item) => [item.code, item.priceCents]),
    [
      ["kodernet-pos-mobile", BigInt(1500000)],
      ["kodernet-pos-basic", BigInt(4000000)],
      ["kodernet-pos-pro-offline", BigInt(8000000)],
      ["kodernet-pos-pro-online", BigInt(9250000)],
      ["kodernet-pos-pro-max", BigInt(12500000)],
    ],
  );
  assert.deepEqual(
    result.items.filter((item) => item.kind === "hardware").map((item) => item.priceCents),
    [5000000, 13500000, 1250000, 1550000, 1150000, 1250000, 5000000, 2000000, 2000000, 15500000, 16900000].map(
      (value) => BigInt(value),
    ),
  );
});

test("hardware rows keep condition, multi-line notes and a stable code", () => {
  const result = importWorkbook({
    "Software Packages": csvFixture("software-packages.csv"),
    Hardware: csvFixture("hardware.csv"),
  });
  const pc = result.items.find((item) => item.name === "i5 Full Set PC");

  assert.ok(pc);
  assert.equal(pc.code, "i5-full-set-pc-used");
  assert.equal(pc.condition, "used");
  assert.equal(
    pc.description,
    "i5 3rd gen processor\n6GB RAM\n128GB SSD\n19' wide monitor\nBrandnew Keyboard/ Mouse",
  );
  assert.equal(
    result.items.find((item) => item.name.startsWith("ABD90"))?.code,
    "abd90-30kg-electronic-barcode-label-printing-scale-new",
  );
  assert.equal(result.items.find((item) => item.kind === "software")?.condition, null);
});

test("Brand New maps to new, and cell text is trimmed before matching", () => {
  const result = importWorkbook({
    "Software Packages": [[" Package ", "PRICE", "Included "], [" Kodernet POS Basic ", " 40,000 ", "Counter "]],
    Hardware: [HARDWARE_HEADER, ["Cash Drawer ", "", " brand new ", " Rs. 12,500 "]],
  });

  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.items, [
    {
      code: "kodernet-pos-basic",
      kind: "software",
      name: "Kodernet POS Basic",
      priceCents: BigInt(4000000),
      condition: null,
      description: "Counter",
      features: [],
    },
    {
      code: "cash-drawer-new",
      kind: "hardware",
      name: "Cash Drawer",
      priceCents: BigInt(1250000),
      condition: "new",
      description: "",
      features: [],
    },
  ]);
});

test("feature tabs attach Features and What it includes to each software package", () => {
  const result = importWorkbook({
    "Software Packages": csvFixture("software-packages.csv"),
    Hardware: [HARDWARE_HEADER],
    Mobile: [
      ["Kodernet POS Mobile", "Rs. 15,000"],
      ["Feature", "What it includes"],
      ["POS", "Product grid, category filters, search and shopping cart"],
    ],
    Basic: [
      ["Kodernet POS Basic", "Rs. 40,000"],
      ["Feature", "What it includes"],
      ["Dashboard", "date filters, sales and low stock"],
      ["Billing / POS", "barcode and SKU, held bills, discounts, tax, cash/card/transfer/credit, receipts"],
    ],
    "Pro Offline": [
      ["Kodernet POS Pro Offline", "Rs. 80,000"],
      ["Feature", "What it includes"],
      ["Cashier sessions", "opening float, payment breakdown"],
    ],
    "Pro Online": [
      ["Kodernet POS Pro Online", "Rs. 92,500"],
      ["Feature", "What it includes"],
      ["", ""],
      ["Whatsapp integrated ", " Send bills through whatsapp "],
    ],
    "Pro Max": [
      ["Kodernet POS Pro Max", "Rs. 125,000"],
      ["Feature", "What it includes"],
      ["E-commerce website", "Complete e-commerce website"],
    ],
  });

  assert.deepEqual(result.issues, []);
  const byCode = new Map(result.items.map((item) => [item.code, item]));
  assert.deepEqual(byCode.get("kodernet-pos-mobile")?.features, [
    { feature: "POS", includes: "Product grid, category filters, search and shopping cart" },
  ]);
  assert.deepEqual(byCode.get("kodernet-pos-basic")?.features, [
    { feature: "Dashboard", includes: "date filters, sales and low stock" },
    {
      feature: "Billing / POS",
      includes: "barcode and SKU, held bills, discounts, tax, cash/card/transfer/credit, receipts",
    },
  ]);
  assert.deepEqual(byCode.get("kodernet-pos-pro-offline")?.features, [
    { feature: "Cashier sessions", includes: "opening float, payment breakdown" },
  ]);
  assert.deepEqual(byCode.get("kodernet-pos-pro-online")?.features, [
    { feature: "Whatsapp integrated", includes: "Send bills through whatsapp" },
  ]);
  assert.deepEqual(byCode.get("kodernet-pos-pro-max")?.features, [
    { feature: "E-commerce website", includes: "Complete e-commerce website" },
  ]);
});

test("bad feature tabs or blank feature names report issues", () => {
  const result = importWorkbook({
    "Software Packages": [SOFTWARE_HEADER, ["Kodernet POS Basic", "40,000", "Counter"]],
    Hardware: [HARDWARE_HEADER],
    Basic: [
      ["Kodernet POS Basic", "Rs. 40,000"],
      ["Feature", "What it includes"],
      ["", "missing feature name"],
      ["Dashboard", "sales and low stock"],
    ],
    "Pro Offline": [["Not a feature header"]],
  });

  assert.deepEqual(result.items[0].features, [
    { feature: "Dashboard", includes: "sales and low stock" },
  ]);
  assert.deepEqual(result.issues, [
    { tab: "Basic", rowNumber: 3, reason: "the feature name is empty" },
    { tab: "Pro Offline", rowNumber: 1, reason: "missing column: Feature" },
  ]);
});

test("bad rows are reported with their sheet row number and skipped", () => {
  const result = workbook(
    [
      ["Good", "1,000", ""],
      ["Indian grouping", "1,50,000", ""],
      ["No price", "", ""],
      ["Free", "0", ""],
      ["", "5,000", ""],
      [],
      ["!!!", "5,000", ""],
    ],
    [
      ["Odd", "", "Refurbished", "5,000"],
      ["No condition", "", "", "5,000"],
    ],
  );

  assert.deepEqual(
    result.items.map((item) => item.name),
    ["Good"],
  );
  assert.deepEqual(
    result.issues.map((issue) => [issue.tab, issue.rowNumber]),
    [
      ["Software Packages", 3],
      ["Software Packages", 4],
      ["Software Packages", 5],
      ["Software Packages", 6],
      ["Software Packages", 8],
      ["Hardware", 2],
      ["Hardware", 3],
    ],
  );
});

test("a condition that matches an object property name is still rejected", () => {
  const result = workbook([], [["Odd", "", "constructor", "5,000"]]);

  assert.deepEqual(result.items, []);
  assert.equal(result.issues.length, 1);
});

test("a repeated item keeps the first row and reports the second", () => {
  const result = workbook(
    [["Kodernet POS Basic", "40,000", ""], ["kodernet pos basic", "41,000", ""]],
    [
      ["Cash Drawer", "", "Brand New", "12,500"],
      ["Cash Drawer", "", "Used", "8,000"],
    ],
  );

  assert.deepEqual(
    result.items.map((item) => item.code),
    ["kodernet-pos-basic", "cash-drawer-new", "cash-drawer-used"],
  );
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].rowNumber, 3);
  assert.match(result.issues[0].reason, /row 2/);
});

test("a missing tab or column is reported, and the other tab still imports", () => {
  const noHardware = importWorkbook({ "Software Packages": [SOFTWARE_HEADER, ["A", "1", ""]] });
  assert.equal(noHardware.items.length, 1);
  assert.deepEqual(noHardware.issues, [{ tab: "Hardware", rowNumber: 0, reason: "the tab is missing or empty" }]);

  const noPrice = importWorkbook({
    "Software Packages": [["Package", "Cost"], ["A", "1"]],
    Hardware: [HARDWARE_HEADER, ["B", "", "Used", "1"]],
  });
  assert.equal(noPrice.items.length, 1);
  assert.deepEqual(noPrice.issues, [
    { tab: "Software Packages", rowNumber: 1, reason: "missing column: Price" },
  ]);

  // A missing description column does not stop the prices.
  const noDescription = importWorkbook({
    "Software Packages": [["Package", "Price"], ["A", "1"]],
    Hardware: [HARDWARE_HEADER],
  });
  assert.deepEqual(noDescription.issues, []);
  assert.equal(noDescription.items[0].description, "");
});

test("toSheetRows names cells by header and fills missing trailing cells", () => {
  const { rows, issues } = toSheetRows("Hardware", [HARDWARE_HEADER, [], ["B", "", "Used", "1"]]);

  assert.deepEqual(issues, []);
  assert.deepEqual(rows, [
    {
      tab: "Hardware",
      rowNumber: 3,
      cells: { "item name": "B", "item photo": "", condition: "Used", price: "1", notes: "" },
    },
  ]);
});

test("parseCsv handles quoted commas, quoted line breaks and doubled quotes", () => {
  const parsed = parseCsv('﻿a,b,c\r\n"15,000","line 1\r\nline 2","say ""hi"""\r\n,,\r\nlast,,');

  assert.deepEqual(parsed, {
    ok: true,
    rows: [
      ["a", "b", "c"],
      ["15,000", "line 1\nline 2", 'say "hi"'],
      ["", "", ""],
      ["last", "", ""],
    ],
  });
});

test("parseCsv keeps a quote that does not open a field", () => {
  assert.deepEqual(parseCsv("19\" monitor,x\n"), { ok: true, rows: [['19" monitor', "x"]] });
  assert.deepEqual(parseCsv(""), { ok: true, rows: [] });
});

test("parseCsv reports a quoted field that never closes", () => {
  assert.equal(parseCsv('a,"b\nc').ok, false);
});
