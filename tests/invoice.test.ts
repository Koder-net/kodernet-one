// S1: invoice numbers, input, and the transactions that store them.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatInvoiceNumber,
  invoiceTotal,
  invoiceYear,
  mayVoidOrReverse,
  parseNewInvoice,
  parsePayment,
  parseReason,
} from "../lib/sales/invoice.ts";
import { addPayment, issueInvoice, reversePayment, voidInvoice } from "../lib/db/invoices.ts";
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

test("parseReason and mayVoidOrReverse enforce reason text and owner/admin role", () => {
  assert.equal(parseReason({ reason: "  Entered twice  " }).ok, true);
  assert.equal(parseReason({ reason: "   " }).ok, false);
  assert.equal(parseReason(null).ok, false);

  assert.equal(mayVoidOrReverse({ id: "u1", role: "owner" }), true);
  assert.equal(mayVoidOrReverse({ id: "u2", role: "admin" }), true);
  assert.equal(mayVoidOrReverse({ id: "break-glass", role: "break-glass" }), true);
  assert.equal(mayVoidOrReverse({ id: "u3", role: "staff" }), false);
});

test("voided invoices reject payments and double-voiding; active payments must be reversed first", async () => {
  const voidedDb = fakeClient((text) =>
    text.includes("FOR UPDATE") ? [{ id: "i1", voided_at: "2026-12-05T10:00:00Z" }] : [],
  );
  const payVoided = await addPayment(
    voidedDb.client,
    "i1",
    { amountCents: BigInt(100), method: "cash", paidOn: "2026-12-05" },
    "a1",
  );
  assert.deepEqual(payVoided, { ok: false, status: 409, reason: "A voided invoice cannot take a payment" });

  const activePaidDb = fakeClient((text) => {
    if (text.includes("FOR UPDATE")) return [{ id: "i1", voided_at: null }];
    if (text.includes("active_payments")) return [{ active_payments: 1 }];
    return [];
  });
  const voidPaid = await voidInvoice(activePaidDb.client, "i1", "mistake", "a1");
  assert.deepEqual(voidPaid, {
    ok: false,
    status: 409,
    reason: "Reverse all active payments before voiding this invoice",
  });

  const cleanDb = fakeClient((text) => {
    if (text.includes("FOR UPDATE")) return [{ id: "i1", voided_at: null }];
    if (text.includes("active_payments")) return [{ active_payments: 0 }];
    return [];
  });
  const voidOk = await voidInvoice(cleanDb.client, "i1", "customer cancelled", "a1");
  assert.deepEqual(voidOk, { ok: true });
  assert.equal(cleanDb.calls.at(-1)?.text, "COMMIT");
});

test("reversePayment reverses once and refuses missing or already-reversed payments", async () => {
  const okDb = fakeClient((text) => {
    if (text.includes("FOR UPDATE")) return [{ id: "i1", voided_at: null }];
    if (text.includes("UPDATE invoice_payments")) return [{ id: "p1" }];
    return [];
  });
  assert.deepEqual(await reversePayment(okDb.client, "i1", "p1", "wrong amount", "a1"), { ok: true });

  const alreadyReversedDb = fakeClient((text) => {
    if (text.includes("FOR UPDATE")) return [{ id: "i1", voided_at: null }];
    if (text.includes("UPDATE invoice_payments")) return [];
    if (text.includes("FROM invoice_payments")) return [{ reversed_at: "2026-12-05T10:00:00Z" }];
    return [];
  });
  assert.deepEqual(await reversePayment(alreadyReversedDb.client, "i1", "p1", "again", "a1"), {
    ok: false,
    status: 409,
    reason: "This payment is already reversed",
  });

  const missingPaymentDb = fakeClient((text) => {
    if (text.includes("FOR UPDATE")) return [{ id: "i1", voided_at: null }];
    return [];
  });
  assert.deepEqual(await reversePayment(missingPaymentDb.client, "i1", "missing", "typo", "a1"), {
    ok: false,
    status: 404,
    reason: "There is no such payment on this invoice",
  });
});

test("recording and reversing a payment with an account posts and offsets account_transactions", async () => {
  const calls: { text: string; values?: unknown[] }[] = [];
  const client: QueryClient = {
    async query(text, values) {
      calls.push({ text, values });
      if (text.includes("FOR UPDATE")) return { rows: [{ id: "i1", number: "KN-2026-0001", voided_at: null }] };
      if (text.includes("AS balance")) return { rows: [{ balance: "500.00" }] };
      if (text.startsWith("INSERT INTO account_transactions")) return { rows: [{ id: "tx1" }] };
      if (text.includes("UPDATE invoice_payments")) {
        return { rows: [{ id: "p1", amount: "250.00", method: "cash", account_id: "acct1" }] };
      }
      return { rows: [] };
    },
  };

  const paid = await addPayment(
    client,
    "i1",
    { amountCents: BigInt(25000), method: "cash", paidOn: "2026-12-05", accountId: "acct1" },
    "owner1",
  );
  assert.equal(paid.ok, true);
  const credit = calls.find((c) => c.text.startsWith("INSERT INTO account_transactions"));
  assert.equal(credit?.values?.[1], "acct1");
  assert.equal(credit?.values?.[2], "250.00");

  calls.length = 0;
  const rev = await reversePayment(client, "i1", "p1", "bounced", "owner1", "2026-12-05");
  assert.deepEqual(rev, { ok: true });
  const debit = calls.find((c) => c.text.startsWith("INSERT INTO account_transactions"));
  assert.equal(debit?.values?.[1], "acct1");
  assert.equal(debit?.values?.[2], "-250.00");
});
