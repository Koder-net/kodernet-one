// Pure payment schedule rules (D3, D5, L3). No framework or database imports.

export const DAY_MS = 24 * 60 * 60 * 1000;
export const WARNING_DAYS = 7;
export const WARNING_MS = WARNING_DAYS * DAY_MS;

export interface ScheduledCharge {
  id?: string;
  dueAt: Date;
  paidAt: Date | null;
}

export type ChargeStatus = "paid" | "upcoming" | "warning" | "locked";
export type LicenceScheduleStatus = "ok" | "warning" | "locked";

export interface ChargeEvaluation {
  status: ChargeStatus;
  warningAt: Date;
  lockAt: Date;
}

export interface ScheduleEvaluation {
  status: LicenceScheduleStatus;
  /** Earliest unpaid charge driving warning or lock state, or null when ok. */
  blockingCharge: ScheduledCharge | null;
  warningAt: Date | null;
  lockAt: Date | null;
  /** Whole days remaining in the warning week (1..7) when warning, 0 when locked, else null. */
  graceDaysRemaining: number | null;
}

/** Warning starts on the charge's due date (D5). */
export function warningStart(dueAt: Date): Date {
  return new Date(dueAt.getTime());
}

/** The device locks one week (7 days) after the due date if still unpaid (D5). */
export function lockTime(dueAt: Date): Date {
  return new Date(dueAt.getTime() + WARNING_MS);
}

/** Evaluate a single charge at `now`. */
export function chargeStateAt(charge: ScheduledCharge, now: Date): ChargeEvaluation {
  const warningAt = warningStart(charge.dueAt);
  const lockAt = lockTime(charge.dueAt);

  if (charge.paidAt !== null && charge.paidAt.getTime() <= now.getTime()) {
    return { status: "paid", warningAt, lockAt };
  }

  const nowMs = now.getTime();
  if (nowMs < warningAt.getTime()) {
    return { status: "upcoming", warningAt, lockAt };
  }
  if (nowMs < lockAt.getTime()) {
    return { status: "warning", warningAt, lockAt };
  }
  return { status: "locked", warningAt, lockAt };
}

/**
 * Evaluate overall licence payment state across every charge (D3).
 * Any unpaid past-grace charge locks the device; otherwise the earliest
 * charge currently in its warning week shows warnings.
 */
export function scheduleStateAt(charges: readonly ScheduledCharge[], now: Date): ScheduleEvaluation {
  let earliestLocked: { charge: ScheduledCharge; eval: ChargeEvaluation } | null = null;
  let earliestWarning: { charge: ScheduledCharge; eval: ChargeEvaluation } | null = null;

  for (const charge of charges) {
    const evaluated = chargeStateAt(charge, now);
    if (evaluated.status === "locked") {
      if (!earliestLocked || evaluated.lockAt.getTime() < earliestLocked.eval.lockAt.getTime()) {
        earliestLocked = { charge, eval: evaluated };
      }
    } else if (evaluated.status === "warning") {
      if (!earliestWarning || evaluated.warningAt.getTime() < earliestWarning.eval.warningAt.getTime()) {
        earliestWarning = { charge, eval: evaluated };
      }
    }
  }

  if (earliestLocked) {
    return {
      status: "locked",
      blockingCharge: earliestLocked.charge,
      warningAt: earliestLocked.eval.warningAt,
      lockAt: earliestLocked.eval.lockAt,
      graceDaysRemaining: 0,
    };
  }

  if (earliestWarning) {
    const remainingMs = earliestWarning.eval.lockAt.getTime() - now.getTime();
    return {
      status: "warning",
      blockingCharge: earliestWarning.charge,
      warningAt: earliestWarning.eval.warningAt,
      lockAt: earliestWarning.eval.lockAt,
      graceDaysRemaining: Math.max(1, Math.ceil(remainingMs / DAY_MS)),
    };
  }

  return {
    status: "ok",
    blockingCharge: null,
    warningAt: null,
    lockAt: null,
    graceDaysRemaining: null,
  };
}
