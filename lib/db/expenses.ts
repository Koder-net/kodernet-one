// Changes to a stored expense (FN1). Each is one UPDATE that names the status it
// starts from, so an approved expense cannot be edited, even by two requests at once.
import type { ExpenseChange } from "../finance/expense.ts";
import { toDbNumeric } from "../money.ts";
import type { QueryClient } from "./transaction.ts";

export type ChangeResult = { ok: true } | { ok: false; status: 404 | 409; reason: string };

function updateFor(id: string, change: ExpenseChange, actorId: string): { text: string; values: unknown[] } {
  if (change.action === "approve") {
    return {
      text: `UPDATE expenses SET status = 'approved', approved_by = $2, approved_at = now(), updated_at = now()
             WHERE id = $1 AND status = 'draft' RETURNING id`,
      values: [id, actorId],
    };
  }
  if (change.action === "reverse") {
    return {
      text: `UPDATE expenses
             SET status = 'reversed', reversed_by = $2, reversed_at = now(), reversal_reason = $3, updated_at = now()
             WHERE id = $1 AND status = 'approved' RETURNING id`,
      values: [id, actorId, change.reason],
    };
  }
  const { categoryId, description, amountCents, spentOn } = change.expense;
  return {
    text: `UPDATE expenses
           SET category_id = $2, description = $3, amount = $4, spent_on = $5, updated_at = now()
           WHERE id = $1 AND status = 'draft'
             AND EXISTS (SELECT 1 FROM expense_categories WHERE id = $2)
           RETURNING id`,
    values: [id, categoryId, description, toDbNumeric(amountCents), spentOn],
  };
}

export async function changeExpense(
  client: QueryClient,
  id: string,
  change: ExpenseChange,
  actorId: string,
): Promise<ChangeResult> {
  const { text, values } = updateFor(id, change, actorId);
  if ((await client.query(text, values)).rows.length > 0) return { ok: true };

  // Nothing changed: say why.
  const found = await client.query("SELECT status FROM expenses WHERE id = $1", [id]);
  const status = (found.rows[0] as { status: string } | undefined)?.status;
  if (status === undefined) return { ok: false, status: 404, reason: "There is no such expense" };
  const needed = change.action === "reverse" ? "approved" : "draft";
  const wanted = needed === "approved" ? "an approved one" : "a draft";
  if (status !== needed) {
    return { ok: false, status: 409, reason: `The expense is ${status}: only ${wanted} allows that` };
  }
  return { ok: false, status: 404, reason: "There is no such category" };
}
