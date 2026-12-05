// Pure stock movement parsing and ledger balance calculation (HW3; D10).
import { asRecord, colomboDate, readDate, readQuantity, readText, type Parsed } from "../input.ts";

export type StockMovementKind = "receipt" | "sale" | "adjustment_out";
export type StockIssueKind = "sale" | "adjustment_out";

export type StockIssueInput = {
  itemId: string;
  kind: StockIssueKind;
  quantity: number;
  movedOn: string;
  referenceId?: string;
  notes?: string;
};

/** Validates an outbound stock movement (`sale` or `adjustment_out`) consumed by FIFO. */
export function parseStockIssue(body: unknown, now: Date): Parsed<StockIssueInput> {
  const input = asRecord(body);
  const itemId = readText(input.itemId, "The hardware item", 100);
  if (!itemId.ok) return itemId;

  const rawKind = input.kind ?? "sale";
  if (rawKind !== "sale" && rawKind !== "adjustment_out") {
    return { ok: false, reason: 'Movement kind must be "sale" or "adjustment_out"' };
  }

  const quantity = readQuantity(input.quantity ?? input.qty, "Quantity");
  if (!quantity.ok) return quantity;

  const today = colomboDate(now);
  const movedOn = readDate(input.movedOn ?? today, "Movement date");
  if (!movedOn.ok) return movedOn;
  if (movedOn.value > today) return { ok: false, reason: "Movement date cannot be in the future" };

  let referenceId: string | undefined;
  if (input.referenceId !== undefined && input.referenceId !== null && input.referenceId !== "") {
    const ref = readText(input.referenceId, "Reference", 120);
    if (!ref.ok) return ref;
    referenceId = ref.value;
  }

  let notes: string | undefined;
  if (input.notes !== undefined && input.notes !== null && input.notes !== "") {
    const n = readText(input.notes, "Notes", 500);
    if (!n.ok) return n;
    notes = n.value;
  }

  return {
    ok: true,
    value: {
      itemId: itemId.value,
      kind: rawKind,
      quantity: quantity.value,
      movedOn: movedOn.value,
      referenceId,
      notes,
    },
  };
}

/** Exact on-hand balance computed directly as the sum of movement deltas (HW3 invariant). */
export function balanceFromMovements(movements: readonly { qtyDelta: number }[]): number {
  let balance = 0;
  for (const m of movements) {
    balance += m.qtyDelta;
  }
  return balance;
}
