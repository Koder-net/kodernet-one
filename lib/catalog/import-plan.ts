// Compares the items in the sheet with the items already stored. Pure module.

import { fromDbNumeric, type Cents } from "../money.ts";
import { normalizeSoftwareFeatures, sameFeatures, type CatalogItem } from "./price-import.ts";

/** A `catalog_items` row, as the database returns it. */
export type StoredItem = {
  id: string;
  code: string;
  kind: string;
  name: string;
  item_condition: string | null;
  description: string;
  features?: unknown;
  price: string;
};

export type ImportPlan = {
  added: CatalogItem[];
  priceChanges: { id: string; item: CatalogItem; oldCents: Cents }[];
  /** Same price, but the name, features, or another detail differs. */
  detailChanges: { id: string; item: CatalogItem }[];
  unchanged: number;
  /** Stored codes that the sheet no longer has. They are kept, never deleted. */
  notInSheet: string[];
};

export function planImport(items: readonly CatalogItem[], stored: readonly StoredItem[]): ImportPlan {
  const byCode = new Map(stored.map((row) => [row.code, row]));
  const plan: ImportPlan = { added: [], priceChanges: [], detailChanges: [], unchanged: 0, notInSheet: [] };

  for (const item of items) {
    const row = byCode.get(item.code);
    if (!row) {
      plan.added.push(item);
      continue;
    }
    const oldCents = fromDbNumeric(row.price);
    if (oldCents !== item.priceCents) {
      plan.priceChanges.push({ id: row.id, item, oldCents });
    } else if (
      row.name !== item.name ||
      row.kind !== item.kind ||
      row.item_condition !== item.condition ||
      row.description !== item.description ||
      !sameFeatures(normalizeSoftwareFeatures(row.features), item.features)
    ) {
      plan.detailChanges.push({ id: row.id, item });
    } else {
      plan.unchanged++;
    }
  }

  const inSheet = new Set(items.map((item) => item.code));
  plan.notInSheet = stored.map((row) => row.code).filter((code) => !inSheet.has(code));
  return plan;
}
