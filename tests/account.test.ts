// FN2: signed transactions, and a balance that is only ever their sum.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTransaction } from "../lib/finance/account.ts";
import { accountsWithBalances, addTransaction } from "../lib/db/accounts.ts";
import type { QueryClient } from "../lib/db/transaction.ts";

const NOW = new Date("2026-12-05T06:00:00Z");
const BODY = { direction: "out", amount: "1,250.50", description: "Rent", occurredOn: "2026-12-01" };

test("the direction gives the amount its sign", () => {
  const out = parseTransaction(BODY, NOW);
  const into = parseTransaction({ ...BODY, direction: "in" }, NOW);

  assert.equal(out.ok && out.value.amountCents, BigInt(-125050));
  assert.equal(into.ok && into.value.amountCents, BigInt(125050));
});

test("bad input is refused", () => {
  const bad = [
    { direction: "sideways" },
    { amount: "0" },
    { amount: "-10" },
    { description: "" },
    { occurredOn: "2026-12-06" },
  ];
  for (const change of bad) {
    assert.equal(parseTransaction({ ...BODY, ...change }, NOW).ok, false, JSON.stringify(change));
  }
});

function fakeClient(rows: unknown[]) {
  const calls: { text: string; values?: unknown[] }[] = [];
  const client: QueryClient = {
    async query(text, values) {
      calls.push({ text, values });
      return { rows };
    },
  };
  return { client, calls };
}

test("the balance is the sum of the account's transactions", async () => {
  const db = fakeClient([]);

  await accountsWithBalances(db.client);

  assert.match(db.calls[0].text, /COALESCE\(SUM\(t\.amount\), 0\)::numeric\(14,2\) AS balance/);
});

test("a transaction is stored exactly, and not for an unknown account", async () => {
  const transaction = { amountCents: BigInt(-5), description: "Fee", occurredOn: "2026-12-05" };
  const db = fakeClient([{ id: "t1" }]);

  assert.equal(await addTransaction(db.client, "a1", transaction, "x"), "t1");
  assert.equal(db.calls[0].values?.[2], "-0.05");
  assert.equal(await addTransaction(fakeClient([]).client, "gone", transaction, "x"), null);
});
