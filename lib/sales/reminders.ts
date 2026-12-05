// Pure reminder window & message formatting rules for licence charges (S3; D3, D5, D13).
// Zero framework or database imports.
import type { Parsed } from "../input.ts";
import { DAY_MS, chargeStateAt, lockTime, type ScheduledCharge } from "../licensing/schedule.ts";
import { formatRs, fromDbNumeric } from "../money.ts";
import type { DeliveryMode } from "../comms/messaging.ts";

export const DEFAULT_BEFORE_DUE_DAYS = 3;

export type ReminderStage = "before_due" | "warning_week";

export interface ChargeForReminder extends ScheduledCharge {
  id: string;
  licenseId: number;
  keyPreview: string;
  customerName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  chargeKind: "instalment" | "yearly_fee" | "one_time";
  instalmentNo: number | null;
  amount: string;
}

export interface ReminderCandidate {
  charge: ChargeForReminder;
  stage: ReminderStage;
  lockAt: Date;
}

export function parseRunRemindersRequest(body: unknown): Parsed<{
  beforeDueDays: number;
  mode: DeliveryMode;
  retryFailed: boolean;
  licenseId?: number;
}> {
  const rec = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const rawDays = rec.beforeDueDays ?? DEFAULT_BEFORE_DUE_DAYS;
  if (typeof rawDays !== "number" || !Number.isInteger(rawDays) || rawDays < 1 || rawDays > 14) {
    return { ok: false, reason: "beforeDueDays must be a whole number from 1 to 14" };
  }
  const rawMode = rec.mode ?? "api";
  if (rawMode !== "api" && rawMode !== "manual") {
    return { ok: false, reason: 'mode must be "api" or "manual"' };
  }
  const retryFailed = rec.retryFailed === true;

  let licenseId: number | undefined;
  if (rec.licenseId !== undefined && rec.licenseId !== null) {
    if (typeof rec.licenseId !== "number" || !Number.isInteger(rec.licenseId) || rec.licenseId < 1) {
      return { ok: false, reason: "licenseId must be a positive integer" };
    }
    licenseId = rec.licenseId;
  }

  return { ok: true, value: { beforeDueDays: rawDays, mode: rawMode, retryFailed, licenseId } };
}

/** Determines whether an unpaid charge currently qualifies for `'before_due'` or `'warning_week'`. */
export function evaluateReminderStage(
  charge: ScheduledCharge,
  now: Date,
  beforeDueDays: number = DEFAULT_BEFORE_DUE_DAYS,
): ReminderStage | null {
  const state = chargeStateAt(charge, now);
  if (state.status === "paid" || state.status === "locked") return null;
  if (state.status === "warning") return "warning_week";

  // state.status === "upcoming": within [0 .. beforeDueDays] days before due date
  const msUntilDue = charge.dueAt.getTime() - now.getTime();
  if (msUntilDue > 0 && msUntilDue <= beforeDueDays * DAY_MS) {
    return "before_due";
  }
  return null;
}

/** Filters charges to those currently due for a `'before_due'` or `'warning_week'` reminder. */
export function selectReminderCandidates(
  charges: readonly ChargeForReminder[],
  now: Date,
  options?: { beforeDueDays?: number },
): ReminderCandidate[] {
  const beforeDueDays = options?.beforeDueDays ?? DEFAULT_BEFORE_DUE_DAYS;
  const out: ReminderCandidate[] = [];
  for (const charge of charges) {
    const stage = evaluateReminderStage(charge, now, beforeDueDays);
    if (stage) {
      out.push({ charge, stage, lockAt: lockTime(charge.dueAt) });
    }
  }
  return out;
}

function fmtColomboDay(date: Date): string {
  return date.toLocaleDateString("en-GB", {
    timeZone: "Asia/Colombo",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function describeCharge(kind: ChargeForReminder["chargeKind"], instalmentNo: number | null): string {
  if (kind === "instalment") return instalmentNo ? `instalment #${instalmentNo}` : "instalment";
  if (kind === "yearly_fee") return "annual fee";
  return "licence balance";
}

/** Builds the customer reminder subject + message text without exposing secrets or raw licence keys. */
export function buildChargeReminderMessage(candidate: ReminderCandidate): {
  subject: string;
  text: string;
} {
  const { charge, stage, lockAt } = candidate;
  const who = charge.customerName?.trim() || "Valued Customer";
  const label = describeCharge(charge.chargeKind, charge.instalmentNo);
  const amountText = formatRs(fromDbNumeric(charge.amount));
  const dueText = fmtColomboDay(charge.dueAt);

  if (stage === "before_due") {
    return {
      subject: `Kodernet POS payment due ${dueText} — ${amountText}`,
      text: `Hello ${who}, friendly reminder that your Kodernet POS ${label} (${amountText}) for licence ${charge.keyPreview} is due on ${dueText}. Please settle on time to keep your POS uninterrupted.`,
    };
  }

  const lockText = fmtColomboDay(lockAt);
  return {
    subject: `URGENT: Kodernet POS payment overdue — locks ${lockText}`,
    text: `Hello ${who}, your Kodernet POS ${label} (${amountText}) for licence ${charge.keyPreview} was due on ${dueText} and is now in its warning week. Please pay before ${lockText} to avoid automatic device lock.`,
  };
}
