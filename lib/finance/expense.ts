// Expenses and their approval (FN1). Pure module.
import { asRecord, colomboDate, readAmount, readDate, readText, type Parsed } from "../input.ts";
import type { Cents } from "../money.ts";
import type { Actor } from "../staff.ts";

export type Expense = { categoryId: string; description: string; amountCents: Cents; spentOn: string };

/** A draft may be edited or approved. An approved expense may only be reversed. */
export type ExpenseChange =
  | { action: "edit"; expense: Expense }
  | { action: "approve"; accountId?: string }
  | { action: "reverse"; reason: string };

/** `spentOn` is today in Sri Lanka when the request leaves it out. */
export function parseExpense(body: unknown, now: Date): Parsed<Expense> {
  const input = asRecord(body);
  const categoryId = readText(input.categoryId, "The category", 100);
  if (!categoryId.ok) return categoryId;
  const description = readText(input.description, "The description", 500);
  if (!description.ok) return description;
  const amount = readAmount(input.amount, "The amount");
  if (!amount.ok) return amount;
  const today = colomboDate(now);
  const spentOn = readDate(input.spentOn ?? today, "The date spent");
  if (!spentOn.ok) return spentOn;
  if (spentOn.value > today) return { ok: false, reason: "The date spent is in the future" };
  return {
    ok: true,
    value: {
      categoryId: categoryId.value,
      description: description.value,
      amountCents: amount.value,
      spentOn: spentOn.value,
    },
  };
}

export function parseExpenseChange(body: unknown, now: Date): Parsed<ExpenseChange> {
  const input = asRecord(body);
  if (input.action === "approve") {
    if (input.accountId !== undefined) {
      const accountId = readText(input.accountId, "The account", 100);
      if (!accountId.ok) return accountId;
      return { ok: true, value: { action: "approve", accountId: accountId.value } };
    }
    return { ok: true, value: { action: "approve" } };
  }
  if (input.action === "reverse") {
    const reason = readText(input.reason, "The reason", 500);
    return reason.ok ? { ok: true, value: { action: "reverse", reason: reason.value } } : reason;
  }
  if (input.action === "edit") {
    const expense = parseExpense(body, now);
    return expense.ok ? { ok: true, value: { action: "edit", expense: expense.value } } : expense;
  }
  return { ok: false, reason: 'The action must be "edit", "approve" or "reverse"' };
}

/** Approving and reversing are held to owners and admins until Q12 is answered. */
export function mayApprove(actor: Actor): boolean {
  return actor.role !== "staff";
}
