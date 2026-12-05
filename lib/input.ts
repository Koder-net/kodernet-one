// Reads values that a person sent in a request. Pure module.
import { parseRupees, type Cents } from "./money.ts";

export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: string };

export function asRecord(body: unknown): Record<string, unknown> {
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
}

/** Required text of up to `max` characters, trimmed. */
export function readText(value: unknown, label: string, max: number): Parsed<string> {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "" || text.length > max) return { ok: false, reason: `${label} needs 1 to ${max} characters` };
  return { ok: true, value: text };
}

/** A rupee amount above zero, as text: a JSON number would already be a float. */
export function readAmount(value: unknown, label: string): Parsed<Cents> {
  if (typeof value !== "string") return { ok: false, reason: `${label} must be text, such as "15,000.00"` };
  const money = parseRupees(value);
  if (!money.ok) return { ok: false, reason: `${label}: ${money.reason}` };
  if (money.cents === BigInt(0)) return { ok: false, reason: `${label} must be above zero` };
  return { ok: true, value: money.cents };
}

/** A whole number of units, from 1 to 100,000. */
export function readQuantity(value: unknown, label: string): Parsed<number> {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 100_000) {
    return { ok: false, reason: `${label} must be a whole number from 1 to 100,000` };
  }
  return { ok: true, value };
}

/** A calendar date written as YYYY-MM-DD. */
export function readDate(value: unknown, label: string): Parsed<string> {
  const text = typeof value === "string" ? value : "";
  const time = /^20\d\d-\d\d-\d\d$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : NaN;
  // Date.parse accepts 30 February and moves it to March, so compare.
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== text) {
    return { ok: false, reason: `${label} must be a date such as 2026-12-31` };
  }
  return { ok: true, value: text };
}

/** The date in Sri Lanka at that moment, as YYYY-MM-DD. */
export function colomboDate(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(now);
}
