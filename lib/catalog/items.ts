// Pure catalog item validation helpers for manual create and edit (F32).
// Zero Next.js or database imports.
import { asRecord, readAmount, readText, type Parsed } from "../input.ts";
import type { Cents } from "../money.ts";
import type { CatalogKind, ItemCondition } from "./price-import.ts";

export interface CatalogItemInput {
  code: string;
  kind: CatalogKind;
  name: string;
  condition: ItemCondition | null;
  description: string;
  priceCents: Cents;
}

export function itemCodeFromName(name: string, condition: ItemCondition | null): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug) return "";
  return condition ? `${slug}-${condition}` : slug;
}

function readOptionalDescription(value: unknown): Parsed<string> {
  if (value === undefined || value === null) return { ok: true, value: "" };
  if (typeof value !== "string") return { ok: false, reason: "Description must be text" };
  const trimmed = value.trim();
  if (trimmed.length > 2000) return { ok: false, reason: "Description must be at most 2000 characters" };
  return { ok: true, value: trimmed };
}

/** Validates create/update input for a `software` or `hardware` catalog item. */
export function parseCatalogItemInput(body: unknown): Parsed<CatalogItemInput> {
  const input = asRecord(body);
  const name = readText(input.name, "Product name", 200);
  if (!name.ok) return name;

  const rawKind = typeof input.kind === "string" ? input.kind.trim().toLowerCase() : "";
  if (rawKind !== "software" && rawKind !== "hardware") {
    return { ok: false, reason: "Kind must be software or hardware" };
  }
  const kind: CatalogKind = rawKind;

  let condition: ItemCondition | null = null;
  if (kind === "hardware") {
    const rawCond = typeof input.itemCondition === "string" ? input.itemCondition.trim().toLowerCase() : "";
    if (rawCond !== "new" && rawCond !== "used") {
      return { ok: false, reason: "Hardware condition must be new or used" };
    }
    condition = rawCond;
  }

  const code = itemCodeFromName(name.value, condition);
  if (code === "") return { ok: false, reason: "Product name needs at least one letter or digit" };

  const price = readAmount(input.price, "Selling price");
  if (!price.ok) return price;

  const description = readOptionalDescription(input.description);
  if (!description.ok) return description;

  return {
    ok: true,
    value: {
      code,
      kind,
      name: name.value,
      condition,
      description: description.value,
      priceCents: price.value,
    },
  };
}
