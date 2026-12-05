// Deduplicated licence charge reminder pipeline (S3; L3, QT5, D13).
import { randomUUID } from "node:crypto";
import {
  MAX_MESSAGE_ATTEMPTS,
  buildMailtoUrl,
  buildWhatsAppShareUrl,
  selectChannelsForContact,
  sendWithRetry,
  type DeliveryMode,
  type MessageChannel,
  type MessageTransport,
} from "../comms/messaging.ts";
import { displayKeyForLicense } from "./license-lookup.ts";
import {
  DEFAULT_BEFORE_DUE_DAYS,
  buildChargeReminderMessage,
  selectReminderCandidates,
  type ChargeForReminder,
  type ReminderStage,
} from "../sales/reminders.ts";
import { inTransaction, type QueryClient } from "./transaction.ts";

export type ReminderLogRow = {
  id: string;
  chargeId: string;
  licenseId: number;
  keyPreview: string;
  customerName: string | null;
  chargeKind: "instalment" | "yearly_fee" | "one_time";
  instalmentNo: number | null;
  amount: string;
  dueAt: string;
  stage: ReminderStage;
  channel: MessageChannel;
  status: "sent" | "failed";
  attemptCount: number;
  provider: string;
  externalId: string | null;
  errorReason: string | null;
  sentBy: string;
  sentAt: string;
};

export type ReminderCandidatePreview = {
  chargeId: string;
  licenseId: number;
  keyPreview: string;
  customerName: string | null;
  hasPhone: boolean;
  hasEmail: boolean;
  chargeKind: "instalment" | "yearly_fee" | "one_time";
  instalmentNo: number | null;
  amount: string;
  dueAt: string;
  lockAt: string;
  stage: ReminderStage;
  existingStatus: "sent" | "failed" | null;
};

export type ReminderOutcomeItem = {
  chargeId: string;
  licenseId: number;
  stage: ReminderStage;
  channel?: MessageChannel;
  status: "sent" | "failed" | "skipped_sent" | "skipped_failed" | "missing_contact";
  attempts?: number;
  provider?: string;
  errorReason?: string;
  shareUrl?: string;
};

export type RunRemindersSummary = {
  inspected: number;
  eligible: number;
  sent: number;
  failed: number;
  skippedExisting: number;
  missingContact: number;
  outcomes: ReminderOutcomeItem[];
};

type DbCandidateRow = {
  id: string;
  license_id: number;
  key: string;
  key_preview: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  charge_kind: "instalment" | "yearly_fee" | "one_time";
  instalment_no: number | null;
  amount: string;
  due_at: string | Date;
  paid_at: string | Date | null;
};

type DbReminderLogRow = {
  id: string;
  charge_id: string;
  license_id: number;
  key: string;
  key_preview: string | null;
  customer_name: string | null;
  charge_kind: "instalment" | "yearly_fee" | "one_time";
  instalment_no: number | null;
  amount: string;
  due_at: string | Date;
  stage: ReminderStage;
  channel: MessageChannel;
  status: "sent" | "failed";
  attempt_count: number;
  provider: string;
  external_id: string | null;
  error_reason: string | null;
  sent_by: string;
  sent_at: string | Date;
};

function iso(v: string | Date): string {
  return v instanceof Date ? v.toISOString() : String(v);
}

async function loadActiveUnpaidCharges(
  client: QueryClient,
  licenseId?: number,
): Promise<ChargeForReminder[]> {
  const res = licenseId !== undefined
    ? await client.query(
        `SELECT c.id, c.license_id, l.key, l.key_preview, l.customer_name,
                l.customer_phone, l.customer_email, c.charge_kind, c.instalment_no,
                c.amount, c.due_at, c.paid_at
         FROM license_charges c
         JOIN licenses l ON l.id = c.license_id
         WHERE l.is_active = true AND c.paid_at IS NULL AND l.id = $1
         ORDER BY c.due_at ASC`,
        [licenseId],
      )
    : await client.query(
        `SELECT c.id, c.license_id, l.key, l.key_preview, l.customer_name,
                l.customer_phone, l.customer_email, c.charge_kind, c.instalment_no,
                c.amount, c.due_at, c.paid_at
         FROM license_charges c
         JOIN licenses l ON l.id = c.license_id
         WHERE l.is_active = true AND c.paid_at IS NULL
         ORDER BY c.due_at ASC`,
      );

  return (res.rows as DbCandidateRow[]).map((r) => ({
    id: r.id,
    licenseId: r.license_id,
    keyPreview: displayKeyForLicense(r),
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    customerEmail: r.customer_email,
    chargeKind: r.charge_kind,
    instalmentNo: r.instalment_no,
    amount: r.amount,
    dueAt: new Date(r.due_at),
    paidAt: r.paid_at ? new Date(r.paid_at) : null,
  }));
}

/** Lists reminder send logs, newest first. */
export async function listReminderLogs(
  client: QueryClient,
  licenseId?: number,
): Promise<ReminderLogRow[]> {
  const res = licenseId !== undefined
    ? await client.query(
        `SELECT cr.id, cr.charge_id, c.license_id, l.key, l.key_preview, l.customer_name,
                c.charge_kind, c.instalment_no, c.amount, c.due_at,
                cr.stage, cr.channel, cr.status, cr.attempt_count, cr.provider,
                cr.external_id, cr.error_reason, cr.sent_by, cr.sent_at
         FROM charge_reminders cr
         JOIN license_charges c ON c.id = cr.charge_id
         JOIN licenses l ON l.id = c.license_id
         WHERE l.id = $1
         ORDER BY cr.sent_at DESC
         LIMIT 200`,
        [licenseId],
      )
    : await client.query(
        `SELECT cr.id, cr.charge_id, c.license_id, l.key, l.key_preview, l.customer_name,
                c.charge_kind, c.instalment_no, c.amount, c.due_at,
                cr.stage, cr.channel, cr.status, cr.attempt_count, cr.provider,
                cr.external_id, cr.error_reason, cr.sent_by, cr.sent_at
         FROM charge_reminders cr
         JOIN license_charges c ON c.id = cr.charge_id
         JOIN licenses l ON l.id = c.license_id
         ORDER BY cr.sent_at DESC
         LIMIT 200`,
      );

  return (res.rows as DbReminderLogRow[]).map((r) => ({
    id: r.id,
    chargeId: r.charge_id,
    licenseId: r.license_id,
    keyPreview: displayKeyForLicense(r),
    customerName: r.customer_name,
    chargeKind: r.charge_kind,
    instalmentNo: r.instalment_no,
    amount: r.amount,
    dueAt: iso(r.due_at),
    stage: r.stage,
    channel: r.channel,
    status: r.status,
    attemptCount: r.attempt_count,
    provider: r.provider,
    externalId: r.external_id,
    errorReason: r.error_reason,
    sentBy: r.sent_by,
    sentAt: iso(r.sent_at),
  }));
}

/** Previews eligible `'before_due'` / `'warning_week'` charges alongside any prior stage log. */
export async function previewReminderCandidates(
  client: QueryClient,
  now: Date,
  beforeDueDays: number = DEFAULT_BEFORE_DUE_DAYS,
  licenseId?: number,
): Promise<ReminderCandidatePreview[]> {
  const charges = await loadActiveUnpaidCharges(client, licenseId);
  const candidates = selectReminderCandidates(charges, now, { beforeDueDays });
  if (candidates.length === 0) return [];

  const chargeIds = candidates.map((c) => c.charge.id);
  const existingRes = await client.query(
    `SELECT charge_id, stage, status FROM charge_reminders WHERE charge_id = ANY($1::text[])`,
    [chargeIds],
  );
  const statusMap = new Map<string, "sent" | "failed">();
  for (const row of existingRes.rows as { charge_id: string; stage: ReminderStage; status: "sent" | "failed" }[]) {
    statusMap.set(`${row.charge_id}:${row.stage}`, row.status);
  }

  return candidates.map((c) => ({
    chargeId: c.charge.id,
    licenseId: c.charge.licenseId,
    keyPreview: c.charge.keyPreview,
    customerName: c.charge.customerName,
    hasPhone: Boolean(c.charge.customerPhone && c.charge.customerPhone.trim()),
    hasEmail: Boolean(c.charge.customerEmail && c.charge.customerEmail.trim()),
    chargeKind: c.charge.chargeKind,
    instalmentNo: c.charge.instalmentNo,
    amount: c.charge.amount,
    dueAt: c.charge.dueAt.toISOString(),
    lockAt: c.lockAt.toISOString(),
    stage: c.stage,
    existingStatus: statusMap.get(`${c.charge.id}:${c.stage}`) ?? null,
  }));
}

/**
 * Evaluates due & warning-week licence charges and sends at most ONE reminder
 * per `(charge_id, stage)`. Re-running after `'sent'` produces zero duplicates.
 */
export async function runChargeReminders(
  client: QueryClient,
  options: {
    now: Date;
    beforeDueDays?: number;
    mode: DeliveryMode;
    retryFailed?: boolean;
    licenseId?: number;
    actorId: string;
    transport?: MessageTransport;
  },
): Promise<RunRemindersSummary> {
  const charges = await loadActiveUnpaidCharges(client, options.licenseId);
  const candidates = selectReminderCandidates(charges, options.now, {
    beforeDueDays: options.beforeDueDays ?? DEFAULT_BEFORE_DUE_DAYS,
  });

  let sent = 0;
  let failed = 0;
  let skippedExisting = 0;
  let missingContact = 0;
  const outcomes: ReminderOutcomeItem[] = [];

  for (const candidate of candidates) {
    const outcome = await inTransaction(client, "BEGIN", async (): Promise<ReminderOutcomeItem> => {
      const chargeId = candidate.charge.id;
      const stage = candidate.stage;
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`charge-reminder:${chargeId}:${stage}`]);

      const stillUnpaid = await client.query(
        "SELECT paid_at FROM license_charges WHERE id = $1 FOR UPDATE",
        [chargeId],
      );
      if (stillUnpaid.rows.length === 0 || (stillUnpaid.rows[0] as { paid_at: unknown }).paid_at !== null) {
        return { chargeId, licenseId: candidate.charge.licenseId, stage, status: "skipped_sent" };
      }

      const existingRes = await client.query(
        "SELECT status FROM charge_reminders WHERE charge_id = $1 AND stage = $2 FOR UPDATE",
        [chargeId, stage],
      );
      const existingStatus = (existingRes.rows[0] as { status: "sent" | "failed" } | undefined)?.status;
      if (existingStatus === "sent") {
        return { chargeId, licenseId: candidate.charge.licenseId, stage, status: "skipped_sent" };
      }
      if (existingStatus === "failed" && !options.retryFailed) {
        return { chargeId, licenseId: candidate.charge.licenseId, stage, status: "skipped_failed" };
      }

      // D13: WhatsApp primary, Email secondary/fallback -> choose primary available target for one reminder per stage
      const contacts = selectChannelsForContact({
        requested: "auto",
        phone: candidate.charge.customerPhone,
        email: candidate.charge.customerEmail,
      });
      if (!contacts.ok) {
        return {
          chargeId,
          licenseId: candidate.charge.licenseId,
          stage,
          status: "missing_contact",
          errorReason: contacts.reason,
        };
      }

      const primaryTarget = contacts.value[0];
      const message = buildChargeReminderMessage(candidate);

      if (options.mode === "manual") {
        const shareUrl =
          primaryTarget.channel === "whatsapp"
            ? buildWhatsAppShareUrl(primaryTarget.to, message.text)
            : buildMailtoUrl(primaryTarget.to, message.subject, message.text);
        await client.query(
          `INSERT INTO charge_reminders
             (id, charge_id, stage, channel, status, attempt_count, provider, external_id, error_reason, sent_by, sent_at)
           VALUES ($1, $2, $3, $4, 'sent', 1, 'manual_link', NULL, NULL, $5, now())
           ON CONFLICT (charge_id, stage) DO UPDATE SET
             channel = EXCLUDED.channel,
             status = 'sent',
             attempt_count = charge_reminders.attempt_count + 1,
             provider = 'manual_link',
             external_id = NULL,
             error_reason = NULL,
             sent_by = EXCLUDED.sent_by,
             sent_at = now()
           WHERE charge_reminders.status = 'failed'`,
          [randomUUID(), chargeId, stage, primaryTarget.channel, options.actorId],
        );
        return {
          chargeId,
          licenseId: candidate.charge.licenseId,
          stage,
          channel: primaryTarget.channel,
          status: "sent",
          attempts: 1,
          provider: "manual_link",
          shareUrl,
        };
      }

      const delivery = await sendWithRetry(
        {
          channel: primaryTarget.channel,
          to: primaryTarget.to,
          subject: message.subject,
          text: message.text,
        },
        options.transport,
        MAX_MESSAGE_ATTEMPTS,
      );

      const nextStatus = delivery.ok ? "sent" : "failed";
      await client.query(
        `INSERT INTO charge_reminders
           (id, charge_id, stage, channel, status, attempt_count, provider, external_id, error_reason, sent_by, sent_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
         ON CONFLICT (charge_id, stage) DO UPDATE SET
           channel = EXCLUDED.channel,
           status = EXCLUDED.status,
           attempt_count = charge_reminders.attempt_count + EXCLUDED.attempt_count,
           provider = EXCLUDED.provider,
           external_id = EXCLUDED.external_id,
           error_reason = EXCLUDED.error_reason,
           sent_by = EXCLUDED.sent_by,
           sent_at = now()
         WHERE charge_reminders.status = 'failed'`,
        [
          randomUUID(),
          chargeId,
          stage,
          primaryTarget.channel,
          nextStatus,
          delivery.attempts,
          delivery.provider,
          delivery.externalId ?? null,
          delivery.errorReason ?? null,
          options.actorId,
        ],
      );

      return {
        chargeId,
        licenseId: candidate.charge.licenseId,
        stage,
        channel: primaryTarget.channel,
        status: nextStatus,
        attempts: delivery.attempts,
        provider: delivery.provider,
        errorReason: delivery.errorReason,
      };
    });

    outcomes.push(outcome);
    if (outcome.status === "sent") sent += 1;
    else if (outcome.status === "failed") failed += 1;
    else if (outcome.status === "missing_contact") missingContact += 1;
    else skippedExisting += 1;
  }

  return {
    inspected: charges.length,
    eligible: candidates.length,
    sent,
    failed,
    skippedExisting,
    missingContact,
    outcomes,
  };
}
