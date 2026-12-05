// S2: 12-month instalment plans, yearly fee dates (D2, D6), and paid_at recording.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  YEARLY_FEE_CENTS,
  addMonthsColombo,
  buildInstalmentPlan,
  parseNewChargeRequest,
  parsePayCharge,
  yearlyFeeDueDate,
} from "../lib/sales/license-charges.ts";
import { createLicenseCharges, payLicenseCharge } from "../lib/db/license-charges.ts";
import type { QueryClient } from "../lib/db/transaction.ts";

const NOW = new Date("2026-12-05T06:00:00Z");

test("buildInstalmentPlan creates 12 monthly charges summing to the exact total", () => {
  // 100,000.00 / 12 = 8333.33... -> first 4 get 8333.34, remaining 8 get 8333.33
  const items = buildInstalmentPlan(BigInt(10_000_000), "2026-01-31", 12);
  assert.equal(items.length, 12);
  assert.equal(items[0].instalmentNo, 1);
  assert.equal(items[11].instalmentNo, 12);

  const sum = items.reduce((acc, item) => acc + item.amountCents, BigInt(0));
  assert.equal(sum, BigInt(10_000_000));

  // Jan 31 clamps cleanly to Feb 28 (non-leap 2026) and Feb 29 (leap 2028).
  assert.equal(addMonthsColombo("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonthsColombo("2028-01-31", 1), "2028-02-29");
  assert.equal(items[1].dueAt.toISOString(), "2026-02-27T18:30:00.000Z"); // 2026-02-28 00:00 +05:30
});

test("yearlyFeeDueDate follows fixed activation date from year 2 (D2, D6)", () => {
  assert.equal(YEARLY_FEE_CENTS, BigInt(1_250_000));
  const activated = new Date("2026-12-05T10:00:00Z"); // 2026-12-05 in Sri Lanka
  assert.equal(yearlyFeeDueDate(activated, 2).toISOString(), "2027-12-04T18:30:00.000Z");
  assert.equal(yearlyFeeDueDate(activated, 3).toISOString(), "2028-12-04T18:30:00.000Z");
  assert.throws(() => yearlyFeeDueDate(activated, 1));
});

test("parseNewChargeRequest and parsePayCharge validate inputs", () => {
  const plan = parseNewChargeRequest({ mode: "instalment_plan", totalAmount: "92,500.00" }, NOW);
  assert.equal(plan.ok && plan.value.mode === "instalment_plan" && plan.value.items.length, 12);

  const yearly = parseNewChargeRequest({ mode: "yearly_fee", amount: "12,500", dueDate: "2027-12-05" }, NOW);
  assert.equal(yearly.ok && yearly.value.mode === "yearly_fee" && yearly.value.amountCents, BigInt(1_250_000));

  assert.equal(parseNewChargeRequest({ mode: "instalment_plan", totalAmount: "0.05" }, NOW).ok, false);
  assert.equal(parseNewChargeRequest({ mode: "unknown" }, NOW).ok, false);

  assert.equal(parsePayCharge({ paidOn: "2026-12-05", accountId: "a1" }, NOW).ok, true);
  assert.equal(parsePayCharge({ paidOn: "2026-12-06" }, NOW).ok, false);
});

test("createLicenseCharges inserts 12 rows inside one transaction and blocks duplicate plans", async () => {
  const parsed = parseNewChargeRequest(
    { mode: "instalment_plan", totalAmount: "92,500.00", startDate: "2026-12-05" },
    NOW,
  );
  assert.ok(parsed.ok);

  const calls: { text: string; values?: unknown[] }[] = [];
  let existingCount = 0;
  const client: QueryClient = {
    async query(text, values) {
      calls.push({ text, values });
      if (text.includes("FROM licenses")) return { rows: [{ id: 1 }] };
      if (text.includes("COUNT(*)")) return { rows: [{ count: existingCount }] };
      return { rows: [] };
    },
  };

  const created = await createLicenseCharges(client, 1, parsed.value, "owner1");
  assert.deepEqual(created, { ok: true, created: 12 });
  assert.equal(calls.filter((c) => c.text.startsWith("INSERT INTO license_charges")).length, 12);

  existingCount = 12;
  const duplicate = await createLicenseCharges(client, 1, parsed.value, "owner1");
  assert.deepEqual(duplicate, { ok: false, status: 409, reason: "This license already has an instalment plan" });
});

test("payLicenseCharge sets paid_at, updates installments_paid, and posts to the selected account", async () => {
  const calls: { text: string; values?: unknown[] }[] = [];
  let paidAt: string | null = null;
  const client: QueryClient = {
    async query(text, values) {
      calls.push({ text, values });
      if (text.includes("FROM license_charges c")) {
        return {
          rows: [
            {
              id: "ch1",
              charge_kind: "instalment",
              instalment_no: 1,
              amount: "7708.34",
              paid_at: paidAt,
              license_key: "BAKE-1111-2222-3333-4444",
            },
          ],
        };
      }
      if (text.startsWith("INSERT INTO account_transactions")) return { rows: [{ id: "tx1" }] };
      if (text.startsWith("UPDATE license_charges")) return { rows: [{ paid_at: "2026-12-05T06:00:00.000Z" }] };
      return { rows: [] };
    },
  };

  const payRes = await payLicenseCharge(
    client,
    1,
    "ch1",
    { paidOn: "2026-12-05", paidAt: NOW, accountId: "acct1" },
    "owner1",
  );
  assert.deepEqual(payRes, { ok: true, paidAt: "2026-12-05T06:00:00.000Z" });
  const txCall = calls.find((c) => c.text.startsWith("INSERT INTO account_transactions"));
  assert.equal(txCall?.values?.[1], "acct1");
  assert.equal(txCall?.values?.[2], "7708.34");
  assert.ok(calls.some((c) => c.text.includes("installments_paid = installments_paid + 1")));

  paidAt = "2026-12-05T06:00:00.000Z";
  const second = await payLicenseCharge(
    client,
    1,
    "ch1",
    { paidOn: "2026-12-05", paidAt: NOW, accountId: "acct1" },
    "owner1",
  );
  assert.deepEqual(second, { ok: false, status: 409, reason: "This charge is already paid" });
});
