// Database reads and writes for catalog packages (`catalog_packages` and `catalog_package_items`).
import { randomUUID } from "node:crypto";
import { toDbNumeric } from "../money.ts";
import { formatPackageSummary, type NewPackageInput } from "../catalog/packages.ts";
import { normalizeSoftwareFeatures, type SoftwareFeature } from "../catalog/price-import.ts";
import { inTransaction, type QueryClient } from "./transaction.ts";

export interface CatalogPackageItemRow {
  itemId: string;
  name: string;
  kind: "software" | "hardware";
  itemCondition: "new" | "used" | null;
  quantity: number;
  unitPrice: string;
}

export interface UnifiedCatalogRow {
  id: string;
  code: string;
  kind: "software" | "hardware" | "package";
  name: string;
  item_condition: "new" | "used" | null;
  description: string;
  features?: SoftwareFeature[];
  price: string;
  updated_at: string;
  packageItems?: CatalogPackageItemRow[];
}

export type PackageMutationResult =
  | { ok: true; id: string; code: string }
  | { ok: false; status: 400 | 404 | 409; reason: string };

/** Lists catalog items (`software`, `hardware`) together with custom `package` bundles. */
export async function listCatalogWithPackages(client: QueryClient): Promise<UnifiedCatalogRow[]> {
  const baseRes = await client.query(
    `SELECT id, code, kind, name, item_condition, description, features, price, updated_at
     FROM catalog_items
     ORDER BY kind DESC, CASE WHEN kind = 'software' THEN price ELSE 0 END ASC, name`,
  );
  const pkgRes = await client.query(
    `SELECT id, code, name, description, price, updated_at
     FROM catalog_packages
     ORDER BY name`,
  );
  const pkgItemsRes = await client.query(
    `SELECT pi.package_id, pi.item_id, pi.quantity,
            ci.name, ci.kind, ci.item_condition, ci.price AS unit_price
     FROM catalog_package_items pi
     JOIN catalog_items ci ON ci.id = pi.item_id
     ORDER BY ci.kind DESC, ci.name`,
  );

  const itemsByPkg = new Map<string, CatalogPackageItemRow[]>();
  for (const row of pkgItemsRes.rows as {
    package_id: string;
    item_id: string;
    quantity: number;
    name: string;
    kind: "software" | "hardware";
    item_condition: "new" | "used" | null;
    unit_price: string;
  }[]) {
    const list = itemsByPkg.get(row.package_id) ?? [];
    list.push({
      itemId: row.item_id,
      name: row.name,
      kind: row.kind,
      itemCondition: row.item_condition,
      quantity: row.quantity,
      unitPrice: row.unit_price,
    });
    itemsByPkg.set(row.package_id, list);
  }

  const packages: UnifiedCatalogRow[] = (
    pkgRes.rows as {
      id: string;
      code: string;
      name: string;
      description: string;
      price: string;
      updated_at: string;
    }[]
  ).map((pkg) => {
    const included = itemsByPkg.get(pkg.id) ?? [];
    const fallbackDesc = included.length > 0 ? formatPackageSummary(included) : "";
    return {
      id: pkg.id,
      code: pkg.code,
      kind: "package",
      name: pkg.name,
      item_condition: null,
      description: pkg.description || fallbackDesc,
      price: pkg.price,
      updated_at: pkg.updated_at,
      packageItems: included,
    };
  });

  const baseItems: UnifiedCatalogRow[] = (
    baseRes.rows as (Omit<UnifiedCatalogRow, "features"> & { features?: unknown })[]
  ).map((row) => ({
    ...row,
    features: normalizeSoftwareFeatures(row.features),
  }));
  return [...baseItems, ...packages];
}

/** Creates a package bundle from existing catalog items inside one transaction. */
export function createCatalogPackage(
  client: QueryClient,
  input: NewPackageInput,
  actorId: string,
): Promise<PackageMutationResult> {
  return inTransaction(client, "BEGIN", async (): Promise<PackageMutationResult> => {
    const existing = await client.query(
      "SELECT id FROM catalog_packages WHERE code = $1 OR lower(name) = lower($2) LIMIT 1",
      [input.code, input.name],
    );
    if (existing.rows.length > 0) {
      return { ok: false, status: 409, reason: `A package named "${input.name}" already exists` };
    }

    const itemIds = input.items.map((item) => item.itemId);
    const foundItems = await client.query(
      "SELECT id FROM catalog_items WHERE id = ANY($1::text[])",
      [itemIds],
    );
    const foundSet = new Set((foundItems.rows as { id: string }[]).map((r) => r.id));
    const missing = itemIds.filter((id) => !foundSet.has(id));
    if (missing.length > 0) {
      return { ok: false, status: 400, reason: "One or more selected catalog items do not exist" };
    }

    const id = randomUUID();
    await client.query(
      `INSERT INTO catalog_packages (id, code, name, description, price, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, input.code, input.name, input.description, toDbNumeric(input.priceCents), actorId],
    );

    for (const entry of input.items) {
      await client.query(
        `INSERT INTO catalog_package_items (id, package_id, item_id, quantity)
         VALUES ($1, $2, $3, $4)`,
        [randomUUID(), id, entry.itemId, entry.quantity],
      );
    }

    return { ok: true, id, code: input.code };
  });
}

/** Updates an existing package bundle and replaces its included item rows atomically. */
export function updateCatalogPackage(
  client: QueryClient,
  id: string,
  input: NewPackageInput,
): Promise<PackageMutationResult> {
  return inTransaction(client, "BEGIN", async (): Promise<PackageMutationResult> => {
    const current = await client.query("SELECT id FROM catalog_packages WHERE id = $1 FOR UPDATE", [id]);
    if (current.rows.length === 0) {
      return { ok: false, status: 404, reason: "Package not found" };
    }

    const existing = await client.query(
      "SELECT id FROM catalog_packages WHERE (code = $1 OR lower(name) = lower($2)) AND id <> $3 LIMIT 1",
      [input.code, input.name, id],
    );
    if (existing.rows.length > 0) {
      return { ok: false, status: 409, reason: `Another package named "${input.name}" already exists` };
    }

    const itemIds = input.items.map((item) => item.itemId);
    const foundItems = await client.query(
      "SELECT id FROM catalog_items WHERE id = ANY($1::text[])",
      [itemIds],
    );
    const foundSet = new Set((foundItems.rows as { id: string }[]).map((r) => r.id));
    if (itemIds.some((itemId) => !foundSet.has(itemId))) {
      return { ok: false, status: 400, reason: "One or more selected catalog items do not exist" };
    }

    await client.query(
      `UPDATE catalog_packages
       SET code = $2, name = $3, description = $4, price = $5, updated_at = now()
       WHERE id = $1`,
      [id, input.code, input.name, input.description, toDbNumeric(input.priceCents)],
    );
    await client.query("DELETE FROM catalog_package_items WHERE package_id = $1", [id]);

    for (const entry of input.items) {
      await client.query(
        `INSERT INTO catalog_package_items (id, package_id, item_id, quantity)
         VALUES ($1, $2, $3, $4)`,
        [randomUUID(), id, entry.itemId, entry.quantity],
      );
    }

    return { ok: true, id, code: input.code };
  });
}

/** Deletes a catalog package and its included-item rows inside one transaction. */
export function deleteCatalogPackage(
  client: QueryClient,
  id: string,
): Promise<{ ok: true } | { ok: false; status: 404; reason: string }> {
  return inTransaction(client, "BEGIN", async () => {
    const current = await client.query("SELECT id FROM catalog_packages WHERE id = $1 FOR UPDATE", [id]);
    if (current.rows.length === 0) {
      return { ok: false as const, status: 404 as const, reason: "Package not found" };
    }
    await client.query("DELETE FROM catalog_package_items WHERE package_id = $1", [id]);
    await client.query("DELETE FROM catalog_packages WHERE id = $1", [id]);
    return { ok: true as const };
  });
}
