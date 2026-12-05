// S3: Reminders before due date and during the warning week, with zero duplicates on retry.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildChargeReminderMessage, selectReminderCandidates, type ChargeForReminder } from "../lib/sales/reminders.ts";
import { runChargeReminders } from "../lib/db/reminders.ts";
import type { QueryClient } from "../lib/db/transaction.ts";

const DUE_DATE = new Date("2026-12-10T00:00:00Z");

const SAMPLE_CHARGE: ChargeForReminder = {
  id: "ch-1",
  licenseId: 12,
  keyPreview: "KN-****-****-****-ABCD",
  customerName: "City Mart",
  customerPhone: "0771234567",
  customerEmail: "owner@citymart.lk",
  chargeKind: "instalment",
  instalmentNo: 3,
  amount: "7708.33",
  dueAt: DUE_DATE,
  paidAt: null,
};

test("selectReminderCandidates identifies before_due and warning_week stages cleanly", () => {
  // 5 days before due -> outside 3-day before_due window
  assert.equal(
    selectReminderCandidates([SAMPLE_CHARGE], new Date("2026-12-05T00:00:00Z"), { beforeDueDays: 3 }).length,
    0,
  );

  // 2 days before due -> before_due
  const before = selectReminderCandidates([SAMPLE_CHARGE], new Date("2026-12-08T00:00:00Z"), { beforeDueDays: 3 });
  assert.equal(before.length, 1);
  assert.equal(before[0].stage, "before_due");
  const msgBefore = buildChargeReminderMessage(before[0]);
  assert.equal(msgBefore.text.includes("Rs. 7,708.33"), true);
  assert.equal(msgBefore.text.includes("KN-****-****-****-ABCD"), true);

  // 2 days after due -> warning_week (7-day grace per D5)
  const warn = selectReminderCandidates([SAMPLE_CHARGE], new Date("2026-12-12T00:00:00Z"), { beforeDueDays: 3 });
  assert.equal(warn.length, 1);
  assert.equal(warn[0].stage, "warning_week");

  // 8 days after due -> locked (past warning week, no longer warning_week reminder)
  assert.equal(
    selectReminderCandidates([SAMPLE_CHARGE], new Date("2026-12-18T00:00:00Z"), { beforeDueDays: 3 }).length,
    0,
  );

  // Paid charge -> excluded
  assert.equal(
    selectReminderCandidates(
      [{ ...SAMPLE_CHARGE, paidAt: new Date("2026-12-07T00:00:00Z") }],
      new Date("2026-12-08T00:00:00Z"),
    ).length,
    0,
  );
});

test("runChargeReminders sends once per (charge, stage), prevents duplicates, and updates failed rows on retry", async () => {
  const remindersTable = new Map<string, { status: "sent" | "failed"; attemptCount: number; channel: string }>();

  const mockClient: QueryClient = {
    async query(text, values) {
      if (text.includes("FROM license_charges c") && text.includes("JOIN licenses l")) {
        return {
          rows: [
            {
              id: "ch-1",
              license_id: 12,
              key: "sha256:abc",
              key_preview: "KN-****-****-****-ABCD",
              customer_name: "City Mart",
              customer_phone: "+94771234567",
              customer_email: null,
              charge_kind: "instalment",
              instalment_no: 3,
              amount: "7708.33",
              due_at: DUE_DATE.toISOString(),
              paid_at: null,
            },
          ],
        };
      }
      if (text.includes("SELECT paid_at FROM license_charges")) {
        return { rows: [{ paid_at: null }] };
      }
      if (text.includes("SELECT status FROM charge_reminders")) {
        const key = `${values?.[0]}:${values?.[1]}`;
        const found = remindersTable.get(key);
        return { rows: found ? [{ status: found.status }] : [] };
      }
      if (text.includes("INSERT INTO charge_reminders")) {
        const chargeId = String(values?.[1]);
        const stage = String(values?.[2]);
        const channel = String(values?.[3]);
        const status = String(values?.[4]) as "sent" | "failed";
        const attempts = Number(values?.[5]);
        const key = `${chargeId}:${stage}`;
        const prev = remindersTable.get(key);
        if (!prev || prev.status === "failed") {
          remindersTable.set(key, {
            status,
            channel,
            attemptCount: (prev?.attemptCount ?? 0) + attempts,
          });
        }
        return { rows: [] };
      }
      return { rows: [] };
    },
  };

  let transportCalls = 0;
  let shouldFail = true;

  // Run 1 (transient failure across all 3 attempts -> stored as failed, 1 row)
  const r1 = await runChargeReminders(mockClient, {
    now: new Date("2026-12-08T10:00:00Z"),
    beforeDueDays: 3,
    mode: "api",
    retryFailed: false,
    actorId: "owner-1",
    transport: async () => {
      transportCalls += 1;
      if (shouldFail) return { ok: false, retryable: true, provider: "wa_test", reason: "HTTP 503" };
      return { ok: true, provider: "wa_test", externalId: "wa-99" };
    },
  });
  assert.equal(r1.failed, 1);
  assert.equal(r1.sent, 0);
  assert.equal(transportCalls, 3);
  assert.equal(remindersTable.size, 1);

  // Run 2 without retryFailed -> skipped cleanly
  const r2 = await runChargeReminders(mockClient, {
    now: new Date("2026-12-08T11:00:00Z"),
    beforeDueDays: 3,
    mode: "api",
    retryFailed: false,
    actorId: "owner-1",
    transport: async () => {
      transportCalls += 1;
      return { ok: true, provider: "wa_test" };
    },
  });
  assert.equal(r2.skippedExisting, 1);
  assert.equal(transportCalls, 3);

  // Run 3 with retryFailed -> succeeds and updates single row in place
  shouldFail = false;
  const r3 = await runChargeReminders(mockClient, {
    now: new Date("2026-12-08T12:00:00Z"),
    beforeDueDays: 3,
    mode: "api",
    retryFailed: true,
    actorId: "owner-1",
    transport: async () => {
      transportCalls += 1;
      return { ok: true, provider: "wa_test", externalId: "wa-100" };
    },
  });
  assert.equal(r3.sent, 1);
  assert.equal(transportCalls, 4);
  assert.equal(remindersTable.size, 1);

  // Run 4 (even with retryFailed=true) after 'sent' -> ZERO duplicates sent
  const r4 = await runChargeReminders(mockClient, {
    now: new Date("2026-12-08T13:00:00Z"),
    beforeDueDays: 3,
    mode: "api",
    retryFailed: true,
    actorId: "owner-1",
    transport: async () => {
      transportCalls += 1;
      return { ok: true, provider: "wa_test" };
    },
  });
  assert.equal(r4.skippedExisting, 1);
  assert.equal(r4.sent, 0);
  assert.equal(transportCalls, 4);
});
