// Money is an exact count of cents. Pure module: no framework or database imports.
// BigInt(100) is used instead of 100n because tsconfig targets ES2017.

export type Cents = bigint;

export type MoneyParseResult = { ok: true; cents: Cents } | { ok: false; reason: string };

const ZERO = BigInt(0);
const HUNDRED = BigInt(100);
// Largest value NUMERIC(14,2) can hold: 999,999,999,999.99
const MAX_CENTS = BigInt("99999999999999");

// Optional "Rs" or "Rs.", then plain digits or western thousands grouping, then up to 2 decimals.
const RUPEES = /^(?:rs\.?\s*)?([1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/i;
const DB_NUMERIC = /^(-)?(\d+)(?:\.(\d{1,2}))?$/;
const PERCENT = /^(\d+)(?:\.(\d{1,2}))?$/;

function toHundredths(whole: string, fraction: string | undefined): bigint {
  return BigInt(whole) * HUNDRED + BigInt((fraction ?? "").padEnd(2, "0"));
}

function splitCents(cents: Cents): { sign: string; whole: string; fraction: string } {
  const absolute = cents < ZERO ? -cents : cents;
  return {
    sign: cents < ZERO ? "-" : "",
    whole: (absolute / HUNDRED).toString(),
    fraction: (absolute % HUNDRED).toString().padStart(2, "0"),
  };
}

/** Reads an amount typed by a person, such as "Rs. 15,000" or "50,000.00". */
export function parseRupees(input: string): MoneyParseResult {
  const text = input.trim();
  if (text === "") return { ok: false, reason: "the amount is empty" };

  const match = RUPEES.exec(text);
  if (!match) return { ok: false, reason: `"${text}" is not a rupee amount` };

  const cents = toHundredths(match[1].replace(/,/g, ""), match[2]);
  if (cents > MAX_CENTS) return { ok: false, reason: `"${text}" is too large` };
  return { ok: true, cents };
}

/** Reads a NUMERIC value as the database driver returns it. */
export function fromDbNumeric(value: string): Cents {
  const match = typeof value === "string" ? DB_NUMERIC.exec(value) : null;
  if (!match) throw new Error("Expected a NUMERIC string with up to 2 decimal places");

  const cents = toHundredths(match[2], match[3]);
  return match[1] ? -cents : cents;
}

/** Writes an amount in the form a NUMERIC(14,2) parameter takes. */
export function toDbNumeric(cents: Cents): string {
  const { sign, whole, fraction } = splitCents(cents);
  return `${sign}${whole}.${fraction}`;
}

export function formatRs(cents: Cents): string {
  const { sign, whole, fraction } = splitCents(cents);
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}Rs. ${grouped}.${fraction}`;
}

/**
 * Returns `percent` per cent of an amount, rounded half away from zero.
 * The percent is a string ("18", "2.5") so that it never passes through a float.
 */
export function percentOf(amount: Cents, percent: string): Cents {
  const match = typeof percent === "string" ? PERCENT.exec(percent) : null;
  if (!match) throw new Error("Expected a percent such as \"18\" or \"2.5\"");

  const scale = HUNDRED * HUNDRED;
  const product = amount * toHundredths(match[1], match[2]);
  const absolute = product < ZERO ? -product : product;
  const roundUp = (absolute % scale) * BigInt(2) >= scale;
  const rounded = absolute / scale + (roundUp ? BigInt(1) : ZERO);
  return product < ZERO ? -rounded : rounded;
}

/** Cost plus a markup. Never applied automatically (D9, proposed). */
export function applyMarkup(cost: Cents, markupPercent: string): Cents {
  return cost + percentOf(cost, markupPercent);
}
