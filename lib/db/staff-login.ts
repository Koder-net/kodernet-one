// Checks a staff member's username, password and one-time code (F9).
import { sql } from "../db.ts";
import { hashPassword, verifyPassword } from "../password.ts";
import { verifyTotp } from "../totp.ts";

/** Attempts allowed before the account is locked for 15 minutes. */
export const MAX_ATTEMPTS = 5;

// Hashed once, so an unknown username costs as much time as a known one.
let decoy: Promise<string> | undefined;

export type LoginResult = { ok: true; userId: string } | { ok: false; userId: string | null };

export async function checkStaffLogin(
  username: string,
  password: string,
  code: string,
  now: Date,
): Promise<LoginResult> {
  // The attempt is counted before it is checked, so that parallel guesses
  // cannot get past the limit. A success clears the count again.
  const [user] = await sql<{
    id: string;
    password_hash: string;
    totp_secret: string | null;
    totp_last_step: string | null;
  }>`
    UPDATE staff_users
    SET failed_logins = CASE WHEN failed_logins + 1 >= ${MAX_ATTEMPTS}::int THEN 0 ELSE failed_logins + 1 END,
        locked_until  = CASE WHEN failed_logins + 1 >= ${MAX_ATTEMPTS}::int
                             THEN now() + interval '15 minutes' ELSE locked_until END
    WHERE username = ${username}
      AND disabled_at IS NULL
      AND (locked_until IS NULL OR locked_until <= now())
    RETURNING id, password_hash, totp_secret, totp_last_step
  `

  decoy ??= hashPassword("no account has this password");
  const passwordOk = await verifyPassword(password, user?.password_hash ?? (await decoy));
  if (!user) return { ok: false, userId: null };

  const lastStep = user.totp_last_step === null ? null : Number(user.totp_last_step);
  const step = user.totp_secret ? verifyTotp(user.totp_secret, code, now, lastStep) : null;
  if (!passwordOk || step === null) return { ok: false, userId: user.id };

  // The condition makes a code single use even when two requests race.
  const used = await sql`
    UPDATE staff_users
    SET totp_last_step = ${step}, failed_logins = 0, locked_until = NULL
    WHERE id = ${user.id} AND (totp_last_step IS NULL OR totp_last_step < ${step})
    RETURNING id
  `
  return used.length > 0 ? { ok: true, userId: user.id } : { ok: false, userId: user.id };
}
