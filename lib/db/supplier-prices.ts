// The database side of supplier prices (HW1). Rows are only ever added.
import { randomUUID } from "node:crypto";
import type { SupplierPrice } from "../hardware/supplier-price.ts";
import { toDbNumeric } from "../money.ts";
import { inTransaction, type QueryClient } from "./transaction.ts";

export type RecordResult = { ok: true; added: boolean } | { ok: false; reason: string };

/**
 * Adds a dated price row. Nothing is added when the price in force on that date
 * is already the same.
 */
export function recordSupplierPrice(client: QueryClient, input: SupplierPrice, actorId: string): Promise<RecordResult> {
  const { supplierId, itemId, pricedOn } = input;
  const price = toDbNumeric(input.priceCents);

  return inTransaction(client, "BEGIN", async (): Promise<RecordResult> => {
    // Two requests for one supplier and item take turns.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`supplier-price:${supplierId}:${itemId}`]);

    const found = await client.query(
      `SELECT (SELECT COUNT(*) FROM suppliers WHERE id = $1)::int AS suppliers,
              (SELECT COUNT(*) FROM catalog_items WHERE id = $2 AND kind = 'hardware')::int AS items`,
      [supplierId, itemId],
    );
    const { suppliers, items } = found.rows[0] as { suppliers: number; items: number };
    if (suppliers === 0) return { ok: false, reason: "There is no such supplier" };
    if (items === 0) return { ok: false, reason: "There is no such hardware item in the catalog" };

    const latest = await client.query(
      `SELECT price = $4::numeric AS same
       FROM supplier_prices
       WHERE supplier_id = $1 AND item_id = $2 AND priced_on <= $3
       ORDER BY priced_on DESC, created_at DESC
       LIMIT 1`,
      [supplierId, itemId, pricedOn, price],
    );
    if ((latest.rows[0] as { same: boolean } | undefined)?.same) return { ok: true, added: false };

    await client.query(
      `INSERT INTO supplier_prices (id, supplier_id, item_id, price, priced_on, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), supplierId, itemId, price, pricedOn, actorId],
    );
    return { ok: true, added: true };
  });
}
