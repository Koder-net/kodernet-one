import assert from "node:assert/strict";
import { test } from "node:test";
import {
  centsPlotRatio,
  fmtColombo,
  fmtCompactRs,
  fmtDate,
  fmtDateTime,
  fmtMoney,
  fmtShortDay,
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

test("fmtDate, fmtDateTime, fmtShortDay, and fmtColombo format dates in Asia/Colombo", () => {
  // 19:00 UTC is 00:30 the next day in Asia/Colombo (UTC+05:30).
  const rollsIntoNextColomboDay = "2026-12-05T19:00:00.000Z";
  assert.equal(fmtDate(rollsIntoNextColomboDay), "06 Dec 2026");
  assert.equal(fmtShortDay(rollsIntoNextColomboDay), "06 Dec");
  assert.equal(fmtDateTime(rollsIntoNextColomboDay), "06 Dec 2026, 00:30");
  assert.equal(fmtColombo(rollsIntoNextColomboDay), "06 Dec 2026, 00:30");

  // 18:29 UTC is 23:59 on the same day in Asia/Colombo.
  const sameColomboDay = "2026-12-05T18:29:00.000Z";
  assert.equal(fmtDate(sameColomboDay), "05 Dec 2026");
  assert.equal(fmtDateTime(sameColomboDay), "05 Dec 2026, 23:59");

  assert.equal(fmtDate(null), "—");
  assert.equal(fmtDateTime(undefined), "—");
  assert.equal(fmtShortDay(""), "—");
  assert.equal(fmtDate("not-a-date"), "—");
});
