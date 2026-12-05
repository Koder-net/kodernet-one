// QT2: quotation lines take their price from the catalog once, at issue.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseNewQuotation } from "../lib/sales/quotation.ts";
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
