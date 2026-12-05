// S1: invoice numbers, input, and the transactions that store them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatInvoiceNumber, invoiceTotal, invoiceYear, parseNewInvoice, parsePayment } from "../lib/sales/invoice.ts";
import { addPayment, issueInvoice } from "../lib/db/invoices.ts";
import type { QueryClient } from "../lib/db/transaction.ts";

const NOW = new Date("2026-12-05T06:00:00Z");
const LINE = { description: "Pro Offline", unitPrice: "80,000", quantity: 1 };

test("a number is the prefix, the year and the sequence", () => {
  assert.equal(formatInvoiceNumber(2026, 1), "KN-2026-0001");
  assert.equal(formatInvoiceNumber(2026, 9999), "KN-2026-9999");
  assert.equal(formatInvoiceNumber(2027, 12345), "KN-2027-12345");
  assert.throws(() => formatInvoiceNumber(2026, 0));
});

test("the year follows the calendar in Sri Lanka", () => {
  assert.equal(invoiceYear(new Date("2026-12-31T18:29:59Z")), 2026);
  assert.equal(invoiceYear(new Date("2026-12-31T18:30:00Z")), 2027);
});

test("lines are read and totalled in exact cents", () => {
  const parsed = parseNewInvoice({
    customerName: "Shop",
    lines: [{ ...LINE, unitPrice: "0.10", quantity: 3 }, { ...LINE, unitPrice: "Rs. 12,500.55", quantity: 2 }],
  });

  assert.equal(parsed.ok && invoiceTotal(parsed.value.lines), BigInt(2500140));
});

test("bad invoices and payments are refused", () => {
  const bad = [
    { customerName: " ", lines: [LINE] },
    { customerName: "Shop", lines: [] },
    { customerName: "Shop", lines: [{ ...LINE, unitPrice: "-5" }] },
    { customerName: "Shop", lines: [{ ...LINE, quantity: 0 }] },
    { customerName: "Shop", lines: [{ ...LINE, description: "" }] },
    { customerName: "Shop", lines: [{ ...LINE, unitPrice: "999,999,999,999", quantity: 2 }] },
  ];
  for (const body of bad) assert.equal(parseNewInvoice(body).ok, false, JSON.stringify(body));

  const payment = { amount: "500", method: "cash" };
  assert.equal(parsePayment(payment, NOW).ok, true);
  for (const change of [{ amount: "0" }, { amount: 500 }, { method: "" }, { paidOn: "2026-12-06" }]) {
    assert.equal(parsePayment({ ...payment, ...change }, NOW).ok, false, JSON.stringify(change));
  }
});

function fakeClient(answer: (text: string) => unknown[]) {
  const calls: { text: string; values?: unknown[] }[] = [];
  const client: QueryClient = {
    async query(text, values) {
      calls.push({ text, values });
      return { rows: answer(text) };
    },
  };
  return { client, calls };
}

const INVOICE = { customerName: "Shop", lines: [{ description: "x", unitPriceCents: BigInt(100), quantity: 1 }] };

test("the number comes from the database counter inside the invoice's transaction", async () => {
  const db = fakeClient((text) => (text.includes("invoice_sequences") ? [{ last_number: 7 }] : []));

  const issued = await issueInvoice(db.client, INVOICE, "a1", NOW);

  assert.equal(issued.number, "KN-2026-0007");
  assert.equal(db.calls[0].text, "BEGIN");
  assert.match(db.calls[1].text, /ON CONFLICT \(year\) DO UPDATE/);
  assert.equal(db.calls.at(-1)?.text, "COMMIT");
});

test("a failed invoice rolls the counter back with it", async () => {
  const db = fakeClient((text) => {
    if (text.includes("invoice_lines")) throw new Error("boom");
    return text.includes("invoice_sequences") ? [{ last_number: 1 }] : [];
  });

  await assert.rejects(issueInvoice(db.client, INVOICE, "a1", NOW), /boom/);
  assert.equal(db.calls.at(-1)?.text, "ROLLBACK");
});

test("a payment may not be more than is still owed", async () => {
  const pay = async (cents: number) => {
    const db = fakeClient((text) => {
      if (text.includes("FOR UPDATE")) return [{ id: "i1" }];
      return text.includes("AS balance") ? [{ balance: "250.00" }] : [];
    });
    const result = await addPayment(db.client, "i1", { amountCents: BigInt(cents), method: "cash", paidOn: "2026-12-05" }, "a1");
    return { ok: result.ok, stored: db.calls.some((call) => call.text.startsWith("INSERT INTO invoice_payments")) };
  };

  assert.deepEqual(await pay(25000), { ok: true, stored: true });
  assert.deepEqual(await pay(25001), { ok: false, stored: false });
});
