// Database CRUD for catalog items (`software`/`hardware`) outside Google Sheet imports.
import { randomUUID } from "node:crypto";
import { fromDbNumeric, toDbNumeric } from "../money.ts";
import type { CatalogItemInput } from "../catalog/items.ts";
import { inTransaction, type QueryClient } from "./transaction.ts";

export type CatalogItemMutationResult =
  | { ok: true; id: string; code: string; priceChanged?: boolean }
  | { ok: false; status: 400 | 404 | 409; reason: string };

/** Creates a manual software or hardware catalog item and records initial price history. */
export function createCatalogItem(
  client: QueryClient,
  input: CatalogItemInput,
): Promise<CatalogItemMutationResult> {
  return inTransaction(client, "BEGIN", async (): Promise<CatalogItemMutationResult> => {
    const dup = await client.query(
      "SELECT id FROM catalog_items WHERE code = $1 LIMIT 1",
      [input.code],
    );
    if (dup.rows.length > 0) {
      return { ok: false, status: 409, reason: `An item with code "${input.code}" already exists` };
    }

    const id = randomUUID();
    const runId = randomUUID();
    const price = toDbNumeric(input.priceCents);

    await client.query(
      `INSERT INTO catalog_items (id, code, kind, name, item_condition, description, features, price)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        input.code,
        input.kind,
        input.name,
        input.condition,
        input.description,
        JSON.stringify(input.features ?? []),
        price,
      ],
    );
    await client.query(
      `INSERT INTO catalog_import_runs (id, items_seen, items_added, prices_changed, issues)
       VALUES ($1, 1, 1, 0, '[]'::jsonb)`,
      [runId],
    );
    await client.query(
      `INSERT INTO catalog_price_history (id, item_id, import_run_id, old_price, new_price)
       VALUES ($1, $2, $3, NULL, $4)`,
      [randomUUID(), id, runId, price],
    );

    return { ok: true, id, code: input.code };
  });
}

/** Updates a catalog item and logs a price history row whenever the selling price changes. */
export function updateCatalogItem(
  client: QueryClient,
  id: string,
  input: CatalogItemInput,
): Promise<CatalogItemMutationResult> {
  return inTransaction(client, "BEGIN", async (): Promise<CatalogItemMutationResult> => {
    const existingRes = await client.query(
      "SELECT id, price FROM catalog_items WHERE id = $1 FOR UPDATE",
      [id],
    );
    const existing = existingRes.rows[0] as { id: string; price: string } | undefined;
    if (!existing) {
      return { ok: false, status: 404, reason: "Catalog item not found" };
    }

    const dup = await client.query(
      "SELECT id FROM catalog_items WHERE code = $1 AND id <> $2 LIMIT 1",
      [input.code, id],
    );
    if (dup.rows.length > 0) {
      return { ok: false, status: 409, reason: `Another item already uses code "${input.code}"` };
    }

    const oldCents = fromDbNumeric(existing.price);
    const priceChanged = oldCents !== input.priceCents;
    const newPrice = toDbNumeric(input.priceCents);

    if (input.features !== undefined) {
      await client.query(
        `UPDATE catalog_items
         SET code = $2, kind = $3, name = $4, item_condition = $5, description = $6, features = $7, price = $8, updated_at = now()
         WHERE id = $1`,
        [id, input.code, input.kind, input.name, input.condition, input.description, JSON.stringify(input.features), newPrice],
      );
    } else {
      await client.query(
        `UPDATE catalog_items
         SET code = $2, kind = $3, name = $4, item_condition = $5, description = $6, price = $7, updated_at = now()
         WHERE id = $1`,
        [id, input.code, input.kind, input.name, input.condition, input.description, newPrice],
      );
    }

    if (priceChanged) {
      const runId = randomUUID();
      await client.query(
        `INSERT INTO catalog_import_runs (id, items_seen, items_added, prices_changed, issues)
         VALUES ($1, 1, 0, 1, '[]'::jsonb)`,
        [runId],
      );
      await client.query(
        `INSERT INTO catalog_price_history (id, item_id, import_run_id, old_price, new_price)
         VALUES ($1, $2, $3, $4, $5)`,
        [randomUUID(), id, runId, toDbNumeric(oldCents), newPrice],
      );
    }

    return { ok: true, id, code: input.code, priceChanged };
  });
}

/**
 * Deletes an unused catalog item and its price history.
 * Refuses with 409 if referenced by quotations, purchase orders, suppliers, stock, or packages.
 */
export function deleteCatalogItem(
  client: QueryClient,
  id: string,
): Promise<{ ok: true } | { ok: false; status: 404 | 409; reason: string }> {
  return inTransaction(client, "BEGIN", async () => {
    const existing = await client.query("SELECT id FROM catalog_items WHERE id = $1 FOR UPDATE", [id]);
    if (existing.rows.length === 0) {
      return { ok: false as const, status: 404 as const, reason: "Catalog item not found" };
    }

    const refs = await client.query(
      `SELECT
         EXISTS (SELECT 1 FROM quotation_lines WHERE item_id = $1) AS in_quotes,
         EXISTS (SELECT 1 FROM purchase_order_lines WHERE item_id = $1) AS in_pos,
         EXISTS (SELECT 1 FROM goods_receipt_items WHERE item_id = $1) AS in_receipts,
         EXISTS (SELECT 1 FROM stock_movements WHERE item_id = $1) AS in_stock,
         EXISTS (SELECT 1 FROM supplier_prices WHERE item_id = $1) AS in_suppliers,
         EXISTS (SELECT 1 FROM catalog_package_items WHERE item_id = $1) AS in_packages`,
      [id],
    );
    const r = refs.rows[0] as {
      in_quotes: boolean;
      in_pos: boolean;
      in_receipts: boolean;
      in_stock: boolean;
      in_suppliers: boolean;
      in_packages: boolean;
    };
    if (r.in_quotes || r.in_pos || r.in_receipts || r.in_stock || r.in_suppliers || r.in_packages) {
      const places: string[] = [];
      if (r.in_quotes) places.push("quotations");
      if (r.in_pos || r.in_receipts || r.in_stock) places.push("purchases/stock");
      if (r.in_suppliers) places.push("supplier prices");
      if (r.in_packages) places.push("packages");
      return {
        ok: false as const,
        status: 409 as const,
        reason: `Cannot delete this item because it is used in ${places.join(", ")}.`,
      };
    }

    await client.query("DELETE FROM catalog_price_history WHERE item_id = $1", [id]);
    await client.query("DELETE FROM catalog_items WHERE id = $1", [id]);
    return { ok: true as const };
  });
}
