// FN1: expense input, who may approve, and which changes each status allows.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mayApprove, parseExpense, parseExpenseChange } from "../lib/finance/expense.ts";
import { changeExpense } from "../lib/db/expenses.ts";
import type { QueryClient } from "../lib/db/transaction.ts";

const NOW = new Date("2026-12-05T06:00:00Z");
const BODY = { categoryId: "c1", description: "Courier", amount: "450", spentOn: "2026-12-04" };

test("an expense and each change are read", () => {
  assert.deepEqual(parseExpense(BODY, NOW), {
    ok: true,
    value: { categoryId: "c1", description: "Courier", amountCents: BigInt(45000), spentOn: "2026-12-04" },
  });
  assert.equal(parseExpenseChange({ action: "approve" }, NOW).ok, true);
  assert.equal(parseExpenseChange({ action: "reverse", reason: "Entered twice" }, NOW).ok, true);
  assert.equal(parseExpenseChange({ ...BODY, action: "edit" }, NOW).ok, true);
});

test("bad input is refused, and a reversal needs a reason", () => {
  for (const change of [{ categoryId: "" }, { description: " " }, { amount: "0" }, { spentOn: "2026-12-06" }]) {
    assert.equal(parseExpense({ ...BODY, ...change }, NOW).ok, false, JSON.stringify(change));
  }
  for (const body of [{ action: "reverse" }, { action: "delete" }, { action: "edit" }, null]) {
    assert.equal(parseExpenseChange(body, NOW).ok, false, JSON.stringify(body));
  }
});

test("staff may not approve", () => {
  assert.equal(mayApprove({ id: "1", role: "staff" }), false);
  for (const role of ["owner", "admin", "break-glass"] as const) assert.equal(mayApprove({ id: "1", role }), true);
});

/** One expense with a status. An UPDATE applies only from the status it names. */
function fakeClient(status: string | null) {
  const texts: string[] = [];
  const client: QueryClient = {
    async query(text) {
      texts.push(text);
      if (text.startsWith("SELECT status")) return { rows: status === null ? [] : [{ status }] };
      const from = /AND status = '(\w+)'/.exec(text)?.[1];
      return { rows: from === status ? [{ id: "e1" }] : [] };
    },
  };
  return { client, texts };
}

test("a draft can be edited or approved; an approved expense can only be reversed", async () => {
  const edit = parseExpenseChange({ ...BODY, action: "edit" }, NOW);
  assert.ok(edit.ok);
  const changes = [edit.value, { action: "approve" }, { action: "reverse", reason: "r" }] as const;
  const allowed: Record<string, boolean[]> = {
    draft: [true, true, false],
    approved: [false, false, true],
    reversed: [false, false, false],
  };

  for (const [status, expected] of Object.entries(allowed)) {
    for (const [index, change] of changes.entries()) {
      const result = await changeExpense(fakeClient(status).client, "e1", change, "a1");
      assert.equal(result.ok, expected[index], `${change.action} on ${status}`);
      if (!result.ok) assert.equal(result.status, 409);
    }
  }
});

test("a missing expense is reported", async () => {
  const result = await changeExpense(fakeClient(null).client, "gone", { action: "approve" }, "a1");

  assert.equal(!result.ok && result.status, 404);
});
