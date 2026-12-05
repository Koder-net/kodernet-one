// Database operations for licence charges and 12-month instalment plans (S2).
import { randomUUID } from "node:crypto";
import { fromDbNumeric, toDbNumeric } from "../money.ts";
import type { NewChargeRequest, PayChargeInput } from "../sales/license-charges.ts";
import type { ScheduledCharge } from "../licensing/schedule.ts";
import { addTransaction } from "./accounts.ts";
import { inTransaction, type QueryClient } from "./transaction.ts";

export type ChargeRow = {
  id: string;
  license_id: number;
  charge_kind: "instalment" | "yearly_fee" | "one_time";
  instalment_no: number | null;
  amount: string;
  due_at: string;
  paid_at: string | null;
  account_id: string | null;
  account_name: string | null;
  created_at: string;
};

export type CreateChargesResult =
  | { ok: true; created: number }
  | { ok: false; status: 404 | 409; reason: string };

export type PayChargeResult =
  | { ok: true; paidAt: string }
  | { ok: false; status: 404 | 409; reason: string };

class ChargeAbort extends Error {
  readonly result: PayChargeResult;
  constructor(result: PayChargeResult) {
    super(result.ok ? "ok" : result.reason);
    this.result = result;
  }
}

export async function listLicenseCharges(client: QueryClient, licenseId: number): Promise<ChargeRow[]> {
  const result = await client.query(
    `SELECT c.id, c.license_id, c.charge_kind, c.instalment_no, c.amount,
            c.due_at, c.paid_at, c.account_id, a.name AS account_name, c.created_at
     FROM license_charges c
     LEFT JOIN accounts a ON a.id = c.account_id
     WHERE c.license_id = $1
     ORDER BY c.due_at ASC, c.instalment_no ASC NULLS LAST, c.created_at ASC`,
    [licenseId],
  );
  return result.rows as ChargeRow[];
}

export function toScheduledCharges(rows: readonly Pick<ChargeRow, "id" | "due_at" | "paid_at">[]): ScheduledCharge[] {
  return rows.map((row) => ({
    id: row.id,
    dueAt: new Date(row.due_at),
    paidAt: row.paid_at ? new Date(row.paid_at) : null,
  }));
}

export function createLicenseCharges(
  client: QueryClient,
  licenseId: number,
  request: NewChargeRequest,
  actorId: string,
): Promise<CreateChargesResult> {
  return inTransaction(client, "BEGIN", async (): Promise<CreateChargesResult> => {
    const found = await client.query("SELECT id FROM licenses WHERE id = $1 FOR UPDATE", [licenseId]);
    if (found.rows.length === 0) {
      return { ok: false, status: 404, reason: "License not found" };
    }

    if (request.mode === "instalment_plan") {
      const existing = await client.query(
        "SELECT COUNT(*)::int AS count FROM license_charges WHERE license_id = $1 AND charge_kind = 'instalment'",
        [licenseId],
      );
      if (((existing.rows[0] as { count?: number } | undefined)?.count ?? 0) > 0) {
        return { ok: false, status: 409, reason: "This license already has an instalment plan" };
      }

      for (const item of request.items) {
        await client.query(
          `INSERT INTO license_charges (id, license_id, charge_kind, instalment_no, amount, due_at, recorded_by)
           VALUES ($1, $2, 'instalment', $3, $4, $5, $6)`,
          [randomUUID(), licenseId, item.instalmentNo, toDbNumeric(item.amountCents), item.dueAt, actorId],
        );
      }
      return { ok: true, created: request.items.length };
    }

    await client.query(
      `INSERT INTO license_charges (id, license_id, charge_kind, instalment_no, amount, due_at, recorded_by)
       VALUES ($1, $2, $3, NULL, $4, $5, $6)`,
      [randomUUID(), licenseId, request.mode, toDbNumeric(request.amountCents), request.dueAt, actorId],
    );
    return { ok: true, created: 1 };
  });
}

/** Records payment on a charge (`paid_at`), increments `installments_paid` for instalments, and posts to account if given. */
export async function payLicenseCharge(
  client: QueryClient,
  licenseId: number,
  chargeId: string,
  payment: PayChargeInput,
  actorId: string,
): Promise<PayChargeResult> {
  try {
    return await inTransaction(client, "BEGIN", async (): Promise<PayChargeResult> => {
      const found = await client.query(
        `SELECT c.id, c.charge_kind, c.instalment_no, c.amount, c.paid_at,
                COALESCE(l.key_preview, l.key) AS license_key
         FROM license_charges c
         JOIN licenses l ON l.id = c.license_id
         WHERE c.id = $1 AND c.license_id = $2
         FOR UPDATE`,
        [chargeId, licenseId],
      );
      const row = found.rows[0] as
        | {
            id: string;
            charge_kind: "instalment" | "yearly_fee" | "one_time";
            instalment_no: number | null;
            amount: string;
            paid_at: string | null;
            license_key?: string;
          }
        | undefined;
      if (!row) {
        throw new ChargeAbort({ ok: false, status: 404, reason: "Charge not found for this license" });
      }
      if (row.paid_at !== null) {
        throw new ChargeAbort({ ok: false, status: 409, reason: "This charge is already paid" });
      }

      let transactionId: string | null = null;
      if (payment.accountId) {
        const label =
          row.charge_kind === "instalment"
            ? `Instalment #${row.instalment_no ?? ""}`
            : row.charge_kind === "yearly_fee"
              ? "Yearly fee"
              : "Licence charge";
        transactionId = await addTransaction(
          client,
          payment.accountId,
          {
            amountCents: fromDbNumeric(row.amount),
            description: `${label} (${row.license_key ?? licenseId})`,
            occurredOn: payment.paidOn,
          },
          actorId,
        );
        if (transactionId === null) {
          throw new ChargeAbort({ ok: false, status: 404, reason: "There is no such account" });
        }
      }

      const updated = await client.query(
        `UPDATE license_charges
         SET paid_at = $2, account_id = $3, transaction_id = $4
         WHERE id = $1 AND paid_at IS NULL
         RETURNING paid_at`,
        [chargeId, payment.paidAt, payment.accountId ?? null, transactionId],
      );
      if (row.charge_kind === "instalment") {
        await client.query("UPDATE licenses SET installments_paid = installments_paid + 1 WHERE id = $1", [licenseId]);
      }

      const paidAtValue = (updated.rows[0] as { paid_at: Date | string } | undefined)?.paid_at;
      const paidAtIso = paidAtValue instanceof Date ? paidAtValue.toISOString() : String(paidAtValue ?? payment.paidAt.toISOString());
      return { ok: true, paidAt: paidAtIso };
    });
  } catch (err) {
    if (err instanceof ChargeAbort) return err.result;
    throw err;
  }
}
