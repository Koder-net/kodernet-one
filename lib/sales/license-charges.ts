// Licence charges and 12-month instalment plans (S2; D1, D2, D4, D6). Pure module.
import { asRecord, colomboDate, readAmount, readDate, readText, type Parsed } from "../input.ts";
import type { Cents } from "../money.ts";

/** Yearly renewal fee for Pro Online and Pro Max after year 1 (D1, D2). */
export const YEARLY_FEE_CENTS: Cents = BigInt(1_250_000);
export const INSTALMENT_MONTHS = 12;

export type ChargeKind = "instalment" | "yearly_fee" | "one_time";

export type PlannedInstalment = {
  instalmentNo: number;
  amountCents: Cents;
  dueAt: Date;
};

export type NewChargeRequest =
  | { mode: "instalment_plan"; totalCents: Cents; startDate: string; items: PlannedInstalment[] }
  | { mode: "yearly_fee" | "one_time"; amountCents: Cents; dueAt: Date };

export type PayChargeInput = {
  paidOn: string;
  paidAt: Date;
  accountId?: string;
};

/** Add calendar months to YYYY-MM-DD, clamping day-of-month to the target month's length. */
export function addMonthsColombo(dateStr: string, months: number): string {
  const [yText, mText, dText] = dateStr.split("-");
  const year = Number(yText);
  const month = Number(mText);
  const day = Number(dText);
  const totalMonths = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDays = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const targetDay = Math.min(day, maxDays);
  return `${targetYear}-${String(targetMonth).padStart(2, "0")}-${String(targetDay).padStart(2, "0")}`;
}

export function colomboMidnight(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00+05:30`);
}

/**
 * Fixed renewal due date from activation (D2, D6):
 * year 1 is included in Pro Online / Pro Max, so `yearNumber >= 2`.
 */
export function yearlyFeeDueDate(activatedAt: Date, yearNumber: number): Date {
  if (!Number.isInteger(yearNumber) || yearNumber < 2) {
    throw new Error("Yearly fee applies from year 2 onward");
  }
  const start = colomboDate(activatedAt);
  return colomboMidnight(addMonthsColombo(start, 12 * (yearNumber - 1)));
}

/** Split `totalCents` across `months` (default 12) monthly instalments in exact cents (D4, S2). */
export function buildInstalmentPlan(
  totalCents: Cents,
  startDate: string,
  months = INSTALMENT_MONTHS,
): PlannedInstalment[] {
  if (!Number.isInteger(months) || months < 1 || months > 60) {
    throw new Error("Instalment count must be between 1 and 60");
  }
  if (totalCents < BigInt(months)) {
    throw new Error("Total amount must be at least 1 cent per instalment");
  }
  const divisor = BigInt(months);
  const base = totalCents / divisor;
  const remainder = Number(totalCents % divisor);

  const items: PlannedInstalment[] = [];
  for (let i = 0; i < months; i++) {
    items.push({
      instalmentNo: i + 1,
      amountCents: i < remainder ? base + BigInt(1) : base,
      dueAt: colomboMidnight(addMonthsColombo(startDate, i)),
    });
  }
  return items;
}

export function parseNewChargeRequest(body: unknown, now: Date): Parsed<NewChargeRequest> {
  const input = asRecord(body);
  if (input.mode === "instalment_plan") {
    const total = readAmount(input.totalAmount, "The total amount");
    if (!total.ok) return total;
    const months = input.months === undefined ? INSTALMENT_MONTHS : input.months;
    if (typeof months !== "number" || !Number.isInteger(months) || months < 1 || months > 60) {
      return { ok: false, reason: "The instalment count must be a whole number from 1 to 60" };
    }
    if (total.value < BigInt(months)) {
      return { ok: false, reason: "The total amount must be at least 1 cent per instalment" };
    }
    const startDate = readDate(input.startDate ?? colomboDate(now), "The start date");
    if (!startDate.ok) return startDate;
    return {
      ok: true,
      value: {
        mode: "instalment_plan",
        totalCents: total.value,
        startDate: startDate.value,
        items: buildInstalmentPlan(total.value, startDate.value, months),
      },
    };
  }

  if (input.mode === "yearly_fee" || input.mode === "one_time") {
    const amount = readAmount(input.amount, "The amount");
    if (!amount.ok) return amount;
    const dueDate = readDate(input.dueDate, "The due date");
    if (!dueDate.ok) return dueDate;
    return {
      ok: true,
      value: {
        mode: input.mode,
        amountCents: amount.value,
        dueAt: colomboMidnight(dueDate.value),
      },
    };
  }

  return { ok: false, reason: 'The mode must be "instalment_plan", "yearly_fee" or "one_time"' };
}

export function parsePayCharge(body: unknown, now: Date): Parsed<PayChargeInput> {
  const input = asRecord(body);
  const today = colomboDate(now);
  const paidOn = readDate(input.paidOn ?? today, "The payment date");
  if (!paidOn.ok) return paidOn;
  if (paidOn.value > today) return { ok: false, reason: "The payment date is in the future" };

  // Keep today's exact instant when paid today, or Colombo midnight for a backdated entry.
  const paidAt = paidOn.value === today ? now : colomboMidnight(paidOn.value);

  if (input.accountId !== undefined) {
    const accountId = readText(input.accountId, "The account", 100);
    if (!accountId.ok) return accountId;
    return { ok: true, value: { paidOn: paidOn.value, paidAt, accountId: accountId.value } };
  }
  return { ok: true, value: { paidOn: paidOn.value, paidAt } };
}
