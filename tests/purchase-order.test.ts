// HW2: Purchase orders, partial/full goods receipts, and FIFO layer allocation (D10).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  allocateFifoIssue,
  computePoStatus,
  parseGoodsReceipt,
  parseNewPurchaseOrder,
  summarizeFifoInventory,
} from "../lib/hardware/purchase-order.ts";

const NOW = new Date("2026-12-05T10:00:00Z");

test("parseNewPurchaseOrder validates hardware lines and defaults orderedOn to Colombo date", () => {
  const parsed = parseNewPurchaseOrder(
    {
      supplierId: "sup-1",
      notes: "Urgent restock",
      lines: [
        { itemId: "hw-1", orderedQty: 5, unitCost: "9,500.00" },
        { itemId: "hw-2", orderedQty: 2, unitCost: "12000" },
      ],
    },
    NOW,
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.value.orderedOn, "2026-12-05");
  assert.equal(parsed.value.lines[0].unitCostCents, BigInt(950_000));
  assert.equal(parsed.value.lines[1].unitCostCents, BigInt(1_200_000));

  assert.equal(
    parseNewPurchaseOrder(
      { supplierId: "sup-1", orderedOn: "2026-12-10", lines: [{ itemId: "hw-1", orderedQty: 1, unitCost: "100" }] },
      NOW,
    ).ok,
    false,
  );
});

test("parseGoodsReceipt rejects duplicate PO lines and computes partial/received PO status", () => {
  const dup = parseGoodsReceipt(
    {
      items: [
        { poLineId: "line-1", qty: 1 },
        { poLineId: "line-1", qty: 1 },
      ],
    },
    NOW,
  );
  assert.equal(dup.ok, false);

  assert.equal(computePoStatus([{ orderedQty: 5, receivedQty: 0 }]), "open");
  assert.equal(
    computePoStatus([
      { orderedQty: 5, receivedQty: 3 },
      { orderedQty: 2, receivedQty: 0 },
    ]),
    "partial",
  );
  assert.equal(
    computePoStatus([
      { orderedQty: 5, receivedQty: 5 },
      { orderedQty: 2, receivedQty: 2 },
    ]),
    "received",
  );
});

test("FIFO layer allocation and inventory valuation consume oldest batches first (D10)", () => {
  const layers = [
    { id: "batch-1", remainingQty: 2, unitCostCents: BigInt(900_000) },
    { id: "batch-2", remainingQty: 3, unitCostCents: BigInt(1_000_000) },
  ];

  const inv = summarizeFifoInventory(layers);
  assert.equal(inv.totalQty, 5);
  assert.equal(inv.totalCostCents, BigInt(4_800_000));

  const issue = allocateFifoIssue(layers, 4);
  assert.equal(issue.ok, true);
  if (!issue.ok) return;
  // 2 * 9,000 + 2 * 10,000 = 38,000.00
  assert.equal(issue.value.totalCostCents, BigInt(3_800_000));
  assert.deepEqual(issue.value.allocations, [
    { layerId: "batch-1", qty: 2, unitCostCents: BigInt(900_000), costCents: BigInt(1_800_000) },
    { layerId: "batch-2", qty: 2, unitCostCents: BigInt(1_000_000), costCents: BigInt(2_000_000) },
  ]);

  const tooMany = allocateFifoIssue(layers, 6);
  assert.equal(tooMany.ok, false);
});
