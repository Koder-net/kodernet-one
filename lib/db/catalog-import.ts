// The database side of the catalog import (F14). All calls use one connection.
import { randomUUID } from "node:crypto";
import { planImport, type ImportPlan, type StoredItem } from "../catalog/import-plan.ts";
import type { CatalogItem, ImportIssue } from "../catalog/price-import.ts";
import { toDbNumeric } from "../money.ts";

export type QueryClient = {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
};

// Any fixed number: it stops two imports from writing at the same time.
const LOCK_KEY = 730_002;

const SELECT_ITEMS =
  "SELECT id, code, kind, name, item_condition, description, price FROM catalog_items ORDER BY code";

async function inTransaction<T>(client: QueryClient, begin: string, work: () => Promise<T>): Promise<T> {
  await client.query(begin);
  try {
    const result = await work();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    // A broken connection cannot roll back, and PostgreSQL then does it itself.
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

async function storedItems(client: QueryClient): Promise<StoredItem[]> {
  return (await client.query(SELECT_ITEMS)).rows as StoredItem[];
}

/** What a commit would change. The transaction is read only, so nothing is written. */
export function previewImport(client: QueryClient, items: readonly CatalogItem[]): Promise<ImportPlan> {
  return inTransaction(client, "BEGIN TRANSACTION READ ONLY", async () =>
    planImport(items, await storedItems(client)),
  );
}

/**
 * Records the run, adds and updates items, and adds a price history row for each
 * new or changed price (a new item has no old price). All or nothing.
 */
export function commitImport(
  client: QueryClient,
  items: readonly CatalogItem[],
  issues: readonly ImportIssue[],
): Promise<{ runId: string; plan: ImportPlan }> {
  return inTransaction(client, "BEGIN", async () => {
    await client.query("SELECT pg_advisory_xact_lock($1)", [LOCK_KEY]);
    const plan = planImport(items, await storedItems(client));

    const runId = randomUUID();
    await client.query(
      `INSERT INTO catalog_import_runs (id, items_seen, items_added, prices_changed, issues)
       VALUES ($1, $2, $3, $4, $5)`,
      [runId, items.length, plan.added.length, plan.priceChanges.length, JSON.stringify(issues)],
    );

    const addHistory = (itemId: string, oldPrice: string | null, newPrice: string) =>
      client.query(
        `INSERT INTO catalog_price_history (id, item_id, import_run_id, old_price, new_price)
         VALUES ($1, $2, $3, $4, $5)`,
        [randomUUID(), itemId, runId, oldPrice, newPrice],
      );
    const update = (id: string, item: CatalogItem) =>
      client.query(
        `UPDATE catalog_items
         SET kind = $2, name = $3, item_condition = $4, description = $5, price = $6, updated_at = now()
         WHERE id = $1`,
        [id, item.kind, item.name, item.condition, item.description, toDbNumeric(item.priceCents)],
      );

    for (const item of plan.added) {
      const id = randomUUID();
      const price = toDbNumeric(item.priceCents);
      await client.query(
        `INSERT INTO catalog_items (id, code, kind, name, item_condition, description, price)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, item.code, item.kind, item.name, item.condition, item.description, price],
      );
      await addHistory(id, null, price);
    }
    for (const { id, item, oldCents } of plan.priceChanges) {
      await update(id, item);
      await addHistory(id, toDbNumeric(oldCents), toDbNumeric(item.priceCents));
    }
    for (const { id, item } of plan.detailChanges) await update(id, item);

    return { runId, plan };
  });
}
