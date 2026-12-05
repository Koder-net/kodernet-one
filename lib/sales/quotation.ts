// What a new quotation holds (QT2). Pure module. Totals and tax are QT1.
import { asRecord, readQuantity, readText, type Parsed } from "../input.ts";

export type NewQuotation = { customerName: string; lines: { itemId: string; quantity: number }[] };

/** Lines name catalog items only: the price is copied from the catalog, never sent in. */
export function parseNewQuotation(body: unknown): Parsed<NewQuotation> {
  const input = asRecord(body);
  const customerName = readText(input.customerName, "The customer name", 200);
  if (!customerName.ok) return customerName;
  if (!Array.isArray(input.lines) || input.lines.length === 0 || input.lines.length > 100) {
    return { ok: false, reason: "A quotation needs 1 to 100 lines" };
  }

  const lines: NewQuotation["lines"] = [];
  for (const [index, raw] of input.lines.entries()) {
    const line = asRecord(raw);
    const itemId = readText(line.itemId, `The item on line ${index + 1}`, 100);
    if (!itemId.ok) return itemId;
    const quantity = readQuantity(line.quantity, `The quantity on line ${index + 1}`);
    if (!quantity.ok) return quantity;
    lines.push({ itemId: itemId.value, quantity: quantity.value });
  }
  return { ok: true, value: { customerName: customerName.value, lines } };
}
