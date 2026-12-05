// Purchase orders, goods receipts, and FIFO batch layers (HW2; D10).
import { randomUUID } from "node:crypto";
import {
  computePoStatus,
  summarizeFifoInventory,
  type NewGoodsReceipt,
  type NewPurchaseOrder,
  type PoStatus,
} from "../hardware/purchase-order.ts";
import { fromDbNumeric, toDbNumeric } from "../money.ts";
import { inTransaction, type QueryClient } from "./transaction.ts";

export type PurchaseOrderSummary = {
  id: string;
  supplierId: string;
  supplierName: string;
  status: PoStatus;
  orderedOn: string;
  notes: string | null;
  lineCount: number;
  orderedUnits: number;
  receivedUnits: number;
  totalCost: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type PurchaseOrderLineDetail = {
  id: string;
  lineNo: number;
  itemId: string;
  itemName: string;
  itemCondition: string | null;
  orderedQty: number;
  receivedQty: number;
  unitCost: string;
  lineTotal: string;
};

export type GoodsReceiptRecord = {
  id: string;
  receivedOn: string;
  reference: string | null;
  receivedBy: string;
  createdAt: string;
  items: {
    id: string;
    poLineId: string;
    itemId: string;
    itemName: string;
    qty: number;
    remainingQty: number;
    unitCost: string;
  }[];
};

export type PurchaseOrderDetail = {
  purchaseOrder: PurchaseOrderSummary;
  lines: PurchaseOrderLineDetail[];
  receipts: GoodsReceiptRecord[];
};

export type HardwareStockItemSummary = {
  itemId: string;
  code: string;
  name: string;
  itemCondition: string | null;
  sellingPrice: string;
  onHandQty: number;
  fifoValue: string;
  activeBatches: number;
};

class PoRuleError extends Error {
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

/** Creates an open purchase order against a supplier for hardware catalog items. */
export async function createPurchaseOrder(
  client: QueryClient,
  input: NewPurchaseOrder,
  actorId: string,
): Promise<{ ok: true; id: string } | { ok: false; reason: string; status: 400 | 404 | 409 }> {
  const poId = randomUUID();
  try {
    await inTransaction(client, "BEGIN", async () => {
      const sup = await client.query("SELECT id FROM suppliers WHERE id = $1", [input.supplierId]);
      if (sup.rows.length === 0) throw new PoRuleError("There is no such supplier", 400);

      await client.query(
        `INSERT INTO purchase_orders (id, supplier_id, status, ordered_on, notes, created_by)
         VALUES ($1, $2, 'open', $3, $4, $5)`,
        [poId, input.supplierId, input.orderedOn, input.notes ?? null, actorId],
      );

      for (const [idx, line] of input.lines.entries()) {
        const item = await client.query(
          "SELECT id FROM catalog_items WHERE id = $1 AND kind = 'hardware'",
          [line.itemId],
        );
        if (item.rows.length === 0) {
          throw new PoRuleError(`Line ${idx + 1}: item is not a hardware catalog item`, 400);
        }
        await client.query(
          `INSERT INTO purchase_order_lines (id, po_id, line_no, item_id, ordered_qty, received_qty, unit_cost)
           VALUES ($1, $2, $3, $4, $5, 0, $6)`,
          [randomUUID(), poId, idx + 1, line.itemId, line.orderedQty, toDbNumeric(line.unitCostCents)],
        );
      }
    });
  } catch (err) {
    if (err instanceof PoRuleError) return { ok: false, reason: err.message, status: err.status };
    throw err;
  }
  return { ok: true, id: poId };
}

/** Cancels an open PO before any goods have been received. */
export async function cancelPurchaseOrder(
  client: QueryClient,
  poId: string,
): Promise<{ ok: true } | { ok: false; reason: string; status: 400 | 404 | 409 }> {
  try {
    await inTransaction(client, "BEGIN", async () => {
      const poRes = await client.query(
        "SELECT status FROM purchase_orders WHERE id = $1 FOR UPDATE",
        [poId],
      );
      if (poRes.rows.length === 0) throw new PoRuleError("Purchase order not found", 404);
      const status = (poRes.rows[0] as { status: PoStatus }).status;
      if (status !== "open") {
        throw new PoRuleError(`Cannot cancel a purchase order with status "${status}"`, 409);
      }
      await client.query(
        "UPDATE purchase_orders SET status = 'cancelled', updated_at = now() WHERE id = $1",
        [poId],
      );
    });
  } catch (err) {
    if (err instanceof PoRuleError) return { ok: false, reason: err.message, status: err.status };
    throw err;
  }
  return { ok: true };
}

/**
 * Records a goods receipt against a PO, creating FIFO cost batches (`goods_receipt_items`)
 * and updating line received counts and PO status (`partial` or `received`).
 */
export async function receivePurchaseOrder(
  client: QueryClient,
  poId: string,
  input: NewGoodsReceipt,
  actorId: string,
): Promise<{ ok: true; receiptId: string; status: "partial" | "received" } | { ok: false; reason: string; status: 400 | 404 | 409 }> {
  const receiptId = randomUUID();
  let nextStatus: "partial" | "received" = "partial";

  try {
    await inTransaction(client, "BEGIN", async () => {
      const poRes = await client.query(
        "SELECT status FROM purchase_orders WHERE id = $1 FOR UPDATE",
        [poId],
      );
      if (poRes.rows.length === 0) throw new PoRuleError("Purchase order not found", 404);
      const currentStatus = (poRes.rows[0] as { status: PoStatus }).status;
      if (currentStatus === "cancelled" || currentStatus === "received") {
        throw new PoRuleError(`Purchase order is ${currentStatus} and cannot receive goods`, 409);
      }

      const linesRes = await client.query(
        `SELECT id, item_id, ordered_qty, received_qty, unit_cost
         FROM purchase_order_lines
         WHERE po_id = $1
         ORDER BY line_no ASC
         FOR UPDATE`,
        [poId],
      );
      const lines = linesRes.rows as {
        id: string;
        item_id: string;
        ordered_qty: number;
        received_qty: number;
        unit_cost: string;
      }[];
      const byLineId = new Map(lines.map((l) => [l.id, l]));

      await client.query(
        `INSERT INTO goods_receipts (id, po_id, received_on, reference, received_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [receiptId, poId, input.receivedOn, input.reference ?? null, actorId],
      );

      for (const reqItem of input.items) {
        const line = byLineId.get(reqItem.poLineId);
        if (!line) throw new PoRuleError("Receipt item does not belong to this purchase order", 400);
        const remainingToReceive = line.ordered_qty - line.received_qty;
        if (reqItem.qty > remainingToReceive) {
          throw new PoRuleError(
            `Cannot receive ${reqItem.qty}; only ${remainingToReceive} remaining on PO line`,
            409,
          );
        }

        const batchCost = reqItem.unitCostCents !== undefined ? toDbNumeric(reqItem.unitCostCents) : line.unit_cost;
        const batchCostCents = reqItem.unitCostCents !== undefined ? reqItem.unitCostCents : fromDbNumeric(line.unit_cost);
        const batchId = randomUUID();
        await client.query(
          `INSERT INTO goods_receipt_items
             (id, receipt_id, po_line_id, item_id, qty, remaining_qty, unit_cost, received_on)
           VALUES ($1, $2, $3, $4, $5, $5, $6, $7)`,
          [batchId, receiptId, line.id, line.item_id, reqItem.qty, batchCost, input.receivedOn],
        );
        await client.query(
          `INSERT INTO stock_movements
             (id, item_id, kind, qty_delta, unit_cost, total_cost, batch_item_id, reference_type, reference_id, notes, moved_on, created_by)
           VALUES ($1, $2, 'receipt', $3, $4, $5, $6, 'goods_receipt', $7, $8, $9, $10)`,
          [
            randomUUID(),
            line.item_id,
            reqItem.qty,
            batchCost,
            toDbNumeric(batchCostCents * BigInt(reqItem.qty)),
            batchId,
            receiptId,
            input.reference ?? null,
            input.receivedOn,
            actorId,
          ],
        );

        line.received_qty += reqItem.qty;
        await client.query(
          "UPDATE purchase_order_lines SET received_qty = $2 WHERE id = $1",
          [line.id, line.received_qty],
        );
      }

      const computed = computePoStatus(
        lines.map((l) => ({ orderedQty: l.ordered_qty, receivedQty: l.received_qty })),
      );
      nextStatus = computed === "received" ? "received" : "partial";

      await client.query(
        "UPDATE purchase_orders SET status = $2, updated_at = now() WHERE id = $1",
        [poId, nextStatus],
      );
    });
  } catch (err) {
    if (err instanceof PoRuleError) return { ok: false, reason: err.message, status: err.status };
    throw err;
  }

  return { ok: true, receiptId, status: nextStatus };
}

/** Lists recent purchase orders with exact Cents totals. */
export async function listPurchaseOrders(client: QueryClient): Promise<PurchaseOrderSummary[]> {
  const poRes = await client.query(
    `SELECT po.id, po.supplier_id, s.name AS supplier_name, po.status, po.ordered_on,
            po.notes, po.created_by, po.created_at, po.updated_at
     FROM purchase_orders po
     JOIN suppliers s ON s.id = po.supplier_id
     ORDER BY po.ordered_on DESC, po.created_at DESC
     LIMIT 200`,
  );
  const pos = poRes.rows as {
    id: string;
    supplier_id: string;
    supplier_name: string;
    status: PoStatus;
    ordered_on: string | Date;
    notes: string | null;
    created_by: string;
    created_at: string | Date;
    updated_at: string | Date;
  }[];
  if (pos.length === 0) return [];

  const poIds = pos.map((p) => p.id);
  const linesRes = await client.query(
    `SELECT po_id, ordered_qty, received_qty, unit_cost
     FROM purchase_order_lines
     WHERE po_id = ANY($1::text[])`,
    [poIds],
  );
  const linesByPo = new Map<string, { ordered_qty: number; received_qty: number; unit_cost: string }[]>();
  for (const row of linesRes.rows as { po_id: string; ordered_qty: number; received_qty: number; unit_cost: string }[]) {
    const arr = linesByPo.get(row.po_id) ?? [];
    arr.push(row);
    linesByPo.set(row.po_id, arr);
  }

  return pos.map((po) => {
    const lines = linesByPo.get(po.id) ?? [];
    let orderedUnits = 0;
    let receivedUnits = 0;
    let totalCostCents = BigInt(0);
    for (const l of lines) {
      orderedUnits += l.ordered_qty;
      receivedUnits += l.received_qty;
      totalCostCents += fromDbNumeric(l.unit_cost) * BigInt(l.ordered_qty);
    }
    return {
      id: po.id,
      supplierId: po.supplier_id,
      supplierName: po.supplier_name,
      status: po.status,
      orderedOn: dateText(po.ordered_on),
      notes: po.notes,
      lineCount: lines.length,
      orderedUnits,
      receivedUnits,
      totalCost: toDbNumeric(totalCostCents),
      createdBy: po.created_by,
      createdAt: isoText(po.created_at),
      updatedAt: isoText(po.updated_at),
    };
  });
}

/** Loads a PO, all its lines, and every linked goods receipt. */
export async function getPurchaseOrderDetail(
  client: QueryClient,
  poId: string,
): Promise<PurchaseOrderDetail | null> {
  const poRes = await client.query(
    `SELECT po.id, po.supplier_id, s.name AS supplier_name, po.status, po.ordered_on,
            po.notes, po.created_by, po.created_at, po.updated_at
     FROM purchase_orders po
     JOIN suppliers s ON s.id = po.supplier_id
     WHERE po.id = $1`,
    [poId],
  );
  if (poRes.rows.length === 0) return null;
  const po = poRes.rows[0] as {
    id: string;
    supplier_id: string;
    supplier_name: string;
    status: PoStatus;
    ordered_on: string | Date;
    notes: string | null;
    created_by: string;
    created_at: string | Date;
    updated_at: string | Date;
  };

  const linesRes = await client.query(
    `SELECT l.id, l.line_no, l.item_id, ci.name AS item_name, ci.item_condition,
            l.ordered_qty, l.received_qty, l.unit_cost
     FROM purchase_order_lines l
     JOIN catalog_items ci ON ci.id = l.item_id
     WHERE l.po_id = $1
     ORDER BY l.line_no ASC`,
    [poId],
  );

  let orderedUnits = 0;
  let receivedUnits = 0;
  let totalCostCents = BigInt(0);
  const lines: PurchaseOrderLineDetail[] = (
    linesRes.rows as {
      id: string;
      line_no: number;
      item_id: string;
      item_name: string;
      item_condition: string | null;
      ordered_qty: number;
      received_qty: number;
      unit_cost: string;
    }[]
  ).map((l) => {
    const unitCents = fromDbNumeric(l.unit_cost);
    const lineCents = unitCents * BigInt(l.ordered_qty);
    orderedUnits += l.ordered_qty;
    receivedUnits += l.received_qty;
    totalCostCents += lineCents;
    return {
      id: l.id,
      lineNo: l.line_no,
      itemId: l.item_id,
      itemName: l.item_name,
      itemCondition: l.item_condition,
      orderedQty: l.ordered_qty,
      receivedQty: l.received_qty,
      unitCost: toDbNumeric(unitCents),
      lineTotal: toDbNumeric(lineCents),
    };
  });

  const receiptsRes = await client.query(
    `SELECT id, received_on, reference, received_by, created_at
     FROM goods_receipts
     WHERE po_id = $1
     ORDER BY received_on DESC, created_at DESC`,
    [poId],
  );
  const receiptRows = receiptsRes.rows as {
    id: string;
    received_on: string | Date;
    reference: string | null;
    received_by: string;
    created_at: string | Date;
  }[];

  const itemsByReceipt = new Map<string, GoodsReceiptRecord["items"]>();
  if (receiptRows.length > 0) {
    const rIds = receiptRows.map((r) => r.id);
    const griRes = await client.query(
      `SELECT gri.id, gri.receipt_id, gri.po_line_id, gri.item_id, ci.name AS item_name,
              gri.qty, gri.remaining_qty, gri.unit_cost
       FROM goods_receipt_items gri
       JOIN catalog_items ci ON ci.id = gri.item_id
       WHERE gri.receipt_id = ANY($1::text[])
       ORDER BY gri.created_at ASC`,
      [rIds],
    );
    for (const row of griRes.rows as {
      id: string;
      receipt_id: string;
      po_line_id: string;
      item_id: string;
      item_name: string;
      qty: number;
      remaining_qty: number;
      unit_cost: string;
    }[]) {
      const list = itemsByReceipt.get(row.receipt_id) ?? [];
      list.push({
        id: row.id,
        poLineId: row.po_line_id,
        itemId: row.item_id,
        itemName: row.item_name,
        qty: row.qty,
        remainingQty: row.remaining_qty,
        unitCost: toDbNumeric(fromDbNumeric(row.unit_cost)),
      });
      itemsByReceipt.set(row.receipt_id, list);
    }
  }

  return {
    purchaseOrder: {
      id: po.id,
      supplierId: po.supplier_id,
      supplierName: po.supplier_name,
      status: po.status,
      orderedOn: dateText(po.ordered_on),
      notes: po.notes,
      lineCount: lines.length,
      orderedUnits,
      receivedUnits,
      totalCost: toDbNumeric(totalCostCents),
      createdBy: po.created_by,
      createdAt: isoText(po.created_at),
      updatedAt: isoText(po.updated_at),
    },
    lines,
    receipts: receiptRows.map((r) => ({
      id: r.id,
      receivedOn: dateText(r.received_on),
      reference: r.reference,
      receivedBy: r.received_by,
      createdAt: isoText(r.created_at),
      items: itemsByReceipt.get(r.id) ?? [],
    })),
  };
}

/** Returns per-hardware-item stock on hand and exact FIFO valuation from active receipt batches. */
export async function listHardwareStockSummary(client: QueryClient): Promise<HardwareStockItemSummary[]> {
  const itemsRes = await client.query(
    `SELECT id, code, name, item_condition, price
     FROM catalog_items
     WHERE kind = 'hardware'
     ORDER BY name ASC`,
  );
  const items = itemsRes.rows as {
    id: string;
    code: string;
    name: string;
    item_condition: string | null;
    price: string;
  }[];
  if (items.length === 0) return [];

  const batchesRes = await client.query(
    `SELECT id, item_id, remaining_qty, unit_cost
     FROM goods_receipt_items
     WHERE remaining_qty > 0
     ORDER BY received_on ASC, seq ASC`,
  );
  const batchesByItem = new Map<string, { id: string; remainingQty: number; unitCostCents: bigint }[]>();
  for (const row of batchesRes.rows as { id: string; item_id: string; remaining_qty: number; unit_cost: string }[]) {
    const arr = batchesByItem.get(row.item_id) ?? [];
    arr.push({ id: row.id, remainingQty: row.remaining_qty, unitCostCents: fromDbNumeric(row.unit_cost) });
    batchesByItem.set(row.item_id, arr);
  }

  return items.map((item) => {
    const layers = batchesByItem.get(item.id) ?? [];
    const summary = summarizeFifoInventory(layers);
    return {
      itemId: item.id,
      code: item.code,
      name: item.name,
      itemCondition: item.item_condition,
      sellingPrice: toDbNumeric(fromDbNumeric(item.price)),
      onHandQty: summary.totalQty,
      fifoValue: toDbNumeric(summary.totalCostCents),
      activeBatches: layers.length,
    };
  });
}
