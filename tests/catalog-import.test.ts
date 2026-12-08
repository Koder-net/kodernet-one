import assert from "node:assert/strict";
import { test } from "node:test";
import { planImport, type StoredItem } from "../lib/catalog/import-plan.ts";
import type { CatalogItem } from "../lib/catalog/price-import.ts";
import { commitImport, previewImport, type QueryClient } from "../lib/db/catalog-import.ts";

const item = (code: string, rupees: number, changes: Partial<CatalogItem> = {}): CatalogItem => ({
  code,
  kind: "software",
  name: code,
  priceCents: BigInt(rupees * 100),
  condition: null,
  description: "",
  features: [],
  ...changes,
});

const row = (code: string, price: string, changes: Partial<StoredItem> = {}): StoredItem => ({
  id: `id-${code}`,
  code,
  kind: "software",
  name: code,
  item_condition: null,
  description: "",
  features: [],
  price,
  ...changes,
});

const SHEET = [item("new", 100), item("dearer", 250), item("renamed", 300, { name: "Renamed" }), item("same", 400)];
const STORED = [row("dearer", "200.00"), row("renamed", "300.00"), row("same", "400.00"), row("gone", "5.00")];

type Call = { text: string; values: unknown[] };

/** Answers the item list with `stored`, and records every call. */
function fakeClient(stored: StoredItem[], failOn?: string): { calls: Call[]; client: QueryClient } {
  const calls: Call[] = [];
  return {
    calls,
    client: {
      async query(text, values = []) {
        calls.push({ text: text.replace(/\s+/g, " ").trim(), values });
        if (failOn && text.includes(failOn)) throw new Error("scripted failure");
        return { rows: text.startsWith("SELECT id, code") ? stored : [] };
      },
    },
  };
}

const writes = (calls: Call[]): Call[] => calls.filter((c) => /^(INSERT|UPDATE|DELETE)/.test(c.text));

test("the plan separates new, repriced, changed, unchanged and missing items", () => {
  const plan = planImport(SHEET, STORED);

  assert.deepEqual(plan.added.map((i) => i.code), ["new"]);
  assert.deepEqual(plan.priceChanges.map((c) => [c.item.code, c.oldCents]), [["dearer", BigInt(20000)]]);
  assert.deepEqual(plan.detailChanges.map((c) => c.item.code), ["renamed"]);
  assert.equal(plan.unchanged, 1);
  assert.deepEqual(plan.notInSheet, ["gone"]);
});

test("a dry run reads in a read-only transaction and writes nothing", async () => {
  const { calls, client } = fakeClient(STORED);

  const plan = await previewImport(client, SHEET);

  assert.equal(plan.added.length, 1);
  assert.equal(calls[0].text, "BEGIN TRANSACTION READ ONLY");
  assert.deepEqual(writes(calls), []);
});

test("a commit records the run, upserts items and appends price history", async () => {
  const { calls, client } = fakeClient(STORED);
  const issues = [{ tab: "Hardware" as const, rowNumber: 4, reason: "the name is empty" }];

  const { runId } = await commitImport(client, SHEET, issues);

  const done = writes(calls);
  assert.deepEqual(
    done.map((c) => c.text.split(" ").slice(0, 3).join(" ")),
    [
      "INSERT INTO catalog_import_runs",
      "INSERT INTO catalog_items",
      "INSERT INTO catalog_price_history",
      "UPDATE catalog_items SET",
      "INSERT INTO catalog_price_history",
      "UPDATE catalog_items SET",
    ],
  );
  assert.deepEqual(done[0].values, [runId, 4, 1, 1, JSON.stringify(issues)]);
  // A new item has no old price.
  assert.deepEqual(done[2].values.slice(2), [runId, null, "100.00"]);
  assert.deepEqual(done[4].values.slice(1), ["id-dearer", runId, "200.00", "250.00"]);
  assert.equal(calls.at(-1)?.text, "COMMIT");
});

test("a second import of the same sheet adds no item and no price history", async () => {
  const stored = [row("new", "100.00"), row("same", "400.00")];
  const { calls, client } = fakeClient(stored);

  await commitImport(client, [item("new", 100), item("same", 400)], []);

  assert.deepEqual(
    writes(calls).map((c) => c.text.split(" ")[2]),
    ["catalog_import_runs"],
  );
});

test("a failed write rolls the whole import back", async () => {
  const { calls, client } = fakeClient(STORED, "catalog_price_history");

  await assert.rejects(commitImport(client, SHEET, []), /scripted failure/);

  assert.equal(calls.at(-1)?.text, "ROLLBACK");
  assert.ok(!calls.some((c) => c.text === "COMMIT"));
});

test("feature changes are detected as detailChanges while matching features stay unchanged", () => {
  const feats = [{ feature: "Dashboard", includes: "sales and low stock" }];
  const plan = planImport(
    [
      item("unchanged-pkg", 400, { features: feats }),
      item("updated-pkg", 800, { features: [{ feature: "Repairs", includes: "job board" }] }),
    ],
    [
      row("unchanged-pkg", "400.00", { features: feats }),
      row("updated-pkg", "800.00", { features: [] }),
    ],
  );

  assert.equal(plan.unchanged, 1);
  assert.deepEqual(
    plan.detailChanges.map((d) => d.item.code),
    ["updated-pkg"],
  );
});
