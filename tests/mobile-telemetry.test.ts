import assert from "node:assert/strict";
import { test } from "node:test";
import { readMobileHeartbeat } from "../lib/mobile/telemetry.ts";

const base = {
  device_id: " 6f1c2a0e-1b2c-4d5e-8f90-123456789abc ",
  shop_name: "  Silva   Stores ",
  platform: "android",
  app_version: "1.0.0",
  stats: {
    sales_today: 3,
    revenue_today: 1250.5,
    sales_total: 40,
    revenue_total: 98765.43,
    product_count: 12,
    customer_count: 5,
  },
  daily: [
    { date: "2026-12-10", sales_count: 3, revenue: 1250.5 },
    { date: "not a date", sales_count: 9, revenue: 9 },
  ],
};

test("reads a valid summary and converts rupees to whole cents", () => {
  const result = readMobileHeartbeat(base);
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.value.device_id, "6f1c2a0e-1b2c-4d5e-8f90-123456789abc");
  assert.equal(result.value.shop_name, "Silva Stores");
  assert.equal(result.value.stats.revenue_today_cents, 125050);
  assert.equal(result.value.stats.revenue_total_cents, 9876543);
  assert.equal(result.value.daily.length, 1);
  assert.equal(result.value.daily[0].revenue_cents, 125050);
});

test("a summary without a device id is refused", () => {
  const result = readMobileHeartbeat({ ...base, device_id: "  " });
  assert.deepEqual(result, { ok: false, reason: "device_id required" });
});

test("missing or negative numbers become zero", () => {
  const result = readMobileHeartbeat({
    device_id: "abc",
    stats: { sales_today: -4, revenue_today: "not money" },
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.deepEqual(result.value.stats, {
    sales_today: 0,
    revenue_today_cents: 0,
    sales_total: 0,
    revenue_total_cents: 0,
    product_count: 0,
    customer_count: 0,
  });
  assert.deepEqual(result.value.daily, []);
  assert.equal(result.value.shop_name, null);
});

test("at most 31 daily rows are kept", () => {
  const daily = Array.from({ length: 40 }, (_, i) => ({
    date: `2026-12-${String((i % 28) + 1).padStart(2, "0")}`,
    sales_count: 1,
    revenue: 10,
  }));
  const result = readMobileHeartbeat({ device_id: "abc", daily });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.daily.length, 31);
});

test("a body that is not an object is refused, not thrown", () => {
  assert.deepEqual(readMobileHeartbeat(null), { ok: false, reason: "device_id required" });
  assert.deepEqual(readMobileHeartbeat([1, 2]), { ok: false, reason: "device_id required" });
});
