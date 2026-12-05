// The database side of accounts (FN2). A balance is never stored: it is added up
// from the transactions every time, so the two cannot disagree.
import { randomUUID } from "node:crypto";
import type { NewTransaction } from "../finance/account.ts";
import { toDbNumeric } from "../money.ts";
import type { QueryClient } from "./transaction.ts";

export type Account = {
  id: string;
  name: string;
  /** NUMERIC as text: read it with fromDbNumeric. */
  balance: string;
};

export async function accountsWithBalances(client: QueryClient): Promise<Account[]> {
  const result = await client.query(
    `SELECT a.id, a.name, COALESCE(SUM(t.amount), 0)::numeric(14,2) AS balance
     FROM accounts a
     LEFT JOIN account_transactions t ON t.account_id = a.id
     GROUP BY a.id, a.name
     ORDER BY a.name`,
  );
  return result.rows as Account[];
}

/** Returns the new id, or null when there is no such account. Rows are only ever added. */
export async function addTransaction(
  client: QueryClient,
  accountId: string,
  transaction: NewTransaction,
  actorId: string,
): Promise<string | null> {
  const result = await client.query(
    `INSERT INTO account_transactions (id, account_id, amount, description, occurred_on, recorded_by)
     SELECT $1, a.id, $3, $4, $5, $6 FROM accounts a WHERE a.id = $2
     RETURNING id`,
    [
      randomUUID(),
      accountId,
      toDbNumeric(transaction.amountCents),
      transaction.description,
      transaction.occurredOn,
      actorId,
    ],
  );
  return (result.rows[0] as { id: string } | undefined)?.id ?? null;
}
