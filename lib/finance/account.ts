// Money accounts and their transactions (FN2). Pure module.
import { asRecord, colomboDate, readAmount, readDate, readText, type Parsed } from "../input.ts";
import type { Cents } from "../money.ts";

/** `amountCents` is signed: above zero is money in, below zero is money out. */
export type NewTransaction = { amountCents: Cents; description: string; occurredOn: string };

/** `occurredOn` is today in Sri Lanka when the request leaves it out. */
export function parseTransaction(body: unknown, now: Date): Parsed<NewTransaction> {
  const input = asRecord(body);
  // The direction is separate, so a mistyped minus sign cannot turn income into spending.
  if (input.direction !== "in" && input.direction !== "out") {
    return { ok: false, reason: 'The direction must be "in" or "out"' };
  }
  const amount = readAmount(input.amount, "The amount");
  if (!amount.ok) return amount;
  const description = readText(input.description, "The description", 500);
  if (!description.ok) return description;
  const today = colomboDate(now);
  const occurredOn = readDate(input.occurredOn ?? today, "The date");
  if (!occurredOn.ok) return occurredOn;
  if (occurredOn.value > today) return { ok: false, reason: "The date is in the future" };
  return {
    ok: true,
    value: {
      amountCents: input.direction === "in" ? amount.value : -amount.value,
      description: description.value,
      occurredOn: occurredOn.value,
    },
  };
}
