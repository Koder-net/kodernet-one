// HW1: reading a supplier price, and when a row is added.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSupplierPrice } from "../lib/hardware/supplier-price.ts";
import { recordSupplierPrice } from "../lib/db/supplier-prices.ts";
import type { QueryClient } from "../lib/db/transaction.ts";

// 20:00 UTC on the 4th is already the 5th in Sri Lanka.
const NOW = new Date("2026-12-04T20:00:00Z");
const BODY = { supplierId: "s1", itemId: "i1", price: "Rs. 12,500", pricedOn: "2026-12-01" };

test("a price is read exactly, with its date", () => {
  assert.deepEqual(parseSupplierPrice(BODY, NOW), {
    ok: true,
    value: { supplierId: "s1", itemId: "i1", priceCents: BigInt(1250000), pricedOn: "2026-12-01" },
  });
});

test("without a date, the price is dated today in Sri Lanka", () => {
  const parsed = parseSupplierPrice({ ...BODY, pricedOn: undefined }, NOW);

  assert.equal(parsed.ok && parsed.value.pricedOn, "2026-12-05");
});

test("bad input is refused with a reason", () => {
  const bad = [
    { supplierId: "" },
    { itemId: 4 },
    { price: 12500 },
    { price: "0" },
    { price: "-1" },
    { pricedOn: "2026-02-30" },
    { pricedOn: "01/12/2026" },
    { pricedOn: "2026-12-06" },
  ];
  for (const change of bad) {
    assert.equal(parseSupplierPrice({ ...BODY, ...change }, NOW).ok, false, JSON.stringify(change));
  }
  assert.equal(parseSupplierPrice(null, NOW).ok, false);
});

function fakeClient(options: { suppliers?: number; items?: number; same?: boolean }) {
  const texts: string[] = [];
  const client: QueryClient = {
    async query(text) {
      texts.push(text);
      if (text.includes("AS suppliers")) return { rows: [{ suppliers: options.suppliers ?? 1, items: options.items ?? 1 }] };
      if (text.includes("AS same")) return { rows: options.same === undefined ? [] : [{ same: options.same }] };
      return { rows: [] };
    },
  };
  return { client, inserted: () => texts.some((text) => text.startsWith("INSERT INTO supplier_prices")), texts };
}

const PRICE = { supplierId: "s1", itemId: "i1", priceCents: BigInt(1250000), pricedOn: "2026-12-01" };

test("a first price and a changed price each add a row", async () => {
  for (const same of [undefined, false]) {
    const db = fakeClient({ same });
    assert.deepEqual(await recordSupplierPrice(db.client, PRICE, "a1"), { ok: true, added: true });
    assert.equal(db.inserted(), true);
    assert.equal(db.texts.at(-1), "COMMIT");
  }
});

test("the same price again adds nothing", async () => {
  const db = fakeClient({ same: true });

  assert.deepEqual(await recordSupplierPrice(db.client, PRICE, "a1"), { ok: true, added: false });
  assert.equal(db.inserted(), false);
});

test("an unknown supplier or item adds nothing", async () => {
  for (const options of [{ suppliers: 0 }, { items: 0 }]) {
    const db = fakeClient(options);
    assert.equal((await recordSupplierPrice(db.client, PRICE, "a1")).ok, false);
    assert.equal(db.inserted(), false);
  }
});
