// Loads monthly cash collections, FIFO COGS, approved expenses, and receivables for FN3/FN4.
import {
  calculateMonthlyProfit,
  monthDateRange,
  type ApprovedExpenseInput,
  type HardwareFifoCogsInput,
  type InvoiceCashInput,
  type LicenceChargeCashInput,
  type ProductLine,
} from "../finance/profit.ts";
import { fromDbNumeric, toDbNumeric } from "../money.ts";
import type { QueryClient } from "./transaction.ts";

export type ProfitApiReport = {
  month: string;
  byLine: {
    line: ProductLine;
    label: string;
    revenue: string;
    cogs: string;
    grossProfit: string;
  }[];
  totalRevenue: string;
  totalCogs: string;
  grossProfit: string;
  operatingExpenses: string;
  expensesByCategory: { categoryName: string; amount: string }[];
  netProfit: string;
  receivables: {
    unpaidInvoices: string;
    unpaidCharges: string;
    totalReceivables: string;
  };
};

/** Computes exact monthly Profit by product line from live tables using FN3 (`calculateMonthlyProfit`). */
export async function loadMonthlyProfitReport(
  client: QueryClient,
  month: string,
): Promise<ProfitApiReport> {
  const { startDate, nextMonthStartDate } = monthDateRange(month);

  const [invPayRes, chargesRes, cogsRes, expRes, invRecRes, chRecRes, catRes] = await Promise.all([
    client.query(
      `SELECT ip.invoice_id, SUM(ip.amount)::numeric(14,2) AS collected
       FROM invoice_payments ip
       JOIN invoices i ON i.id = ip.invoice_id
       WHERE ip.reversed_at IS NULL
         AND i.voided_at IS NULL
         AND ip.paid_on >= $1::date
         AND ip.paid_on < $2::date
       GROUP BY ip.invoice_id`,
      [startDate, nextMonthStartDate],
    ),
    client.query(
      `SELECT charge_kind, amount
       FROM license_charges
       WHERE paid_at IS NOT NULL
         AND (paid_at AT TIME ZONE 'Asia/Colombo')::date >= $1::date
         AND (paid_at AT TIME ZONE 'Asia/Colombo')::date < $2::date`,
      [startDate, nextMonthStartDate],
    ),
    client.query(
      `SELECT item_id, total_cost
       FROM stock_movements
       WHERE kind = 'sale'
         AND moved_on >= $1::date
         AND moved_on < $2::date`,
      [startDate, nextMonthStartDate],
    ),
    client.query(
      `SELECT ec.name AS category_name, e.amount
       FROM expenses e
       JOIN expense_categories ec ON ec.id = e.category_id
       WHERE e.status = 'approved'
         AND e.spent_on >= $1::date
         AND e.spent_on < $2::date`,
      [startDate, nextMonthStartDate],
    ),
    client.query(
      `SELECT COALESCE(SUM(GREATEST(0, total - paid)), 0)::numeric(14,2) AS unpaid_invoices
       FROM (
         SELECT
           (SELECT COALESCE(SUM(l.unit_price * l.quantity), 0) FROM invoice_lines l WHERE l.invoice_id = i.id) - i.discount_amount AS total,
           (SELECT COALESCE(SUM(p.amount), 0) FROM invoice_payments p WHERE p.invoice_id = i.id AND p.reversed_at IS NULL) AS paid
         FROM invoices i
         WHERE i.voided_at IS NULL
       ) sub`,
    ),
    client.query(
      `SELECT COALESCE(SUM(c.amount), 0)::numeric(14,2) AS unpaid_charges
       FROM license_charges c
       JOIN licenses l ON l.id = c.license_id
       WHERE l.is_active = true AND c.paid_at IS NULL`,
    ),
    client.query("SELECT name, kind FROM catalog_items"),
  ]);

  const kindByName = new Map<string, "hardware" | "software">();
  for (const row of catRes.rows as { name: string; kind: "hardware" | "software" }[]) {
    kindByName.set(row.name.trim().toLowerCase(), row.kind);
  }

  const paidInvoices = invPayRes.rows as { invoice_id: string; collected: string }[];
  const linesByInvoice = new Map<
    string,
    { description: string; unitPriceCents: bigint; quantity: number; catalogKind?: "hardware" | "software" | null }[]
  >();

  if (paidInvoices.length > 0) {
    const invIds = paidInvoices.map((r) => r.invoice_id);
    const linesRes = await client.query(
      `SELECT invoice_id, description, unit_price, quantity
       FROM invoice_lines
       WHERE invoice_id = ANY($1::text[])
       ORDER BY line_no ASC`,
      [invIds],
    );
    for (const row of linesRes.rows as {
      invoice_id: string;
      description: string;
      unit_price: string;
      quantity: number;
    }[]) {
      const normalized = row.description.trim().toLowerCase();
      const catalogKind =
        kindByName.get(normalized) ??
        kindByName.get(normalized.replace(/\s*\((?:new|used)\)$/i, "")) ??
        null;
      const arr = linesByInvoice.get(row.invoice_id) ?? [];
      arr.push({
        description: row.description,
        unitPriceCents: fromDbNumeric(row.unit_price),
        quantity: row.quantity,
        catalogKind,
      });
      linesByInvoice.set(row.invoice_id, arr);
    }
  }

  const invoiceCollections: InvoiceCashInput[] = paidInvoices.map((r) => ({
    invoiceId: r.invoice_id,
    collectedCents: fromDbNumeric(r.collected),
    lines: linesByInvoice.get(r.invoice_id) ?? [],
  }));

  const paidCharges: LicenceChargeCashInput[] = (
    chargesRes.rows as { charge_kind: "instalment" | "yearly_fee" | "one_time"; amount: string }[]
  ).map((r) => ({
    chargeKind: r.charge_kind,
    amountCents: fromDbNumeric(r.amount),
  }));

  const hardwareSalesCogs: HardwareFifoCogsInput[] = (
    cogsRes.rows as { item_id: string; total_cost: string }[]
  ).map((r) => ({
    itemId: r.item_id,
    costCents: fromDbNumeric(r.total_cost),
  }));

  const approvedExpenses: ApprovedExpenseInput[] = (
    expRes.rows as { category_name: string; amount: string }[]
  ).map((r) => ({
    categoryName: r.category_name,
    amountCents: fromDbNumeric(r.amount),
  }));

  const unpaidInvoicesCents = fromDbNumeric(
    String((invRecRes.rows[0] as { unpaid_invoices?: string } | undefined)?.unpaid_invoices ?? "0"),
  );
  const unpaidChargesCents = fromDbNumeric(
    String((chRecRes.rows[0] as { unpaid_charges?: string } | undefined)?.unpaid_charges ?? "0"),
  );

  const report = calculateMonthlyProfit({
    month,
    invoiceCollections,
    paidCharges,
    hardwareSalesCogs,
    approvedExpenses,
    receivables: { unpaidInvoicesCents, unpaidChargesCents },
  });

  return {
    month: report.month,
    byLine: report.byLine.map((row) => ({
      line: row.line,
      label: row.label,
      revenue: toDbNumeric(row.revenueCents),
      cogs: toDbNumeric(row.cogsCents),
      grossProfit: toDbNumeric(row.grossProfitCents),
    })),
    totalRevenue: toDbNumeric(report.totalRevenueCents),
    totalCogs: toDbNumeric(report.totalCogsCents),
    grossProfit: toDbNumeric(report.grossProfitCents),
    operatingExpenses: toDbNumeric(report.operatingExpensesCents),
    expensesByCategory: report.expensesByCategory.map((c) => ({
      categoryName: c.categoryName,
      amount: toDbNumeric(c.amountCents),
    })),
    netProfit: toDbNumeric(report.netProfitCents),
    receivables: {
      unpaidInvoices: toDbNumeric(report.receivables.unpaidInvoicesCents),
      unpaidCharges: toDbNumeric(report.receivables.unpaidChargesCents),
      totalReceivables: toDbNumeric(report.receivables.totalReceivablesCents),
    },
  };
}
