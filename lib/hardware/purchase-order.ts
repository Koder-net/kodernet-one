// Pure purchase-order, goods-receipt, and FIFO batch valuation helpers (HW2; D10).
// Zero Next or database imports.
import { asRecord, colomboDate, readAmount, readDate, readQuantity, readText, type Parsed } from "../input.ts";
import type { Cents } from "../money.ts";

export type PoStatus = "open" | "partial" | "received" | "cancelled";

export type NewPurchaseOrderLine = {
  itemId: string;
  orderedQty: number;
  unitCostCents: Cents;
};

export type NewPurchaseOrder = {
  supplierId: string;
  orderedOn: string;
  notes?: string;
  lines: NewPurchaseOrderLine[];
};

export type GoodsReceiptItemInput = {
  poLineId: string;
  qty: number;
  unitCostCents?: Cents;
};

export type NewGoodsReceipt = {
  receivedOn: string;
  reference?: string;
  items: GoodsReceiptItemInput[];
};

export type FifoLayer = {
  id: string;
  remainingQty: number;
  unitCostCents: Cents;
};

export type FifoAllocation = {
  layerId: string;
  qty: number;
  unitCostCents: Cents;
  costCents: Cents;
};

const ZERO = BigInt(0);

function readOptionalText(value: unknown, label: string, max: number): Parsed<string | undefined> {
  if (value === undefined || value === null) return { ok: true, value: undefined };
  if (typeof value !== "string") return { ok: false, reason: `${label} must be text` };
  const trimmed = value.trim();
  if (trimmed === "") return { ok: true, value: undefined };
  if (trimmed.length > max) return { ok: false, reason: `${label} must be at most ${max} characters` };
  return { ok: true, value: trimmed };
}

/** Validates a purchase order request body; `orderedOn` defaults to today in Sri Lanka. */
export function parseNewPurchaseOrder(body: unknown, now: Date): Parsed<NewPurchaseOrder> {
  const input = asRecord(body);
  const supplierId = readText(input.supplierId, "The supplier", 100);
  if (!supplierId.ok) return supplierId;

  const today = colomboDate(now);
  const orderedOn = readDate(input.orderedOn ?? today, "Order date");
  if (!orderedOn.ok) return orderedOn;
  if (orderedOn.value > today) return { ok: false, reason: "Order date cannot be in the future" };

  const notes = readOptionalText(input.notes, "Notes", 1000);
  if (!notes.ok) return notes;

  if (!Array.isArray(input.lines) || input.lines.length === 0 || input.lines.length > 100) {
    return { ok: false, reason: "A purchase order needs 1 to 100 lines" };
  }

  const lines: NewPurchaseOrderLine[] = [];
  for (const [idx, raw] of input.lines.entries()) {
    const line = asRecord(raw);
    const itemId = readText(line.itemId, `Line ${idx + 1} item`, 100);
    if (!itemId.ok) return itemId;
    const orderedQty = readQuantity(line.orderedQty ?? line.quantity, `Line ${idx + 1} quantity`);
    if (!orderedQty.ok) return orderedQty;
    const unitCost = readAmount(line.unitCost, `Line ${idx + 1} unit cost`);
    if (!unitCost.ok) return unitCost;
    lines.push({ itemId: itemId.value, orderedQty: orderedQty.value, unitCostCents: unitCost.value });
  }

  return {
    ok: true,
    value: {
      supplierId: supplierId.value,
      orderedOn: orderedOn.value,
      notes: notes.value,
      lines,
    },
  };
}

/** Validates a goods receipt payload for a purchase order. */
export function parseGoodsReceipt(body: unknown, now: Date): Parsed<NewGoodsReceipt> {
  const input = asRecord(body);
  const today = colomboDate(now);
  const receivedOn = readDate(input.receivedOn ?? today, "Received date");
  if (!receivedOn.ok) return receivedOn;
  if (receivedOn.value > today) return { ok: false, reason: "Received date cannot be in the future" };

  const reference = readOptionalText(input.reference, "Reference", 200);
  if (!reference.ok) return reference;

  if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 100) {
    return { ok: false, reason: "A goods receipt needs 1 to 100 items" };
  }

  const seenLines = new Set<string>();
  const items: GoodsReceiptItemInput[] = [];
  for (const [idx, raw] of input.items.entries()) {
    const entry = asRecord(raw);
    const poLineId = readText(entry.poLineId, `Receipt item ${idx + 1} line id`, 100);
    if (!poLineId.ok) return poLineId;
    if (seenLines.has(poLineId.value)) {
      return { ok: false, reason: "Each PO line may appear only once per receipt" };
    }
    seenLines.add(poLineId.value);

    const qty = readQuantity(entry.qty ?? entry.quantity, `Receipt item ${idx + 1} quantity`);
    if (!qty.ok) return qty;

    let unitCostCents: Cents | undefined;
    if (entry.unitCost !== undefined && entry.unitCost !== null && entry.unitCost !== "") {
      const cost = readAmount(entry.unitCost, `Receipt item ${idx + 1} unit cost`);
      if (!cost.ok) return cost;
      unitCostCents = cost.value;
    }

    items.push({ poLineId: poLineId.value, qty: qty.value, unitCostCents });
  }

  return {
    ok: true,
    value: {
      receivedOn: receivedOn.value,
      reference: reference.value,
      items,
    },
  };
}

/** Derives PO status (`open`, `partial`, `received`) from line quantities. */
export function computePoStatus(lines: readonly { orderedQty: number; receivedQty: number }[]): "open" | "partial" | "received" {
  let anyReceived = false;
  let allReceived = lines.length > 0;
  for (const l of lines) {
    if (l.receivedQty > 0) anyReceived = true;
    if (l.receivedQty < l.orderedQty) allReceived = false;
  }
  if (allReceived) return "received";
  if (anyReceived) return "partial";
  return "open";
}

/** Allocates outbound quantity against oldest-first FIFO layers (D10). */
export function allocateFifoIssue(
  orderedLayers: readonly FifoLayer[],
  requestedQty: number,
): Parsed<{ allocations: FifoAllocation[]; totalCostCents: Cents }> {
  if (!Number.isInteger(requestedQty) || requestedQty < 1) {
    return { ok: false, reason: "Quantity must be a positive whole number" };
  }

  let needed = requestedQty;
  let totalCostCents = ZERO;
  const allocations: FifoAllocation[] = [];

  for (const layer of orderedLayers) {
    if (needed === 0) break;
    if (layer.remainingQty <= 0) continue;
    const take = Math.min(needed, layer.remainingQty);
    const costCents = layer.unitCostCents * BigInt(take);
    allocations.push({
      layerId: layer.id,
      qty: take,
      unitCostCents: layer.unitCostCents,
      costCents,
    });
    totalCostCents += costCents;
    needed -= take;
  }

  if (needed > 0) {
    const available = requestedQty - needed;
    return { ok: false, reason: `Insufficient stock: requested ${requestedQty}, available ${available}` };
  }

  return { ok: true, value: { allocations, totalCostCents } };
}

/** Computes exact remaining stock units and total FIFO inventory value. */
export function summarizeFifoInventory(layers: readonly FifoLayer[]): {
  totalQty: number;
  totalCostCents: Cents;
} {
  let totalQty = 0;
  let totalCostCents = ZERO;
  for (const layer of layers) {
    if (layer.remainingQty <= 0) continue;
    totalQty += layer.remainingQty;
    totalCostCents += layer.unitCostCents * BigInt(layer.remainingQty);
  }
  return { totalQty, totalCostCents };
}
