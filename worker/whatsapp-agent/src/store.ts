// Shared reads over the whatsapp_agent schema, pending-work cancellation and
// the automatic pause used after repeated AI or send failures.
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  buildCatalogContext,
  type CatalogItemRow,
  type CatalogPackageRow,
  type FaqEntryRow,
} from "../../../lib/whatsapp-agent/catalog.ts";
import { defaultSettings, readSettingsJson } from "../../../lib/whatsapp-agent/settings.ts";
import type { AgentSettings, CatalogContext } from "../../../lib/whatsapp-agent/types.ts";
import { createAlert } from "./alerts.ts";
import { firstRow, queryFn, withTransaction, type DbQuery } from "./db.ts";

export const AI_FAILURE_PAUSE_THRESHOLD = 3;
export const SEND_FAILURE_PAUSE_THRESHOLD = 5;

export type PublishedBot = {
  settings: AgentSettings;
  paused: boolean;
  pausedReason: string | null;
};

/**
 * Reads the published bot settings and the global pause flag. Falls back to
 * the defaults when settings were never published (or cannot be parsed).
 */
export async function loadPublishedBot(query: DbQuery): Promise<PublishedBot> {
  const result = await query(
    `SELECT published, paused, paused_reason FROM whatsapp_agent.settings WHERE id = 'default'`,
  );
  const row = result.rows[0] as
    | { published?: unknown; paused?: unknown; paused_reason?: unknown }
    | undefined;
  const parsed = readSettingsJson(row?.published);
  return {
    settings: parsed.ok ? parsed.value : defaultSettings(),
    paused: row?.paused === true,
    pausedReason: typeof row?.paused_reason === "string" ? row.paused_reason : null,
  };
}

export const CATALOG_ITEMS_SQL = `
  SELECT id, code, kind, name, item_condition, description, price, features
  FROM catalog_items
  ORDER BY kind, name, code`;

export const CATALOG_PACKAGES_SQL = `
  SELECT p.id, p.code, p.name, p.description, p.price,
         COALESCE(
           json_agg(json_build_object('name', ci.name, 'quantity', pi.quantity) ORDER BY ci.name)
             FILTER (WHERE ci.id IS NOT NULL),
           '[]'::json
         ) AS items
  FROM catalog_packages p
  LEFT JOIN catalog_package_items pi ON pi.package_id = p.id
  LEFT JOIN catalog_items ci ON ci.id = pi.item_id
  GROUP BY p.id
  ORDER BY p.name, p.code`;

export const FAQ_ENTRIES_SQL = `
  SELECT code, topic, question, answer, language
  FROM whatsapp_agent.faq_entries
  WHERE enabled = TRUE
  ORDER BY topic, code
  LIMIT 100`;

/**
 * Approved facts for the prompt: catalog items, custom packages and the
 * owner-approved FAQ / sales facts.
 */
export async function loadCatalogContext(query: DbQuery): Promise<CatalogContext> {
  const [items, packages, faqs] = await Promise.all([
    query(CATALOG_ITEMS_SQL),
    query(CATALOG_PACKAGES_SQL),
    query(FAQ_ENTRIES_SQL),
  ]);
  return buildCatalogContext(
    items.rows as CatalogItemRow[],
    packages.rows as CatalogPackageRow[],
    faqs.rows as FaqEntryRow[],
  );
}

export async function poolCatalogContext(pool: Pool): Promise<CatalogContext> {
  return loadCatalogContext(queryFn(pool));
}

/**
 * Cancels queued bot replies and pending AI jobs, optionally for one contact.
 * The bot reply message rows are marked skipped so nothing is sent later.
 */
export async function cancelQueuedBotWork(client: PoolClient, contactId?: string): Promise<void> {
  const byContact = contactId ? " AND contact_id = $1" : "";
  const values = contactId ? [contactId] : [];

  await client.query(
    `UPDATE whatsapp_agent.jobs
     SET status = 'failed', last_error = 'cancelled', finished_at = NOW()
     WHERE kind = 'ai_reply' AND status = 'pending'${byContact}`,
    values,
  );

  await client.query(
    `WITH cancelled AS (
       UPDATE whatsapp_agent.outbox
       SET status = 'cancelled'
       WHERE kind = 'reply' AND status = 'pending'${byContact}
       RETURNING message_id
     )
     UPDATE whatsapp_agent.messages m
     SET status = 'skipped'
     WHERE m.id IN (SELECT message_id FROM cancelled WHERE message_id IS NOT NULL)
       AND m.status = 'queued'`,
    values,
  );
}

/** Sets a contact to human-managed (unless it was muted) and cancels bot work. */
export async function handOffContact(client: PoolClient, contactId: string): Promise<void> {
  await cancelQueuedBotWork(client, contactId);
  await client.query(
    `UPDATE whatsapp_agent.contacts
     SET bot_mode = CASE WHEN bot_mode = 'muted' THEN 'muted' ELSE 'human' END,
         lead_status = CASE WHEN lead_status IN ('new', 'engaged') THEN 'warm' ELSE lead_status END,
         updated_at = NOW()
     WHERE id = $1`,
    [contactId],
  );
}

export type AutoPauseResult = { paused: boolean; reason: string };

/**
 * Emergency pause: stops AI replies and queued bot replies for every chat, and
 * adds one failure alert for the team. Does nothing if the bot is already
 * paused, so repeated failures do not flood the inbox.
 */
export async function autoPause(pool: Pool, reason: string): Promise<AutoPauseResult> {
  const safeReason = reason.replace(/\s+/g, " ").trim().slice(0, 300) || "Unknown failure";
  return withTransaction(pool, async (client) => {
    const updated = await firstRow<{ id: string }>(
      client,
      `INSERT INTO whatsapp_agent.settings (id, paused, paused_reason, paused_at, updated_at)
       VALUES ('default', TRUE, $1, NOW(), NOW())
       ON CONFLICT (id) DO UPDATE
       SET paused = TRUE, paused_reason = $1, paused_at = NOW(), updated_at = NOW()
       WHERE whatsapp_agent.settings.paused = FALSE
       RETURNING id`,
      [safeReason],
    );
    if (!updated) return { paused: false, reason: safeReason };

    await cancelQueuedBotWork(client);
    const published = await firstRow<{ published?: unknown }>(
      client,
      `SELECT published FROM whatsapp_agent.settings WHERE id = 'default'`,
    );
    const parsed = readSettingsJson(published?.published);
    const settings = parsed.ok ? parsed.value : defaultSettings();
    await createAlert(
      client,
      {
        contactId: null,
        kind: "failure",
        title: "WhatsApp assistant paused automatically",
        detail: safeReason,
        allowWhatsapp: true,
      },
      settings,
      null,
    );
    return { paused: true, reason: safeReason };
  });
}

/**
 * Counts one failed AI job and auto-pauses after three in a row. The streak is
 * reset by any successful reply.
 */
export async function recordAiFailure(pool: Pool, summary: string): Promise<void> {
  const safeSummary = summary.replace(/\s+/g, " ").trim().slice(0, 200) || "AI reply failed";
  const failures = await withTransaction(pool, async (client) => {
    const row = await firstRow<{ consecutive_failures: number | string }>(
      client,
      `INSERT INTO whatsapp_agent.worker_state (id, consecutive_failures, last_error, updated_at)
       VALUES ('default', 1, $1, NOW())
       ON CONFLICT (id) DO UPDATE
       SET consecutive_failures = whatsapp_agent.worker_state.consecutive_failures + 1,
           last_error = $1,
           updated_at = NOW()
       RETURNING consecutive_failures`,
      [safeSummary],
    );
    return Number(row?.consecutive_failures ?? 1);
  });

  if (failures >= AI_FAILURE_PAUSE_THRESHOLD) {
    await autoPause(pool, `Paused automatically after ${failures} AI failures in a row: ${safeSummary}`);
  }
}

/**
 * Counts one failed WhatsApp send and auto-pauses after five in a row. The
 * streak is reset by any successful send.
 */
export async function recordSendFailure(pool: Pool, summary: string): Promise<void> {
  const safeSummary = summary.replace(/\s+/g, " ").trim().slice(0, 200) || "WhatsApp send failed";
  const failures = await withTransaction(pool, async (client) => {
    const row = await firstRow<{ consecutive_send_failures: number | string }>(
      client,
      `INSERT INTO whatsapp_agent.worker_state (id, consecutive_send_failures, last_error, updated_at)
       VALUES ('default', 1, $1, NOW())
       ON CONFLICT (id) DO UPDATE
       SET consecutive_send_failures = whatsapp_agent.worker_state.consecutive_send_failures + 1,
           last_error = $1,
           updated_at = NOW()
       RETURNING consecutive_send_failures`,
      [safeSummary],
    );
    return Number(row?.consecutive_send_failures ?? 1);
  });

  if (failures >= SEND_FAILURE_PAUSE_THRESHOLD) {
    await autoPause(pool, `Paused automatically after ${failures} failed WhatsApp sends in a row: ${safeSummary}`);
  }
}

/** New random id for a row (ids are TEXT primary keys). */
export function newId(): string {
  return randomUUID();
}
