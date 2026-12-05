import assert from "node:assert/strict";
import { test } from "node:test";
import {
  centsPlotRatio,
  fmtCompactRs,
  fmtMoney,
  niceMaxCents,
  normalizeDbMoney,
  normalizeDbMoneyOrNull,
} from "../lib/format.ts";

test("fmtMoney reads DB numeric strings via fromDbNumeric and formats with formatRs", () => {
  assert.equal(fmtMoney("0"), "Rs. 0.00");
  assert.equal(fmtMoney("0.00"), "Rs. 0.00");
  assert.equal(fmtMoney("125000.5"), "Rs. 125,000.50");
  assert.equal(fmtMoney("999999999999.99"), "Rs. 999,999,999,999.99");
  assert.equal(fmtMoney(BigInt(1500075)), "Rs. 15,000.75");
  assert.equal(fmtMoney(null), "Rs. 0.00");
  assert.equal(fmtMoney(undefined), "Rs. 0.00");
});

test("fmtCompactRs formats chart axis labels from exact Cents", () => {
  assert.equal(fmtCompactRs(BigInt(0)), "0");
  assert.equal(fmtCompactRs(BigInt(50)), "0.50");
  assert.equal(fmtCompactRs(BigInt(200)), "2");
  assert.equal(fmtCompactRs(BigInt(250000)), "2.5k");
  assert.equal(fmtCompactRs(BigInt(5000000)), "50k");
  assert.equal(fmtCompactRs(BigInt(150000000)), "1.5M");
  assert.equal(fmtCompactRs(BigInt(1200000000)), "12M");
});

test("niceMaxCents and centsPlotRatio scale exact Cents without float drift", () => {
  assert.equal(niceMaxCents(BigInt(0)), BigInt(200));
  assert.equal(niceMaxCents(BigInt(3450000)), BigInt(5000000));
  assert.equal(niceMaxCents(BigInt(150000000)), BigInt(200000000));

  assert.equal(centsPlotRatio(BigInt(0), BigInt(5000000)), 0);
  assert.equal(centsPlotRatio(BigInt(2500000), BigInt(5000000)), 0.5);
  assert.equal(centsPlotRatio(BigInt(5000000), BigInt(5000000)), 1);
});

test("normalizeDbMoney and normalizeDbMoneyOrNull validate and format DB NUMERIC strings", () => {
  assert.equal(normalizeDbMoney("0"), "0.00");
  assert.equal(normalizeDbMoney("1234.5"), "1234.50");
  assert.equal(normalizeDbMoneyOrNull(null), null);
  assert.equal(normalizeDbMoneyOrNull("42.10"), "42.10");
  assert.throws(() => normalizeDbMoney("12.345"));
});
