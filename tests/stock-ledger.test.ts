// HW3: Append-only stock movement ledger and FIFO consumption balance invariant (D10).
import assert from "node:assert/strict";
import { test } from "node:test";
import { balanceFromMovements, parseStockIssue } from "../lib/hardware/stock-ledger.ts";
import { issueStockFifo } from "../lib/db/stock-ledger.ts";
import type { QueryClient } from "../lib/db/transaction.ts";

const NOW = new Date("2026-12-05T10:00:00Z");

test("balanceFromMovements equals the algebraic sum of movements", () => {
  assert.equal(balanceFromMovements([]), 0);
  assert.equal(
    balanceFromMovements([
      { qtyDelta: 5 },
      { qtyDelta: -2 },
      { qtyDelta: 3 },
      { qtyDelta: -1 },
    ]),
    5,
  );
});

test("parseStockIssue validates sale and adjustment_out payloads", () => {
  const ok = parseStockIssue({ itemId: "hw-1", kind: "sale", quantity: 3, referenceId: "KN-2026-0001" }, NOW);
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.equal(ok.value.movedOn, "2026-12-05");
  assert.equal(ok.value.kind, "sale");

  assert.equal(parseStockIssue({ itemId: "hw-1", kind: "receipt", quantity: 1 }, NOW).ok, false);
  assert.equal(parseStockIssue({ itemId: "hw-1", kind: "sale", quantity: 0 }, NOW).ok, false);
});

test("issueStockFifo deducts oldest FIFO batches first and inserts matching movement rows", async () => {
  const insertedMovements: unknown[][] = [];
  const batchUpdates: { id: string; qty: number }[] = [];

  const mockClient: QueryClient = {
    async query(text, values) {
      if (text.includes("FROM catalog_items")) return { rows: [{ id: "hw-1" }] };
      if (text.includes("FROM goods_receipt_items")) {
        return {
          rows: [
            { id: "b1", remaining_qty: 2, unit_cost: "9000.00" },
            { id: "b2", remaining_qty: 4, unit_cost: "10000.00" },
          ],
        };
      }
      if (text.includes("UPDATE goods_receipt_items")) {
        batchUpdates.push({ id: String(values?.[0]), qty: Number(values?.[1]) });
        return { rows: [] };
      }
      if (text.includes("INSERT INTO stock_movements")) {
        insertedMovements.push(values ?? []);
        return { rows: [] };
      }
      return { rows: [] };
    },
  };

  const issued = await issueStockFifo(
    mockClient,
    { itemId: "hw-1", kind: "sale", quantity: 4, movedOn: "2026-12-05" },
    "owner-1",
  );
  assert.equal(issued.ok, true);
  if (!issued.ok) return;

  // 2 * 9,000 + 2 * 10,000 = 38,000.00
  assert.equal(issued.totalCost, "38000.00");
  assert.deepEqual(batchUpdates, [
    { id: "b1", qty: 2 },
    { id: "b2", qty: 2 },
  ]);
  assert.equal(insertedMovements.length, 2);
  assert.equal(insertedMovements[0][3], -2);
  assert.equal(insertedMovements[0][4], "9000.00");
  assert.equal(insertedMovements[0][5], "18000.00");
  assert.equal(insertedMovements[1][3], -2);
  assert.equal(insertedMovements[1][4], "10000.00");
  assert.equal(insertedMovements[1][5], "20000.00");
});
