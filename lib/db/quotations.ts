// Quotations keep their own copy of each item's name and price (QT2), so a later
// re-pricing of the catalog never changes an issued quotation.
import { randomUUID } from "node:crypto";
import type { NewQuotation } from "../sales/quotation.ts";
import { inTransaction, type QueryClient } from "./transaction.ts";

export type QuotationLine = {
  line_no: number;
  item_id: string;
  item_name: string;
  /** NUMERIC as text: read it with fromDbNumeric. */
  unit_price: string;
  quantity: number;
};

class UnknownItem extends Error {}

/** Creates and issues a quotation at the catalog's prices of this moment. All or nothing. */
export async function issueQuotation(
  client: QueryClient,
  input: NewQuotation,
  actorId: string,
): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  const id = randomUUID();
  try {
    await inTransaction(client, "BEGIN", async () => {
      await client.query(
        "INSERT INTO quotations (id, customer_name, created_by, issued_at) VALUES ($1, $2, $3, now())",
        [id, input.customerName, actorId],
      );
      for (const [index, line] of input.lines.entries()) {
        // PostgreSQL copies the price itself, so it never passes through the app.
        const added = await client.query(
          `INSERT INTO quotation_lines (id, quotation_id, line_no, item_id, item_name, unit_price, quantity)
           SELECT $1, $2, $3, id, name, price, $4 FROM catalog_items WHERE id = $5
           RETURNING id`,
          [randomUUID(), id, index + 1, line.quantity, line.itemId],
        );
        if (added.rows.length === 0) throw new UnknownItem(`Line ${index + 1}: there is no such catalog item`);
      }
    });
  } catch (error) {
    if (error instanceof UnknownItem) return { ok: false, reason: error.message };
    throw error;
  }
  return { ok: true, id };
}

/** The lines as issued. Deliberately no join to the catalog. */
export async function quotationLines(client: QueryClient, quotationId: string): Promise<QuotationLine[]> {
  const result = await client.query(
    `SELECT line_no, item_id, item_name, unit_price, quantity
     FROM quotation_lines
     WHERE quotation_id = $1
     ORDER BY line_no`,
    [quotationId],
  );
  return result.rows as QuotationLine[];
}
