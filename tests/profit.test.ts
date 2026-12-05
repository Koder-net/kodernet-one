// FN3: Pure monthly Profit by product line with D10 FIFO COGS and D11 cash-collected revenue.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  allocateInvoiceCashToLines,
  calculateMonthlyProfit,
  classifyInvoiceLineProduct,
  monthDateRange,
  parseProfitMonth,
} from "../lib/finance/profit.ts";

test("parseProfitMonth and monthDateRange validate YYYY-MM and year boundaries", () => {
  const now = new Date("2026-12-05T10:00:00Z");
  assert.deepEqual(parseProfitMonth(undefined, now), { ok: true, value: "2026-12" });
  assert.deepEqual(parseProfitMonth("2026-04", now), { ok: true, value: "2026-04" });
  assert.equal(parseProfitMonth("2026-13", now).ok, false);
  assert.equal(parseProfitMonth("12-2026", now).ok, false);

  assert.deepEqual(monthDateRange("2026-12"), {
    startDate: "2026-12-01",
    nextMonthStartDate: "2027-01-01",
  });
});

test("classifyInvoiceLineProduct and proportional cash allocation preserve exact cents", () => {
  assert.equal(classifyInvoiceLineProduct("Kodernet POS Pro Online"), "software");
  assert.equal(classifyInvoiceLineProduct("Kodernet POS Mobile"), "mobile");
  assert.equal(classifyInvoiceLineProduct("Mobile 2-in-1 Receipt and Sticker Printer"), "hardware");
  assert.equal(classifyInvoiceLineProduct("Xprinter 80T Thermal Receipt Printer"), "hardware");
  assert.equal(classifyInvoiceLineProduct("Pro Online Yearly Fee"), "yearly_fees");

  // 100.00 collected against a 300.00 invoice (100 Software + 200 Hardware) -> 33.33 / 66.67 (sum = 100.00 exact)
  const split = allocateInvoiceCashToLines(BigInt(10_000), [
    { description: "Kodernet POS Basic", unitPriceCents: BigInt(10_000), quantity: 1 },
    { description: "Cash Drawer", unitPriceCents: BigInt(20_000), quantity: 1 },
  ]);
  assert.equal(split.software, BigInt(3_333));
  assert.equal(split.hardware, BigInt(6_667));
  assert.equal(split.software + split.hardware, BigInt(10_000));
});

test("calculateMonthlyProfit uses D11 cash basis, D10 FIFO COGS, and separates receivables", () => {
  const report = calculateMonthlyProfit({
    month: "2026-12",
    invoiceCollections: [
      {
        invoiceId: "inv-1",
        collectedCents: BigInt(9_250_000), // Rs. 92,500.00
        lines: [{ description: "Kodernet POS Pro Online", unitPriceCents: BigInt(9_250_000), quantity: 1 }],
      },
      {
        invoiceId: "inv-2",
        collectedCents: BigInt(2_500_000), // Rs. 25,000.00 partial payment on Rs. 40,000 invoice
        lines: [
          { description: "Kodernet POS Mobile", unitPriceCents: BigInt(1_500_000), quantity: 1 },
          { description: "Xprinter 80T Thermal Receipt Printer", unitPriceCents: BigInt(2_500_000), quantity: 1 },
        ],
      },
    ],
    paidCharges: [
      { chargeKind: "instalment", amountCents: BigInt(770_834) }, // Rs. 7,708.34
      { chargeKind: "yearly_fee", amountCents: BigInt(1_250_000) }, // Rs. 12,500.00
    ],
    hardwareSalesCogs: [
      { itemId: "printer-1", costCents: BigInt(1_800_000) }, // Rs. 18,000.00 FIFO cost
    ],
    approvedExpenses: [
      { categoryName: "Rent", amountCents: BigInt(2_000_000) }, // Rs. 20,000.00
      { categoryName: "Marketing", amountCents: BigInt(500_000) }, // Rs. 5,000.00
    ],
    receivables: {
      unpaidInvoicesCents: BigInt(1_500_000),
      unpaidChargesCents: BigInt(8_479_166),
    },
  });

  // inv-2 cash split: 15,000/40,000 = 3/8 of 25,000 = 9,375.00 mobile; 25,000/40,000 = 5/8 = 15,625.00 hardware
  const software = report.byLine.find((r) => r.line === "software")!;
  const mobile = report.byLine.find((r) => r.line === "mobile")!;
  const hardware = report.byLine.find((r) => r.line === "hardware")!;
  const yearly = report.byLine.find((r) => r.line === "yearly_fees")!;

  assert.equal(software.revenueCents, BigInt(10_020_834)); // 92,500 + 7,708.34
  assert.equal(mobile.revenueCents, BigInt(937_500)); // 9,375.00
  assert.equal(hardware.revenueCents, BigInt(1_562_500)); // 15,625.00
  assert.equal(hardware.cogsCents, BigInt(1_800_000)); // -18,000.00
  assert.equal(hardware.grossProfitCents, BigInt(-237_500)); // -2,375.00
  assert.equal(yearly.revenueCents, BigInt(1_250_000)); // 12,500.00

  // Total rev = 13,770,834; COGS = 1,800,000; Gross = 11,970,834; OpEx = 2,500,000; Net = 9,470,834
  assert.equal(report.totalRevenueCents, BigInt(13_770_834));
  assert.equal(report.totalCogsCents, BigInt(1_800_000));
  assert.equal(report.grossProfitCents, BigInt(11_970_834));
  assert.equal(report.operatingExpensesCents, BigInt(2_500_000));
  assert.equal(report.netProfitCents, BigInt(9_470_834));
  assert.equal(report.receivables.totalReceivablesCents, BigInt(9_979_166));
});
