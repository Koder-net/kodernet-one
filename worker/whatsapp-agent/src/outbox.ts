// Sends queued WhatsApp messages (bot replies, staff replies, alert notices)
// through Evolution API with retries, backoff and a send-failure pause.
import type { Pool } from "pg";
import type { WorkerConfig } from "./config.ts";
import { firstRow, queryFn, withTransaction } from "./db.ts";
import { sendText, type SendOutcome } from "./evolution.ts";
import { logFailure, logInfo } from "./log.ts";
import { loadPublishedBot, recordSendFailure } from "./store.ts";

export const MAX_SEND_ATTEMPTS = 5;
const STALE_SEND_MINUTES = 3;
const BASE_BACKOFF_MS = 15_000;
const MAX_BACKOFF_MS = 300_000;

export type OutboxKind = "reply" | "staff" | "alert";

export type ClaimedOutbox = {
  id: string;
  contactId: string | null;
  messageId: string | null;
  alertId: string | null;
  kind: OutboxKind;
  toNumber: string;
  body: string;
  attempts: number;
};

export type OutboxDeps = { fetch?: typeof fetch };

function failureBackoffMs(attempts: number): number {
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1));
}

/** Atomically claims the next due outbox row, marking it as `sending`. */
export async function claimNextOutbox(pool: Pool): Promise<ClaimedOutbox | null> {
  return withTransaction(pool, async (client) => {
    const row = await firstRow<{
      id: string;
      contact_id: string | null;
      message_id: string | null;
      alert_id: string | null;
      kind: OutboxKind;
      to_number: string;
      body: string;
      attempts: number | string;
    }>(
      client,
      `UPDATE whatsapp_agent.outbox o
       SET status = 'sending', attempts = o.attempts + 1, locked_at = NOW()
       WHERE o.id = (
         SELECT id
         FROM whatsapp_agent.outbox
         WHERE status = 'pending' AND next_attempt_at <= NOW()
         ORDER BY next_attempt_at, created_at
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       RETURNING o.id, o.contact_id, o.message_id, o.alert_id, o.kind, o.to_number, o.body, o.attempts`,
    );
    if (!row) return null;
    return {
      id: row.id,
      contactId: row.contact_id,
      messageId: row.message_id,
      alertId: row.alert_id,
      kind: row.kind,
      toNumber: row.to_number,
      body: row.body,
      attempts: Number(row.attempts),
    };
  });
}

async function cancelClaimed(pool: Pool, row: ClaimedOutbox, reason: string): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      `UPDATE whatsapp_agent.outbox SET status = 'cancelled', last_error = $2
       WHERE id = $1 AND status = 'sending'`,
      [row.id, reason],
    );
    if (row.messageId) {
      await client.query(
        `UPDATE whatsapp_agent.messages SET status = 'skipped', error = $2
         WHERE id = $1 AND status = 'queued'`,
        [row.messageId, reason],
      );
    }
    if (row.alertId) {
      await client.query(
        `UPDATE whatsapp_agent.alerts SET notify_status = 'skipped'
         WHERE id = $1 AND notify_status = 'queued'`,
        [row.alertId],
      );
    }
  });
}

async function markSent(pool: Pool, row: ClaimedOutbox, waMessageId: string | null): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      `UPDATE whatsapp_agent.outbox
       SET status = 'sent', sent_at = NOW(), wa_message_id = $2, last_error = NULL
       WHERE id = $1`,
      [row.id, waMessageId],
    );
    if (row.messageId) {
      // Never overwrite another message's WhatsApp id; leave it null if it would clash.
      await client.query(
        `UPDATE whatsapp_agent.messages
         SET status = 'sent', sent_at = NOW(),
             wa_message_id = CASE
               WHEN $2::text IS NOT NULL AND NOT EXISTS (
                 SELECT 1 FROM whatsapp_agent.messages other
                 WHERE other.wa_message_id = $2 AND other.id <> $1
               ) THEN $2
               ELSE wa_message_id
             END
         WHERE id = $1`,
        [row.messageId, waMessageId],
      );
    }
    if (row.alertId) {
      await client.query(
        `UPDATE whatsapp_agent.alerts SET notify_status = 'sent', notified_at = NOW() WHERE id = $1`,
        [row.alertId],
      );
    }
    await client.query(
      `INSERT INTO whatsapp_agent.worker_state (id, consecutive_send_failures, updated_at)
       VALUES ('default', 0, NOW())
       ON CONFLICT (id) DO UPDATE SET consecutive_send_failures = 0, updated_at = NOW()`,
    );
  });
}

async function markFailed(pool: Pool, row: ClaimedOutbox, error: string): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      `UPDATE whatsapp_agent.outbox SET status = 'failed', last_error = $2 WHERE id = $1`,
      [row.id, error],
    );
    if (row.messageId) {
      await client.query(
        `UPDATE whatsapp_agent.messages
         SET status = CASE WHEN status = 'sent' THEN status ELSE 'failed' END, error = $2
         WHERE id = $1`,
        [row.messageId, error],
      );
    }
    if (row.alertId) {
      await client.query(
        `UPDATE whatsapp_agent.alerts SET notify_status = 'failed' WHERE id = $1 AND notify_status <> 'sent'`,
        [row.alertId],
      );
    }
  });
}

/**
 * Sends one claimed outbox row. `pace` waits so outbound sends stay under the
 * low-RPM limit. Returns what happened, for logging in the loop.
 */
export async function sendClaimedOutbox(
  pool: Pool,
  config: WorkerConfig,
  row: ClaimedOutbox,
  pace: () => Promise<void>,
  deps: OutboxDeps = {},
): Promise<"sent" | "cancelled" | "retry" | "failed"> {
  // Bot replies queued before an emergency pause must not go out. Staff
  // messages and alert notices are still allowed while the bot is paused.
  if (row.kind === "reply") {
    const bot = await loadPublishedBot(queryFn(pool));
    if (bot.paused) {
      await cancelClaimed(pool, row, "bot is paused");
      return "cancelled";
    }
  }

  await pace();
  const result: SendOutcome = await sendText(config, row.toNumber, row.body, deps);

  if (result.ok) {
    await markSent(pool, row, result.waMessageId);
    return "sent";
  }

  if (!result.retryable) {
    await markFailed(pool, row, result.error);
    logInfo(`[outbox] ${row.kind} rejected: ${result.error}`);
    return "failed";
  }

  if (row.attempts >= MAX_SEND_ATTEMPTS) {
    await markFailed(pool, row, result.error);
    await recordSendFailure(pool, result.error);
    logInfo(`[outbox] ${row.kind} failed after ${row.attempts} attempts: ${result.error}`);
    return "failed";
  }

  const backoffMs = failureBackoffMs(row.attempts);
  await pool.query(
    `UPDATE whatsapp_agent.outbox
     SET status = 'pending',
         next_attempt_at = NOW() + ($2::int * INTERVAL '1 millisecond'),
         last_error = $3
     WHERE id = $1`,
    [row.id, backoffMs, result.error],
  );
  await recordSendFailure(pool, result.error);
  logInfo(`[outbox] ${row.kind} retry ${row.attempts}/${MAX_SEND_ATTEMPTS}: ${result.error}`);
  return "retry";
}

/** Wrapper used by the worker loop: claims and sends one row. */
export async function sendNextOutbox(
  pool: Pool,
  config: WorkerConfig,
  pace: () => Promise<void>,
  deps: OutboxDeps = {},
): Promise<"none" | "sent" | "cancelled" | "retry" | "failed"> {
  const row = await claimNextOutbox(pool);
  if (!row) return "none";
  try {
    const outcome = await sendClaimedOutbox(pool, config, row, pace, deps);
    if (outcome === "sent") logInfo("[outbox] message sent");
    return outcome;
  } catch (error) {
    logFailure("outbox send", error);
    throw error;
  }
}

/** Recovers rows left in `sending` (for example after the worker was restarted mid-send). */
export async function recoverStaleOutbox(pool: Pool): Promise<void> {
  await withTransaction(pool, async (client) => {
    const stale = await client.query<{
      id: string;
      attempts: number | string;
      message_id: string | null;
      alert_id: string | null;
    }>(
      `SELECT id, attempts, message_id, alert_id
       FROM whatsapp_agent.outbox
       WHERE status = 'sending' AND locked_at < NOW() - ($1::int * INTERVAL '1 minute')`,
      [STALE_SEND_MINUTES],
    );
    for (const row of stale.rows) {
      if (Number(row.attempts) >= MAX_SEND_ATTEMPTS) {
        await client.query(
          `UPDATE whatsapp_agent.outbox SET status = 'failed', last_error = 'send timed out' WHERE id = $1`,
          [row.id],
        );
        if (row.message_id) {
          await client.query(
            `UPDATE whatsapp_agent.messages
             SET status = CASE WHEN status = 'sent' THEN status ELSE 'failed' END, error = 'send timed out'
             WHERE id = $1`,
            [row.message_id],
          );
        }
        if (row.alert_id) {
          await client.query(
            `UPDATE whatsapp_agent.alerts SET notify_status = 'failed' WHERE id = $1 AND notify_status <> 'sent'`,
            [row.alert_id],
          );
        }
      } else {
        await client.query(
          `UPDATE whatsapp_agent.outbox
           SET status = 'pending', locked_at = NULL,
               next_attempt_at = NOW() + INTERVAL '15 seconds',
               last_error = 'recovered after a stuck send'
           WHERE id = $1`,
          [row.id],
        );
      }
    }
  });
}
