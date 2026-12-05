// QT1 + QT2: pure quote calculation with explicit taxRate, plus catalog snapshot at issue.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calculateQuote,
  parseNewQuotation,
  parsePercentText,
  parseQuoteDiscount,
} from "../lib/sales/quotation.ts";
import { issueQuotation, quotationLines } from "../lib/db/quotations.ts";
import type { QueryClient } from "../lib/db/transaction.ts";

const BODY = { customerName: " Sample Shop ", lines: [{ itemId: "i1", quantity: 2 }] };

test("a quotation is read, and a price sent in is ignored", () => {
  const parsed = parseNewQuotation({ ...BODY, lines: [{ itemId: "i1", quantity: 2, unitPrice: "1" }] });

  assert.deepEqual(parsed, { ok: true, value: { customerName: "Sample Shop", lines: [{ itemId: "i1", quantity: 2 }] } });
});

test("bad input is refused", () => {
  const bad = [
    { customerName: "" },
    { lines: [] },
    { lines: "i1" },
    { lines: [{ itemId: "i1", quantity: 0 }] },
    { lines: [{ itemId: "i1", quantity: 1.5 }] },
    { lines: [{ itemId: "i1", quantity: "2" }] },
    { lines: [{ quantity: 1 }] },
  ];
  for (const change of bad) {
    assert.equal(parseNewQuotation({ ...BODY, ...change }).ok, false, JSON.stringify(change));
  }
});

function fakeClient(knownItems: string[]) {
  const calls: { text: string; values?: unknown[] }[] = [];
  const client: QueryClient = {
    async query(text, values) {
      calls.push({ text, values });
      const isLine = text.includes("INSERT INTO quotation_lines");
      return { rows: isLine && knownItems.includes(values?.[4] as string) ? [{ id: "line" }] : [] };
    },
  };
  return { client, calls };
}

test("each line copies the name and price from the catalog inside one transaction", async () => {
  const db = fakeClient(["i1"]);

  const result = await issueQuotation(db.client, { customerName: "Shop", lines: [{ itemId: "i1", quantity: 2 }] }, "a1");

  assert.equal(result.ok, true);
  const line = db.calls.find((call) => call.text.includes("quotation_lines"));
  assert.match(line?.text ?? "", /SELECT \$1, \$2, \$3, id, name, price, \$4 FROM catalog_items/);
  assert.deepEqual([db.calls[0].text, db.calls.at(-1)?.text], ["BEGIN", "COMMIT"]);
});

test("an unknown item leaves no quotation behind", async () => {
  const db = fakeClient(["i1"]);
  const lines = [{ itemId: "i1", quantity: 1 }, { itemId: "gone", quantity: 1 }];

  const result = await issueQuotation(db.client, { customerName: "Shop", lines }, "a1");

  assert.deepEqual(result, { ok: false, reason: "Line 2: there is no such catalog item" });
  assert.equal(db.calls.at(-1)?.text, "ROLLBACK");
});

test("reading a quotation never looks at the catalog", async () => {
  const db = fakeClient([]);

  await quotationLines(db.client, "q1");

  assert.doesNotMatch(db.calls[0].text, /catalog/i);
});

test("calculateQuote rounds line and quote discounts half away from zero without hard-coded tax", () => {
  // 10.05 × 1 with 10% line discount -> 1.005 rounds half away from zero to 1.01 (net 9.04)
  // 15.00 × 2 with Rs. 2.50 fixed discount -> 30.00 - 2.50 = 27.50
  // Subtotal = 36.54, quote discount 5% -> 1.827 -> 1.83, taxable = 34.71
  // With 18% tax passed in: 18% of 34.71 = 6.2478 -> 6.25, total = 40.96
  const withTax = calculateQuote(
    [
      { unitPriceCents: BigInt(1005), quantity: 1, discount: { kind: "percent", percent: "10" } },
      { unitPriceCents: BigInt(1500), quantity: 2, discount: { kind: "fixed", cents: BigInt(250) } },
    ],
    { quoteDiscount: { kind: "percent", percent: "5" }, taxRate: "18" },
  );

  assert.equal(withTax.ok, true);
  if (!withTax.ok) return;
  assert.equal(withTax.value.lines[0].discountCents, BigInt(101));
  assert.equal(withTax.value.lines[0].netCents, BigInt(904));
  assert.equal(withTax.value.lines[1].discountCents, BigInt(250));
  assert.equal(withTax.value.lines[1].netCents, BigInt(2750));
  assert.equal(withTax.value.subtotalCents, BigInt(3654));
  assert.equal(withTax.value.quoteDiscountCents, BigInt(183));
  assert.equal(withTax.value.taxableCents, BigInt(3471));
  assert.equal(withTax.value.taxRate, "18");
  assert.equal(withTax.value.taxCents, BigInt(625));
  assert.equal(withTax.value.totalCents, BigInt(4096));

  // Unregistered default tax rate "0" (D12) produces zero tax
  const zeroTax = calculateQuote(
    [{ unitPriceCents: BigInt(9_250_000), quantity: 1 }],
    { taxRate: "0" },
  );
  assert.equal(zeroTax.ok, true);
  if (zeroTax.ok) {
    assert.equal(zeroTax.value.taxCents, BigInt(0));
    assert.equal(zeroTax.value.totalCents, BigInt(9_250_000));
  }
});

test("calculateQuote and discount/tax parsers refuse invalid inputs", () => {
  assert.equal(parsePercentText("101", "Tax").ok, false);
  assert.equal(parsePercentText("2.5", "Tax").ok, true);
  assert.equal(parseQuoteDiscount({ kind: "fixed", amount: "500.00" }, "Discount").ok, true);
  assert.equal(parseQuoteDiscount({ kind: "unknown" }, "Discount").ok, false);

  const overLine = calculateQuote(
    [{ unitPriceCents: BigInt(1000), quantity: 1, discount: { kind: "fixed", cents: BigInt(1001) } }],
    { taxRate: "0" },
  );
  assert.equal(overLine.ok, false);

  const overSubtotal = calculateQuote(
    [{ unitPriceCents: BigInt(1000), quantity: 1 }],
    { quoteDiscount: { kind: "fixed", cents: BigInt(1200) }, taxRate: "0" },
  );
  assert.equal(overSubtotal.ok, false);

  const badTax = calculateQuote([{ unitPriceCents: BigInt(1000), quantity: 1 }], { taxRate: "150" });
  assert.equal(badTax.ok, false);
});
