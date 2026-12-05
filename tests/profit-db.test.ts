// FN4: Monthly Profit API & DB report loader wired cleanly to FN3 calculation.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadMonthlyProfitReport } from "../lib/db/profit.ts";
import type { QueryClient } from "../lib/db/transaction.ts";

test("loadMonthlyProfitReport aggregates live DB rows through FN3 cash-basis & FIFO COGS rules", async () => {
  const client: QueryClient = {
    async query(text) {
      if (text.includes("AS unpaid_invoices")) {
        return { rows: [{ unpaid_invoices: "15000.00" }] };
      }
      if (text.includes("FROM invoice_payments ip")) {
        return { rows: [{ invoice_id: "inv-1", collected: "25000.00" }] };
      }
      if (text.includes("FROM invoice_lines")) {
        return {
          rows: [
            {
              invoice_id: "inv-1",
              description: "Xprinter 80T Thermal Receipt Printer (new)",
              unit_price: "25000.00",
              quantity: 1,
            },
          ],
        };
      }
      if (text.includes("FROM license_charges") && text.includes("charge_kind")) {
        return {
          rows: [
            { charge_kind: "instalment", amount: "7708.34" },
            { charge_kind: "yearly_fee", amount: "12500.00" },
          ],
        };
      }
      if (text.includes("FROM stock_movements")) {
        return { rows: [{ item_id: "hw-1", total_cost: "18000.00" }] };
      }
      if (text.includes("FROM expenses e")) {
        return { rows: [{ category_name: "Internet", amount: "5000.00" }] };
      }
      if (text.includes("AS unpaid_charges")) {
        return { rows: [{ unpaid_charges: "7708.33" }] };
      }
      if (text.includes("FROM catalog_items")) {
        return { rows: [{ name: "Xprinter 80T Thermal Receipt Printer", kind: "hardware" }] };
      }
      return { rows: [] };
    },
  };

  const report = await loadMonthlyProfitReport(client, "2026-12");
  assert.equal(report.month, "2026-12");
  assert.equal(report.totalRevenue, "45208.34"); // 25000 + 7708.34 + 12500
  assert.equal(report.totalCogs, "18000.00");
  assert.equal(report.grossProfit, "27208.34");
  assert.equal(report.operatingExpenses, "5000.00");
  assert.equal(report.netProfit, "22208.34");
  assert.equal(report.receivables.unpaidInvoices, "15000.00");
  assert.equal(report.receivables.unpaidCharges, "7708.33");
  assert.equal(report.receivables.totalReceivables, "22708.33");

  const hw = report.byLine.find((r) => r.line === "hardware")!;
  assert.equal(hw.revenue, "25000.00");
  assert.equal(hw.cogs, "18000.00");
  assert.equal(hw.grossProfit, "7000.00");
});
