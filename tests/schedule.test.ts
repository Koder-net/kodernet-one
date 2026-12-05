// L3: pure warn-then-lock schedule across every unpaid charge (D3, D5).
import assert from "node:assert/strict";
import { test } from "node:test";
import { chargeStateAt, lockTime, scheduleStateAt, warningStart } from "../lib/licensing/schedule.ts";

const DUE = new Date("2026-12-10T00:00:00Z");

test("warningStart equals dueAt and lockTime is 7 days later", () => {
  assert.equal(warningStart(DUE).toISOString(), "2026-12-10T00:00:00.000Z");
  assert.equal(lockTime(DUE).toISOString(), "2026-12-17T00:00:00.000Z");
});

test("chargeStateAt covers before due, warning week, and locked", () => {
  const unpaid = { id: "c1", dueAt: DUE, paidAt: null };

  assert.equal(chargeStateAt(unpaid, new Date("2026-12-09T23:59:59Z")).status, "upcoming");
  assert.equal(chargeStateAt(unpaid, new Date("2026-12-10T00:00:00Z")).status, "warning");
  assert.equal(chargeStateAt(unpaid, new Date("2026-12-16T23:59:59Z")).status, "warning");
  assert.equal(chargeStateAt(unpaid, new Date("2026-12-17T00:00:00Z")).status, "locked");
});

test("paid during the warning week clears warnings and prevents lock", () => {
  const charge = { id: "c1", dueAt: DUE, paidAt: new Date("2026-12-12T12:00:00Z") };

  assert.equal(scheduleStateAt([charge], new Date("2026-12-11T00:00:00Z")).status, "warning");
  assert.equal(scheduleStateAt([charge], new Date("2026-12-12T12:00:00Z")).status, "ok");
  assert.equal(scheduleStateAt([charge], new Date("2026-12-20T00:00:00Z")).status, "ok");
});

test("paid after lock unlocks the schedule", () => {
  const charge = { id: "c1", dueAt: DUE, paidAt: new Date("2026-12-18T09:00:00Z") };

  const locked = scheduleStateAt([charge], new Date("2026-12-18T08:59:59Z"));
  assert.equal(locked.status, "locked");
  assert.equal(locked.graceDaysRemaining, 0);

  const unlocked = scheduleStateAt([charge], new Date("2026-12-18T09:00:00Z"));
  assert.equal(unlocked.status, "ok");
  assert.equal(unlocked.blockingCharge, null);
});

test("D3: any unpaid charge triggers warning or lock even when other charges are paid", () => {
  const paidInstalment = { id: "i1", dueAt: new Date("2026-11-10T00:00:00Z"), paidAt: new Date("2026-11-10T01:00:00Z") };
  const unpaidYearly = { id: "y1", dueAt: DUE, paidAt: null };
  const futureInstalment = { id: "i2", dueAt: new Date("2027-01-10T00:00:00Z"), paidAt: null };

  const duringGrace = scheduleStateAt([paidInstalment, unpaidYearly, futureInstalment], new Date("2026-12-15T12:00:00Z"));
  assert.equal(duringGrace.status, "warning");
  assert.equal(duringGrace.blockingCharge?.id, "y1");
  assert.equal(duringGrace.graceDaysRemaining, 2);

  const afterGrace = scheduleStateAt([paidInstalment, unpaidYearly, futureInstalment], new Date("2026-12-17T00:00:00Z"));
  assert.equal(afterGrace.status, "locked");
  assert.equal(afterGrace.blockingCharge?.id, "y1");
});
