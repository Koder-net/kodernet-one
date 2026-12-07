// Pure catalog package validation and pricing helpers (F32).
// Zero Next.js or database imports.
import { asRecord, readAmount, readQuantity, readText, type Parsed } from "../input.ts";
import type { Cents } from "../money.ts";

export interface PackageItemInput {
  itemId: string;
  quantity: number;
}

export interface NewPackageInput {
  code: string;
  name: string;
  description: string;
  priceCents: Cents;
  items: PackageItemInput[];
}

function readOptionalDescription(value: unknown): Parsed<string> {
  if (value === undefined || value === null) return { ok: true, value: "" };
  if (typeof value !== "string") return { ok: false, reason: "Description must be text" };
  const trimmed = value.trim();
  if (trimmed.length > 1000) return { ok: false, reason: "Description must be at most 1000 characters" };
  return { ok: true, value: trimmed };
}

export function packageCodeFromName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug ? `pkg-${slug}` : "";
}

/** Validates a new catalog package payload (name, price, optional description, and 1..50 items). */
export function parseNewPackage(body: unknown): Parsed<NewPackageInput> {
  const input = asRecord(body);
  const name = readText(input.name, "Package name", 200);
  if (!name.ok) return name;

  const code = packageCodeFromName(name.value);
  if (code === "") return { ok: false, reason: "Package name needs at least one letter or digit" };

  const description = readOptionalDescription(input.description);
  if (!description.ok) return description;

  const price = readAmount(input.price, "Package price");
  if (!price.ok) return price;

  if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 50) {
    return { ok: false, reason: "A package needs 1 to 50 catalog items" };
  }

  const seen = new Set<string>();
  const items: PackageItemInput[] = [];
  for (const [index, raw] of input.items.entries()) {
    const row = asRecord(raw);
    const itemId = readText(row.itemId, `Item ${index + 1}`, 100);
    if (!itemId.ok) return itemId;
    if (seen.has(itemId.value)) {
      return { ok: false, reason: "Each catalog item can appear only once in a package (adjust quantity instead)" };
    }
    seen.add(itemId.value);
    const quantity = readQuantity(row.quantity ?? 1, `Quantity on item ${index + 1}`);
    if (!quantity.ok) return quantity;
    items.push({ itemId: itemId.value, quantity: quantity.value });
  }

  return {
    ok: true,
    value: {
      code,
      name: name.value,
      description: description.value,
      priceCents: price.value,
      items,
    },
  };
}

/** Exact sum of included catalog item prices × quantities in integer cents. */
export function computePackageRetailCents(
  items: readonly { unitPriceCents: Cents; quantity: number }[],
): Cents {
  return items.reduce((sum, entry) => sum + entry.unitPriceCents * BigInt(entry.quantity), BigInt(0));
}

/** Concise readable summary of included package items, e.g. "1 × Pro Offline + 1 × Cash Drawer". */
export function formatPackageSummary(items: readonly { name: string; quantity: number }[]): string {
  return items.map((entry) => `${entry.quantity} × ${entry.name}`).join(" + ");
}
