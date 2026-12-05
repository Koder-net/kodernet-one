// Append-only hardware stock movement ledger with FIFO consumption (HW3; D10).
import { randomUUID } from "node:crypto";
import { allocateFifoIssue } from "../hardware/purchase-order.ts";
import {
  balanceFromMovements,
  type StockIssueInput,
  type StockMovementKind,
} from "../hardware/stock-ledger.ts";
import { fromDbNumeric, toDbNumeric } from "../money.ts";
import { inTransaction, type QueryClient } from "./transaction.ts";

export type StockMovementRow = {
  id: string;
  itemId: string;
  itemName: string;
  itemCondition: string | null;
  kind: StockMovementKind;
  qtyDelta: number;
  unitCost: string;
  totalCost: string;
  batchItemId: string | null;
  referenceType: string;
  referenceId: string | null;
  notes: string | null;
  movedOn: string;
  createdBy: string;
  createdAt: string;
};

class StockRuleError extends Error {
  readonly status: 400 | 404 | 409;
  constructor(message: string, status: 400 | 404 | 409) {
    super(message);
    this.status = status;
  }
}

function dateText(v: string | Date): string {
  return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
}

function isoText(v: string | Date): string {
  return v instanceof Date ? v.toISOString() : String(v);
}

/**
 * Records an outbound stock movement (`sale` or `adjustment_out`) by consuming oldest
 * `goods_receipt_items` FIFO batches first (D10) and inserting one ledger row per batch consumed.
 */
export async function issueStockFifo(
  client: QueryClient,
  input: StockIssueInput,
  actorId: string,
): Promise<
  | { ok: true; movementIds: string[]; totalCost: string }
  | { ok: false; reason: string; status: 400 | 404 | 409 }
> {
  const movementIds: string[] = [];
  let totalCost = "0.00";

  try {
    await inTransaction(client, "BEGIN", async () => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`stock-item:${input.itemId}`]);

      const itemRes = await client.query(
        "SELECT id FROM catalog_items WHERE id = $1 AND kind = 'hardware'",
        [input.itemId],
      );
      if (itemRes.rows.length === 0) {
        throw new StockRuleError("There is no such hardware item in the catalog", 400);
      }

      const batchesRes = await client.query(
        `SELECT id, remaining_qty, unit_cost
         FROM goods_receipt_items
         WHERE item_id = $1 AND remaining_qty > 0
         ORDER BY received_on ASC, seq ASC
         FOR UPDATE`,
        [input.itemId],
      );
      const layers = (
        batchesRes.rows as { id: string; remaining_qty: number; unit_cost: string }[]
      ).map((r) => ({
        id: r.id,
        remainingQty: r.remaining_qty,
        unitCostCents: fromDbNumeric(r.unit_cost),
      }));

      const allocation = allocateFifoIssue(layers, input.quantity);
      if (!allocation.ok) {
        throw new StockRuleError(allocation.reason, 409);
      }

      totalCost = toDbNumeric(allocation.value.totalCostCents);
      const refType = input.kind === "sale" ? "sale" : "manual_adjustment";

      for (const alloc of allocation.value.allocations) {
        await client.query(
          "UPDATE goods_receipt_items SET remaining_qty = remaining_qty - $2 WHERE id = $1",
          [alloc.layerId, alloc.qty],
        );

        const moveId = randomUUID();
        movementIds.push(moveId);
        await client.query(
          `INSERT INTO stock_movements
             (id, item_id, kind, qty_delta, unit_cost, total_cost, batch_item_id, reference_type, reference_id, notes, moved_on, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            moveId,
            input.itemId,
            input.kind,
            -alloc.qty,
            toDbNumeric(alloc.unitCostCents),
            toDbNumeric(alloc.costCents),
            alloc.layerId,
            refType,
            input.referenceId ?? null,
            input.notes ?? null,
            input.movedOn,
            actorId,
          ],
        );
      }
    });
  } catch (err) {
    if (err instanceof StockRuleError) return { ok: false, reason: err.message, status: err.status };
    throw err;
  }

  return { ok: true, movementIds, totalCost };
}

/** Lists recent stock movement ledger entries (all items or filtered by `itemId`). */
export async function listStockMovements(
  client: QueryClient,
  itemId?: string,
): Promise<StockMovementRow[]> {
  const res = itemId
    ? await client.query(
        `SELECT sm.id, sm.item_id, ci.name AS item_name, ci.item_condition, sm.kind, sm.qty_delta,
                sm.unit_cost, sm.total_cost, sm.batch_item_id, sm.reference_type, sm.reference_id,
                sm.notes, sm.moved_on, sm.created_by, sm.created_at
         FROM stock_movements sm
         JOIN catalog_items ci ON ci.id = sm.item_id
         WHERE sm.item_id = $1
         ORDER BY sm.moved_on DESC, sm.created_at DESC
         LIMIT 250`,
        [itemId],
      )
    : await client.query(
        `SELECT sm.id, sm.item_id, ci.name AS item_name, ci.item_condition, sm.kind, sm.qty_delta,
                sm.unit_cost, sm.total_cost, sm.batch_item_id, sm.reference_type, sm.reference_id,
                sm.notes, sm.moved_on, sm.created_by, sm.created_at
         FROM stock_movements sm
         JOIN catalog_items ci ON ci.id = sm.item_id
         ORDER BY sm.moved_on DESC, sm.created_at DESC
         LIMIT 250`,
      );

  return (
    res.rows as {
      id: string;
      item_id: string;
      item_name: string;
      item_condition: string | null;
      kind: StockMovementKind;
      qty_delta: number;
      unit_cost: string;
      total_cost: string;
      batch_item_id: string | null;
      reference_type: string;
      reference_id: string | null;
      notes: string | null;
      moved_on: string | Date;
      created_by: string;
      created_at: string | Date;
    }[]
  ).map((r) => ({
    id: r.id,
    itemId: r.item_id,
    itemName: r.item_name,
    itemCondition: r.item_condition,
    kind: r.kind,
    qtyDelta: r.qty_delta,
    unitCost: toDbNumeric(fromDbNumeric(r.unit_cost)),
    totalCost: toDbNumeric(fromDbNumeric(r.total_cost)),
    batchItemId: r.batch_item_id,
    referenceType: r.reference_type,
    referenceId: r.reference_id,
    notes: r.notes,
    movedOn: dateText(r.moved_on),
    createdBy: r.created_by,
    createdAt: isoText(r.created_at),
  }));
}

/** Computes exact on-hand quantity for one item directly from the stock movement ledger. */
export async function getStockBalanceFromLedger(client: QueryClient, itemId: string): Promise<number> {
  const res = await client.query(
    "SELECT qty_delta FROM stock_movements WHERE item_id = $1",
    [itemId],
  );
  return balanceFromMovements(
    (res.rows as { qty_delta: number }[]).map((r) => ({ qtyDelta: r.qty_delta })),
  );
}
