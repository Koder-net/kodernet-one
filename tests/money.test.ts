import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyMarkup,
  formatRs,
  fromDbNumeric,
  parseRupees,
  percentOf,
  toDbNumeric,
} from "../lib/money.ts";

function cents(value: number | string): bigint {
  return BigInt(value);
}

test("parseRupees accepts every price style the sheet uses", () => {
  const cases: [string, number][] = [
    ["15,000", 1500000],
    ["Rs. 15,000", 1500000],
    ["50,000.00", 5000000],
    ["1,000.5", 100050],
    ["rs 92,500", 9250000],
    ["  125,000  ", 12500000],
    ["40000", 4000000],
    ["0.05", 5],
    ["0", 0],
  ];
  for (const [input, expected] of cases) {
    assert.deepEqual(parseRupees(input), { ok: true, cents: cents(expected) }, input);
  }
});

test("parseRupees rejects text it cannot read exactly", () => {
  const bad = [
    "",
    "   ",
    "Rs.",
    "1,50,000", // Indian-style grouping
    "15,00",
    "1,0000",
    "0,500",
    "-100",
    "+100",
    "10.005",
    "10.",
    ".50",
    "1e5",
    "15 000",
    "15,000/=",
    "USD 100",
    "abc",
  ];
  for (const input of bad) {
    assert.equal(parseRupees(input).ok, false, JSON.stringify(input));
  }
});

test("parseRupees stays within NUMERIC(14,2)", () => {
  assert.deepEqual(parseRupees("999,999,999,999.99"), { ok: true, cents: cents("99999999999999") });
  assert.equal(parseRupees("1,000,000,000,000").ok, false);
});

test("database values round-trip without losing precision", () => {
  for (const value of ["0.00", "0.05", "-0.05", "15000.00", "-1234.50", "999999999999.99"]) {
    assert.equal(toDbNumeric(fromDbNumeric(value)), value);
  }
  assert.equal(fromDbNumeric("15000"), cents(1500000));
  assert.equal(fromDbNumeric("15000.5"), cents(1500050));
});

test("fromDbNumeric throws instead of guessing", () => {
  for (const value of ["", "NaN", "1,000.00", "1.005", "abc"]) {
    assert.throws(() => fromDbNumeric(value), value);
  }
  // A driver or type mistake can hand over a number at run time.
  assert.throws(() => fromDbNumeric(12.5 as unknown as string));
  assert.throws(() => fromDbNumeric(null as unknown as string));
});

test("formatRs groups thousands and always shows cents", () => {
  assert.equal(formatRs(cents(0)), "Rs. 0.00");
  assert.equal(formatRs(cents(5)), "Rs. 0.05");
  assert.equal(formatRs(cents(99999)), "Rs. 999.99");
  assert.equal(formatRs(cents(1500000)), "Rs. 15,000.00");
  assert.equal(formatRs(cents("99999999999999")), "Rs. 999,999,999,999.99");
  assert.equal(formatRs(cents(-150050)), "-Rs. 1,500.50");
});

test("percentOf rounds half away from zero", () => {
  assert.equal(percentOf(cents(1500000), "18"), cents(270000));
  assert.equal(percentOf(cents(1000), "2.5"), cents(25));
  assert.equal(percentOf(cents(5), "10"), cents(1)); // 0.5 cents
  assert.equal(percentOf(cents(-5), "10"), cents(-1));
  assert.equal(percentOf(cents(4), "10"), cents(0)); // 0.4 cents
  assert.equal(percentOf(cents(-4), "10"), cents(0));
  assert.equal(percentOf(cents(10000), "0.01"), cents(1));
  assert.equal(percentOf(cents(10000), "0"), cents(0));
});

test("percentOf rejects a percent it cannot read exactly", () => {
  for (const percent of ["", "-1", "1.005", "18%", "1,000", "abc"]) {
    assert.throws(() => percentOf(cents(100), percent), percent);
  }
  assert.throws(() => percentOf(cents(100), 18 as unknown as string));
});

test("applyMarkup adds the markup to the cost", () => {
  assert.equal(applyMarkup(cents(1000000), "25"), cents(1250000));
  assert.equal(applyMarkup(cents(999), "12.5"), cents(1124)); // 124.875 cents rounds up
  assert.equal(applyMarkup(cents(1000000), "0"), cents(1000000));
});
