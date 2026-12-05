// What a supplier charges for a hardware item (HW1). Pure module.
import { asRecord, colomboDate, readDate, readText, readAmount, type Parsed } from "../input.ts";
import type { Cents } from "../money.ts";

export type SupplierPrice = { supplierId: string; itemId: string; priceCents: Cents; pricedOn: string };

/** `pricedOn` is today in Sri Lanka when the request leaves it out. */
export function parseSupplierPrice(body: unknown, now: Date): Parsed<SupplierPrice> {
  const input = asRecord(body);
  const supplierId = readText(input.supplierId, "The supplier", 100);
  if (!supplierId.ok) return supplierId;
  const itemId = readText(input.itemId, "The item", 100);
  if (!itemId.ok) return itemId;
  const price = readAmount(input.price, "The price");
  if (!price.ok) return price;
  const today = colomboDate(now);
  const pricedOn = readDate(input.pricedOn ?? today, "The price date");
  if (!pricedOn.ok) return pricedOn;
  // A date typed ahead of time would be taken as the latest price.
  if (pricedOn.value > today) return { ok: false, reason: "The price date is in the future" };
  return {
    ok: true,
    value: { supplierId: supplierId.value, itemId: itemId.value, priceCents: price.value, pricedOn: pricedOn.value },
  };
}
