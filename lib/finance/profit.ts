// Pure monthly Profit & Product-Line breakdown calculation (FN3; D10 FIFO COGS, D11 cash-collected basis).
// Zero Next.js or database imports.
import { colomboDate, type Parsed } from "../input.ts";
import { type Cents } from "../money.ts";

export const PRODUCT_LINES = ["software", "mobile", "hardware", "yearly_fees", "other"] as const;
export type ProductLine = (typeof PRODUCT_LINES)[number];

export const PRODUCT_LINE_LABELS: Record<ProductLine, string> = {
  software: "Desktop Software",
  mobile: "Mobile POS",
  hardware: "Hardware",
  yearly_fees: "Yearly Fees",
  other: "Other",
};

export type InvoiceLineAllocationInput = {
  description: string;
  unitPriceCents: Cents;
  quantity: number;
  /** Optional explicit catalog kind override (`hardware` / `software`) when matched against catalog items. */
  catalogKind?: "hardware" | "software" | null;
};

export type InvoiceCashInput = {
  invoiceId: string;
  collectedCents: Cents;
  lines: readonly InvoiceLineAllocationInput[];
};

export type LicenceChargeCashInput = {
  chargeKind: "instalment" | "yearly_fee" | "one_time";
  amountCents: Cents;
};

export type HardwareFifoCogsInput = {
  itemId: string;
  costCents: Cents;
};

export type ApprovedExpenseInput = {
  categoryName: string;
  amountCents: Cents;
};

export type ReceivablesSnapshot = {
  unpaidInvoicesCents: Cents;
  unpaidChargesCents: Cents;
};

export type ProductLineProfit = {
  line: ProductLine;
  label: string;
  revenueCents: Cents;
  cogsCents: Cents;
  grossProfitCents: Cents;
};

export type MonthlyProfitReport = {
  month: string;
  byLine: ProductLineProfit[];
  totalRevenueCents: Cents;
  totalCogsCents: Cents;
  grossProfitCents: Cents;
  operatingExpensesCents: Cents;
  expensesByCategory: { categoryName: string; amountCents: Cents }[];
  netProfitCents: Cents;
  receivables: {
    unpaidInvoicesCents: Cents;
    unpaidChargesCents: Cents;
    totalReceivablesCents: Cents;
  };
};

const ZERO = BigInt(0);

/** Validates `YYYY-MM` or defaults to the current Sri Lanka month. */
export function parseProfitMonth(raw: string | null | undefined, now: Date): Parsed<string> {
  if (!raw || raw.trim() === "") {
    return { ok: true, value: colomboDate(now).slice(0, 7) };
  }
  const text = raw.trim();
  const match = /^(20\d\d)-(0[1-9]|1[0-2])$/.exec(text);
  if (!match) {
    return { ok: false, reason: "Month must be formatted as YYYY-MM, such as 2026-12" };
  }
  return { ok: true, value: text };
}

/** Returns `[startDate, nextMonthStartDate)` YYYY-MM-DD bounds for SQL month filtering. */
export function monthDateRange(month: string): { startDate: string; nextMonthStartDate: string } {
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const nextYear = m === 12 ? year + 1 : year;
  const nextMonth = m === 12 ? 1 : m + 1;
  return {
    startDate: `${month}-01`,
    nextMonthStartDate: `${nextYear}-${String(nextMonth).padStart(2, "0")}-01`,
  };
}

/** Classifies an invoice line item description into its reporting product line. */
export function classifyInvoiceLineProduct(
  description: string,
  catalogKind?: "hardware" | "software" | null,
): ProductLine {
  const lower = description.toLowerCase();
  if (/(yearly|annual)\s*(fee|renewal|charge|subscription)/.test(lower)) {
    return "yearly_fees";
  }
  if (lower.includes("mobile pos") || (lower.includes("mobile") && !lower.includes("printer"))) {
    return "mobile";
  }
  if (catalogKind === "hardware") return "hardware";
  if (
    /(printer|scanner|cash drawer|scale|touch machine|full set pc|xprinter|abd\d+|barcode|\(new\)|\(used\))/.test(
      lower,
    )
  ) {
    return "hardware";
  }
  if (
    catalogKind === "software" ||
    /(kodernet pos|pos basic|pro offline|pro online|pro max|licence|license|instalment)/.test(lower)
  ) {
    return "software";
  }
  return "other";
}

/**
 * Splits `collectedCents` across product lines proportional to line amounts.
 * Remainder cents are distributed across lines so `sum(out.values()) === collectedCents` strictly.
 */
export function allocateInvoiceCashToLines(
  collectedCents: Cents,
  lines: readonly InvoiceLineAllocationInput[],
): Record<ProductLine, Cents> {
  const totals: Record<ProductLine, Cents> = {
    software: ZERO,
    mobile: ZERO,
    hardware: ZERO,
    yearly_fees: ZERO,
    other: ZERO,
  };
  if (collectedCents <= ZERO) return totals;

  if (lines.length === 0) {
    totals.other = collectedCents;
    return totals;
  }

  let invoiceSum = ZERO;
  const lineTotals: { line: ProductLine; amount: Cents }[] = [];
  for (const item of lines) {
    const lineAmount = item.unitPriceCents * BigInt(item.quantity);
    if (lineAmount <= ZERO) continue;
    invoiceSum += lineAmount;
    lineTotals.push({
      line: classifyInvoiceLineProduct(item.description, item.catalogKind),
      amount: lineAmount,
    });
  }

  if (invoiceSum <= ZERO) {
    totals.other = collectedCents;
    return totals;
  }

  let distributed = ZERO;
  const remainders: { line: ProductLine; rem: Cents }[] = [];
  for (const entry of lineTotals) {
    const numerator = collectedCents * entry.amount;
    const share = numerator / invoiceSum;
    const rem = numerator % invoiceSum;
    totals[entry.line] += share;
    distributed += share;
    remainders.push({ line: entry.line, rem });
  }

  let leftover = collectedCents - distributed;
  remainders.sort((a, b) => (a.rem > b.rem ? -1 : a.rem < b.rem ? 1 : 0));
  for (let i = 0; i < remainders.length && leftover > ZERO; i += 1) {
    totals[remainders[i].line] += BigInt(1);
    leftover -= BigInt(1);
  }

  return totals;
}

/**
 * Pure monthly profit report (FN3):
 * - Revenue is cash-collected basis (`invoice_payments` + paid `license_charges`, D11).
 * - Hardware COGS is FIFO batch cost from outbound `'sale'` stock movements (D10).
 * - Operating expenses include only `'approved'` expenses in `month`.
 * - Receivables (`unpaidInvoicesCents`, `unpaidChargesCents`) are tracked separately (D11).
 */
export function calculateMonthlyProfit(input: {
  month: string;
  invoiceCollections: readonly InvoiceCashInput[];
  paidCharges: readonly LicenceChargeCashInput[];
  hardwareSalesCogs: readonly HardwareFifoCogsInput[];
  approvedExpenses: readonly ApprovedExpenseInput[];
  receivables: ReceivablesSnapshot;
}): MonthlyProfitReport {
  const revenueByLine: Record<ProductLine, Cents> = {
    software: ZERO,
    mobile: ZERO,
    hardware: ZERO,
    yearly_fees: ZERO,
    other: ZERO,
  };
  const cogsByLine: Record<ProductLine, Cents> = {
    software: ZERO,
    mobile: ZERO,
    hardware: ZERO,
    yearly_fees: ZERO,
    other: ZERO,
  };

  for (const inv of input.invoiceCollections) {
    if (inv.collectedCents <= ZERO) continue;
    const allocated = allocateInvoiceCashToLines(inv.collectedCents, inv.lines);
    for (const line of PRODUCT_LINES) {
      revenueByLine[line] += allocated[line];
    }
  }

  for (const ch of input.paidCharges) {
    if (ch.amountCents <= ZERO) continue;
    if (ch.chargeKind === "yearly_fee") {
      revenueByLine.yearly_fees += ch.amountCents;
    } else {
      revenueByLine.software += ch.amountCents;
    }
  }

  for (const cogs of input.hardwareSalesCogs) {
    if (cogs.costCents > ZERO) {
      cogsByLine.hardware += cogs.costCents;
    }
  }

  const byLine: ProductLineProfit[] = PRODUCT_LINES.map((line) => {
    const rev = revenueByLine[line];
    const cogs = cogsByLine[line];
    return {
      line,
      label: PRODUCT_LINE_LABELS[line],
      revenueCents: rev,
      cogsCents: cogs,
      grossProfitCents: rev - cogs,
    };
  });

  let totalRevenueCents = ZERO;
  let totalCogsCents = ZERO;
  for (const row of byLine) {
    totalRevenueCents += row.revenueCents;
    totalCogsCents += row.cogsCents;
  }
  const grossProfitCents = totalRevenueCents - totalCogsCents;

  const catTotals = new Map<string, Cents>();
  let operatingExpensesCents = ZERO;
  for (const exp of input.approvedExpenses) {
    if (exp.amountCents <= ZERO) continue;
    operatingExpensesCents += exp.amountCents;
    catTotals.set(exp.categoryName, (catTotals.get(exp.categoryName) ?? ZERO) + exp.amountCents);
  }

  const expensesByCategory = Array.from(catTotals.entries())
    .map(([categoryName, amountCents]) => ({ categoryName, amountCents }))
    .sort((a, b) => (a.amountCents > b.amountCents ? -1 : a.amountCents < b.amountCents ? 1 : 0));

  const netProfitCents = grossProfitCents - operatingExpensesCents;
  const unpaidInvoicesCents = input.receivables.unpaidInvoicesCents > ZERO ? input.receivables.unpaidInvoicesCents : ZERO;
  const unpaidChargesCents = input.receivables.unpaidChargesCents > ZERO ? input.receivables.unpaidChargesCents : ZERO;

  return {
    month: input.month,
    byLine,
    totalRevenueCents,
    totalCogsCents,
    grossProfitCents,
    operatingExpensesCents,
    expensesByCategory,
    netProfitCents,
    receivables: {
      unpaidInvoicesCents,
      unpaidChargesCents,
      totalReceivablesCents: unpaidInvoicesCents + unpaidChargesCents,
    },
  };
}
