// Changes to a stored expense (FN1, Q15). Each is one UPDATE that names the status it
// starts from, so an approved expense cannot be edited, even by two requests at once.
import type { ExpenseChange } from "../finance/expense.ts";
import { colomboDate } from "../input.ts";
import { fromDbNumeric, toDbNumeric } from "../money.ts";
import { addTransaction } from "./accounts.ts";
import { inTransaction, type QueryClient } from "./transaction.ts";

export type ChangeResult = { ok: true } | { ok: false; status: 404 | 409; reason: string };

class ChangeAbort extends Error {
  readonly result: ChangeResult;
  constructor(result: ChangeResult) {
    super(result.ok ? "ok" : result.reason);
    this.result = result;
  }
}

async function diagnoseFailure(client: QueryClient, id: string, action: ExpenseChange["action"]): Promise<ChangeResult> {
  const found = await client.query("SELECT status FROM expenses WHERE id = $1", [id]);
  const status = (found.rows[0] as { status: string } | undefined)?.status;
  if (status === undefined) return { ok: false, status: 404, reason: "There is no such expense" };
  const needed = action === "reverse" ? "approved" : "draft";
  const wanted = needed === "approved" ? "an approved one" : "a draft";
  if (status !== needed) {
    return { ok: false, status: 409, reason: `The expense is ${status}: only ${wanted} allows that` };
  }
  return { ok: false, status: 404, reason: "There is no such category" };
}

export async function changeExpense(
  client: QueryClient,
  id: string,
  change: ExpenseChange,
  actorId: string,
  todayColombo = colomboDate(new Date()),
): Promise<ChangeResult> {
  if (change.action === "edit") {
    const { categoryId, description, amountCents, spentOn } = change.expense;
    const res = await client.query(
      `UPDATE expenses
       SET category_id = $2, description = $3, amount = $4, spent_on = $5, updated_at = now()
       WHERE id = $1 AND status = 'draft'
         AND EXISTS (SELECT 1 FROM expense_categories WHERE id = $2)
       RETURNING id`,
      [id, categoryId, description, toDbNumeric(amountCents), spentOn],
    );
    if (res.rows.length > 0) return { ok: true };
    return diagnoseFailure(client, id, change.action);
  }

  try {
    return await inTransaction(client, "BEGIN", async (): Promise<ChangeResult> => {
      if (change.action === "approve") {
        const res = await client.query(
          `UPDATE expenses SET status = 'approved', approved_by = $2, approved_at = now(), updated_at = now()
           WHERE id = $1 AND status = 'draft'
           RETURNING id, description, amount, spent_on::text AS spent_on`,
          [id, actorId],
        );
        const row = res.rows[0] as
          | { id: string; description?: string; amount?: string; spent_on?: string }
          | undefined;
        if (!row) throw new ChangeAbort(await diagnoseFailure(client, id, change.action));

        if (change.accountId && row.amount && row.description !== undefined && row.spent_on) {
          const txId = await addTransaction(
            client,
            change.accountId,
            {
              amountCents: -fromDbNumeric(row.amount),
              description: `Expense: ${row.description}`,
              occurredOn: row.spent_on,
            },
            actorId,
          );
          if (txId === null) {
            throw new ChangeAbort({ ok: false, status: 404, reason: "There is no such account" });
          }
          await client.query("UPDATE expenses SET account_id = $2, transaction_id = $3 WHERE id = $1", [
            id,
            change.accountId,
            txId,
          ]);
        }
        return { ok: true };
      }

      // action === "reverse"
      const res = await client.query(
        `UPDATE expenses
         SET status = 'reversed', reversed_by = $2, reversed_at = now(), reversal_reason = $3, updated_at = now()
         WHERE id = $1 AND status = 'approved'
         RETURNING id, description, amount, account_id`,
        [id, actorId, change.reason],
      );
      const row = res.rows[0] as
        | { id: string; description?: string; amount?: string; account_id?: string | null }
        | undefined;
      if (!row) throw new ChangeAbort(await diagnoseFailure(client, id, change.action));

      if (row.account_id && row.amount && row.description !== undefined) {
        await addTransaction(
          client,
          row.account_id,
          {
            amountCents: fromDbNumeric(row.amount),
            description: `Reversal: ${row.description}`,
            occurredOn: todayColombo,
          },
          actorId,
        );
      }
      return { ok: true };
    });
  } catch (err) {
    if (err instanceof ChangeAbort) return err.result;
    throw err;
  }
}
