// Database work for the WhatsApp agent admin panel. Every query is parameterised.
// Personal data (phone numbers, transcripts, lead notes) stays in its tables and
// is never written to admin_audit.
import { randomUUID } from "node:crypto";
import { getPool } from "../db.ts";
import {
  buildCatalogContext,
  type CatalogItemRow,
  type CatalogPackageRow,
  type FaqEntryRow,
} from "../whatsapp-agent/catalog.ts";
import type { LeadFieldsInput } from "../whatsapp-agent/admin-input.ts";
import type { ParsedFaqRow } from "../whatsapp-agent/faq-import.ts";
import type { AgentSettings, CatalogContext, LeadStatus } from "../whatsapp-agent/types.ts";

type Queryable = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number | null }>;
};

function poolClient(): Queryable {
  return getPool() as unknown as Queryable;
}

/** Runs `work` on one checked-out connection inside BEGIN/COMMIT. */
async function withTransaction<T>(work: (client: Queryable) => Promise<T>): Promise<T> {
  const raw = await getPool().connect();
  try {
    await raw.query("BEGIN");
    const result = await work(raw as unknown as Queryable);
    await raw.query("COMMIT");
    return result;
  } catch (error) {
    await raw.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    raw.release();
  }
}

function first<T>(rows: unknown[]): T | undefined {
  return rows[0] as T | undefined;
}

export type SettingsRow = {
  draft: unknown;
  published: unknown;
  published_at: string | null;
  published_by: string | null;
  paused: boolean;
  paused_reason: string | null;
  paused_at: string | null;
  updated_at: string | null;
};

const SETTINGS_COLUMNS = `draft, published, published_at, published_by, paused, paused_reason, paused_at, updated_at`;

export async function readAgentSettingsRow(): Promise<SettingsRow | null> {
  const result = await poolClient().query(
    `SELECT ${SETTINGS_COLUMNS} FROM whatsapp_agent.settings WHERE id = 'default'`,
  );
  return first<SettingsRow>(result.rows) ?? null;
}

export type SaveDraftResult = { draft: AgentSettings; updated_at: string | null };

export async function saveDraftSettings(settings: AgentSettings): Promise<SaveDraftResult> {
  const result = await poolClient().query(
    `INSERT INTO whatsapp_agent.settings (id, draft, updated_at)
     VALUES ('default', $1::jsonb, NOW())
     ON CONFLICT (id) DO UPDATE SET draft = EXCLUDED.draft, updated_at = NOW()
     RETURNING draft, updated_at`,
    [JSON.stringify(settings)],
  );
  const row = first<{ draft: AgentSettings; updated_at: string | null }>(result.rows);
  return { draft: row?.draft ?? settings, updated_at: row?.updated_at ?? null };
}

export type PublishResult = {
  published: AgentSettings;
  published_at: string | null;
  published_by: string | null;
};

export async function publishSettings(settings: AgentSettings, actorId: string): Promise<PublishResult> {
  const result = await poolClient().query(
    `INSERT INTO whatsapp_agent.settings (id, draft, published, published_at, published_by, updated_at)
     VALUES ('default', $1::jsonb, $1::jsonb, NOW(), $2, NOW())
     ON CONFLICT (id) DO UPDATE
     SET draft = EXCLUDED.draft, published = EXCLUDED.published, published_at = NOW(),
         published_by = $2, updated_at = NOW()
     RETURNING published, published_at, published_by`,
    [JSON.stringify(settings), actorId],
  );
  const row = first<PublishResult>(result.rows);
  return {
    published: row?.published ?? settings,
    published_at: row?.published_at ?? null,
    published_by: row?.published_by ?? actorId,
  };
}

/** Cancels pending AI jobs and queued bot replies (not staff or alert sends). */
async function cancelBotWork(client: Queryable, contactId?: string): Promise<void> {
  const byContact = contactId === undefined ? "" : " AND contact_id = $1";
  const values = contactId === undefined ? [] : [contactId];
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

export type PausedResult = {
  paused: boolean;
  paused_reason: string | null;
  paused_at: string | null;
};

export async function setAgentPaused(paused: boolean, reason: string | null): Promise<PausedResult> {
  return withTransaction(async (client): Promise<PausedResult> => {
    const result = paused
      ? await client.query(
          `INSERT INTO whatsapp_agent.settings (id, paused, paused_reason, paused_at, updated_at)
           VALUES ('default', TRUE, $1, NOW(), NOW())
           ON CONFLICT (id) DO UPDATE
           SET paused = TRUE, paused_reason = $1,
               paused_at = CASE WHEN whatsapp_agent.settings.paused THEN COALESCE(whatsapp_agent.settings.paused_at, NOW()) ELSE NOW() END,
               updated_at = NOW()
           RETURNING paused, paused_reason, paused_at`,
          [reason],
        )
      : await client.query(
          `INSERT INTO whatsapp_agent.settings (id, paused, paused_reason, paused_at, updated_at)
           VALUES ('default', FALSE, NULL, NULL, NOW())
           ON CONFLICT (id) DO UPDATE
           SET paused = FALSE, paused_reason = NULL, paused_at = NULL, updated_at = NOW()
           RETURNING paused, paused_reason, paused_at`,
        );
    if (paused) {
      await cancelBotWork(client);
    } else {
      await client.query(
        `INSERT INTO whatsapp_agent.worker_state
           (id, consecutive_failures, consecutive_send_failures, last_error, updated_at)
         VALUES ('default', 0, 0, NULL, NOW())
         ON CONFLICT (id) DO UPDATE
         SET consecutive_failures = 0, consecutive_send_failures = 0, last_error = NULL, updated_at = NOW()`,
      );
    }
    return first<PausedResult>(result.rows) ?? { paused, paused_reason: reason, paused_at: null };
  });
}

export type ContactActionFailure = { ok: false; status: 404 | 409; reason: string };
export type SendStaffResult = { ok: true; messageId: string } | ContactActionFailure;
export type ContactActionResult = { ok: true } | ContactActionFailure;

type ContactLockRow = { id: string; phone: string | null; remote_jid: string; bot_mode: string };

async function lockContact(client: Queryable, contactId: string): Promise<ContactLockRow | undefined> {
  const result = await client.query(
    `SELECT id, phone, remote_jid, bot_mode
     FROM whatsapp_agent.contacts WHERE id = $1 FOR UPDATE`,
    [contactId],
  );
  return first<ContactLockRow>(result.rows);
}

export async function sendStaffMessage(
  contactId: string,
  body: string,
  actorId: string | null,
): Promise<SendStaffResult> {
  return withTransaction(async (client): Promise<SendStaffResult> => {
    const contact = await lockContact(client, contactId);
    if (!contact) return { ok: false, status: 404, reason: "There is no such conversation" };

    // The team is answering now; queued bot work for this chat must not go out.
    await cancelBotWork(client, contact.id);

    const messageId = randomUUID();
    await client.query(
      `INSERT INTO whatsapp_agent.messages
         (id, contact_id, direction, sender, kind, body, status)
       VALUES ($1, $2, 'out', 'staff', 'text', $3, 'queued')`,
      [messageId, contact.id, body],
    );
    await client.query(
      `INSERT INTO whatsapp_agent.outbox (id, contact_id, message_id, kind, to_number, body)
       VALUES ($1, $2, $3, 'staff', $4, $5)`,
      [randomUUID(), contact.id, messageId, contact.phone ?? contact.remote_jid, body],
    );
    await client.query(
      `UPDATE whatsapp_agent.contacts
       SET bot_mode = CASE WHEN bot_mode = 'muted' THEN 'muted' ELSE 'human' END,
           assigned_to = COALESCE(assigned_to, $2),
           last_outbound_at = NOW(),
           last_message_at = GREATEST(COALESCE(last_message_at, NOW()), NOW()),
           updated_at = NOW()
       WHERE id = $1`,
      [contact.id, actorId],
    );
    return { ok: true, messageId };
  });
}

export async function takeoverConversation(contactId: string, actorId: string | null): Promise<ContactActionResult> {
  return withTransaction(async (client): Promise<ContactActionResult> => {
    const contact = await lockContact(client, contactId);
    if (!contact) return { ok: false, status: 404, reason: "There is no such conversation" };
    await cancelBotWork(client, contact.id);
    await client.query(
      `UPDATE whatsapp_agent.contacts
       SET bot_mode = 'human',
           assigned_to = COALESCE(assigned_to, $2),
           lead_status = CASE WHEN lead_status IN ('new', 'engaged') THEN 'warm' ELSE lead_status END,
           updated_at = NOW()
       WHERE id = $1`,
      [contact.id, actorId],
    );
    return { ok: true };
  });
}

export async function returnConversationToBot(contactId: string): Promise<ContactActionResult> {
  return withTransaction(async (client): Promise<ContactActionResult> => {
    const contact = await lockContact(client, contactId);
    if (!contact) return { ok: false, status: 404, reason: "There is no such conversation" };
    await client.query(
      `UPDATE whatsapp_agent.contacts
       SET bot_mode = 'bot', assigned_to = NULL, updated_at = NOW()
       WHERE id = $1`,
      [contact.id],
    );
    return { ok: true };
  });
}

export async function muteConversation(contactId: string): Promise<ContactActionResult> {
  return withTransaction(async (client): Promise<ContactActionResult> => {
    const contact = await lockContact(client, contactId);
    if (!contact) return { ok: false, status: 404, reason: "There is no such conversation" };
    await cancelBotWork(client, contact.id);
    await client.query(
      `UPDATE whatsapp_agent.contacts SET bot_mode = 'muted', updated_at = NOW() WHERE id = $1`,
      [contact.id],
    );
    return { ok: true };
  });
}

export async function setLeadStatus(contactId: string, status: LeadStatus): Promise<ContactActionResult> {
  const result = await poolClient().query(
    `UPDATE whatsapp_agent.contacts SET lead_status = $2, updated_at = NOW() WHERE id = $1 RETURNING id`,
    [contactId, status],
  );
  if (result.rows.length === 0) return { ok: false, status: 404, reason: "There is no such conversation" };
  return { ok: true };
}

export async function saveLeadFields(contactId: string, fields: LeadFieldsInput): Promise<ContactActionResult> {
  const result = await poolClient().query(
    `UPDATE whatsapp_agent.contacts
     SET business_type = $2, shop_name = $3, district = $4, lead_summary = $5, notes = $6, updated_at = NOW()
     WHERE id = $1
     RETURNING id`,
    [contactId, fields.business_type, fields.shop_name, fields.district, fields.lead_summary, fields.notes],
  );
  if (result.rows.length === 0) return { ok: false, status: 404, reason: "There is no such conversation" };
  return { ok: true };
}

export async function ackAlert(alertId: string, actorId: string): Promise<ContactActionResult> {
  const updated = await poolClient().query(
    `UPDATE whatsapp_agent.alerts
     SET acknowledged_at = NOW(), acknowledged_by = $2
     WHERE id = $1 AND acknowledged_at IS NULL
     RETURNING id`,
    [alertId, actorId],
  );
  if (updated.rows.length > 0) return { ok: true };
  const existing = await poolClient().query(
    `SELECT acknowledged_at FROM whatsapp_agent.alerts WHERE id = $1`,
    [alertId],
  );
  if (existing.rows.length === 0) return { ok: false, status: 404, reason: "There is no such alert" };
  return { ok: true };
}

export type FaqImportResult = { ok: true; imported: number; hidden: number } | { ok: false; reason: string };

export async function commitFaqImport(rows: readonly ParsedFaqRow[]): Promise<FaqImportResult> {
  if (rows.length === 0) {
    return { ok: false, reason: "The FAQ tab gave no rows, so nothing was imported" };
  }
  return withTransaction(async (client): Promise<FaqImportResult> => {
    for (const row of rows) {
      await client.query(
        `INSERT INTO whatsapp_agent.faq_entries
           (id, code, topic, question, answer, language, enabled, source, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'sheet', NOW())
         ON CONFLICT (code) DO UPDATE
         SET topic = EXCLUDED.topic, question = EXCLUDED.question, answer = EXCLUDED.answer,
             language = EXCLUDED.language, enabled = EXCLUDED.enabled, source = 'sheet', updated_at = NOW()`,
        [randomUUID(), row.code, row.topic, row.question, row.answer, row.language, row.enabled],
      );
    }
    const codes = rows.map((row) => row.code);
    const hidden = await client.query(
      `UPDATE whatsapp_agent.faq_entries
       SET enabled = FALSE, updated_at = NOW()
       WHERE source = 'sheet' AND enabled = TRUE AND NOT (code = ANY($1::text[]))
       RETURNING id`,
      [codes],
    );
    return { ok: true, imported: rows.length, hidden: hidden.rows.length };
  });
}

export type FaqEntryView = {
  id: string;
  code: string;
  topic: string;
  question: string;
  answer: string;
  language: string;
  enabled: boolean;
  source: string;
  updated_at: string;
};

export async function listFaqEntries(): Promise<FaqEntryView[]> {
  const result = await poolClient().query(
    `SELECT id, code, topic, question, answer, language, enabled, source, updated_at
     FROM whatsapp_agent.faq_entries
     ORDER BY enabled DESC, topic, code
     LIMIT 500`,
  );
  return result.rows as FaqEntryView[];
}

const CATALOG_ITEMS_SQL = `
  SELECT id, code, kind, name, item_condition, description, price, features
  FROM catalog_items
  ORDER BY kind, name, code`;

const CATALOG_PACKAGES_SQL = `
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

const FAQ_ENTRIES_SQL = `
  SELECT code, topic, question, answer, language
  FROM whatsapp_agent.faq_entries
  WHERE enabled = TRUE
  ORDER BY topic, code
  LIMIT 100`;

/** Same approved context the worker uses: catalog items, packages and enabled FAQs. */
export async function loadAgentCatalog(): Promise<CatalogContext> {
  const client = poolClient();
  const [items, packages, faqs] = await Promise.all([
    client.query(CATALOG_ITEMS_SQL),
    client.query(CATALOG_PACKAGES_SQL),
    client.query(FAQ_ENTRIES_SQL),
  ]);
  return buildCatalogContext(
    items.rows as CatalogItemRow[],
    packages.rows as CatalogPackageRow[],
    faqs.rows as FaqEntryRow[],
  );
}

export type AgentUsageInput = {
  provider_id: string;
  provider_name: string;
  model: string;
  purpose: "test" | "provider_test";
  ok: boolean;
  latency_ms: number;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  guardrail: string | null;
  error: string | null;
};

function clean(value: string | null, max: number): string | null {
  if (value === null) return null;
  const text = value.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim();
  return text === "" ? null : text.slice(0, max);
}

/** Records an admin test call in ai_usage and updates the provider's last status. */
export async function recordAgentUsage(input: AgentUsageInput): Promise<void> {
  const client = poolClient();
  const error = clean(input.error, 300);
  const guardrail = clean(input.guardrail, 80);
  await client.query(
    `INSERT INTO whatsapp_agent.ai_usage
       (id, provider_id, provider_name, model, purpose, ok, latency_ms, prompt_tokens, completion_tokens, guardrail, error)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      randomUUID(),
      input.provider_id,
      clean(input.provider_name, 120) ?? "",
      clean(input.model, 160) ?? "",
      input.purpose,
      input.ok,
      Math.max(0, Math.round(input.latency_ms)),
      input.prompt_tokens,
      input.completion_tokens,
      guardrail,
      error,
    ],
  );
  if (input.ok) {
    await client.query(
      `UPDATE whatsapp_agent.ai_providers
       SET last_ok_at = NOW(), last_error_at = NULL, last_error = NULL
       WHERE id = $1`,
      [input.provider_id],
    );
  } else {
    await client.query(
      `UPDATE whatsapp_agent.ai_providers
       SET last_error_at = NOW(), last_error = $2
       WHERE id = $1`,
      [input.provider_id, error ?? guardrail ?? "request failed"],
    );
  }
}

export type ProviderRow = {
  id: string;
  name: string;
  preset: string;
  base_url: string;
  model: string;
  api_key_ciphertext: string;
  api_key_hint: string;
  enabled: boolean;
  position: number;
  rpm_limit: number;
  daily_limit: number;
  timeout_ms: number;
  temperature: string | number;
  last_ok_at: string | Date | null;
  last_error_at: string | Date | null;
  last_error: string | null;
  created_at: string | Date;
  updated_at: string | Date;
};

export async function listProviderRows(): Promise<ProviderRow[]> {
  const result = await poolClient().query(
    `SELECT * FROM whatsapp_agent.ai_providers ORDER BY position, created_at`,
  );
  return result.rows as ProviderRow[];
}

export async function getProviderRow(id: string): Promise<ProviderRow | null> {
  const result = await poolClient().query(`SELECT * FROM whatsapp_agent.ai_providers WHERE id = $1`, [id]);
  return first<ProviderRow>(result.rows) ?? null;
}

export type ProviderWrite = {
  name: string;
  preset: string;
  base_url: string;
  model: string;
  api_key_ciphertext: string;
  api_key_hint: string;
  enabled: boolean;
  position: number;
  rpm_limit: number;
  daily_limit: number;
  timeout_ms: number;
  temperature: number;
};

export type ProviderWriteResult = { ok: true; provider: ProviderRow } | { ok: false; status: 404 | 409; reason: string };

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "23505";
}

export async function insertProvider(input: ProviderWrite): Promise<ProviderWriteResult> {
  try {
    const result = await poolClient().query(
      `INSERT INTO whatsapp_agent.ai_providers
         (id, name, preset, base_url, model, api_key_ciphertext, api_key_hint, enabled, position,
          rpm_limit, daily_limit, timeout_ms, temperature)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        randomUUID(),
        input.name,
        input.preset,
        input.base_url,
        input.model,
        input.api_key_ciphertext,
        input.api_key_hint,
        input.enabled,
        input.position,
        input.rpm_limit,
        input.daily_limit,
        input.timeout_ms,
        input.temperature.toFixed(2),
      ],
    );
    const provider = first<ProviderRow>(result.rows);
    if (!provider) return { ok: false, status: 409, reason: "The provider could not be saved" };
    return { ok: true, provider };
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { ok: false, status: 409, reason: "A provider with that name already exists" };
    }
    throw error;
  }
}

export async function updateProvider(id: string, input: ProviderWrite): Promise<ProviderWriteResult> {
  try {
    const result = await poolClient().query(
      `UPDATE whatsapp_agent.ai_providers
       SET name = $2, preset = $3, base_url = $4, model = $5, api_key_ciphertext = $6, api_key_hint = $7,
           enabled = $8, position = $9, rpm_limit = $10, daily_limit = $11, timeout_ms = $12,
           temperature = $13, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        input.name,
        input.preset,
        input.base_url,
        input.model,
        input.api_key_ciphertext,
        input.api_key_hint,
        input.enabled,
        input.position,
        input.rpm_limit,
        input.daily_limit,
        input.timeout_ms,
        input.temperature.toFixed(2),
      ],
    );
    const provider = first<ProviderRow>(result.rows);
    if (!provider) return { ok: false, status: 404, reason: "There is no such provider" };
    return { ok: true, provider };
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { ok: false, status: 409, reason: "A provider with that name already exists" };
    }
    throw error;
  }
}

export async function deleteProvider(id: string): Promise<{ ok: true; name: string } | { ok: false }> {
  const result = await poolClient().query(
    `DELETE FROM whatsapp_agent.ai_providers WHERE id = $1 RETURNING name`,
    [id],
  );
  const row = first<{ name: string }>(result.rows);
  return row ? { ok: true, name: row.name } : { ok: false };
}

export type WorkerStateRow = {
  instance_name: string;
  version: string;
  heartbeat_at: string | null;
  started_at: string | null;
  evolution_connected: boolean | null;
  evolution_checked_at: string | null;
  last_inbound_at: string | null;
  last_reply_at: string | null;
  last_alert_at: string | null;
  consecutive_failures: number;
  consecutive_send_failures: number;
  last_error: string | null;
};

export type AgentOverviewStats = {
  contacts: number;
  awaiting_reply: number;
  hot_leads: number;
  human_chats: number;
  open_alerts: number;
  inbound_24h: number;
  bot_replies_24h: number;
  outbox_pending: number;
  providers_enabled: number;
  faqs_enabled: number;
};

export async function loadWorkerState(): Promise<WorkerStateRow | null> {
  const result = await poolClient().query(
    `SELECT instance_name, version, heartbeat_at, started_at, evolution_connected, evolution_checked_at,
            last_inbound_at, last_reply_at, last_alert_at, consecutive_failures, consecutive_send_failures,
            last_error
     FROM whatsapp_agent.worker_state WHERE id = 'default'`,
  );
  return first<WorkerStateRow>(result.rows) ?? null;
}

export async function loadAgentOverviewStats(): Promise<AgentOverviewStats> {
  const result = await poolClient().query(
    `SELECT
       (SELECT COUNT(*)::int FROM whatsapp_agent.contacts) AS contacts,
       (SELECT COUNT(*)::int FROM whatsapp_agent.contacts c
         WHERE COALESCE((SELECT m.direction FROM whatsapp_agent.messages m
                          WHERE m.contact_id = c.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1), 'out') = 'in') AS awaiting_reply,
       (SELECT COUNT(*)::int FROM whatsapp_agent.contacts WHERE lead_status = 'hot') AS hot_leads,
       (SELECT COUNT(*)::int FROM whatsapp_agent.contacts WHERE bot_mode = 'human') AS human_chats,
       (SELECT COUNT(*)::int FROM whatsapp_agent.alerts WHERE acknowledged_at IS NULL) AS open_alerts,
       (SELECT COUNT(*)::int FROM whatsapp_agent.messages
         WHERE direction = 'in' AND created_at > NOW() - INTERVAL '24 hours') AS inbound_24h,
       (SELECT COUNT(*)::int FROM whatsapp_agent.messages
         WHERE direction = 'out' AND sender = 'bot' AND created_at > NOW() - INTERVAL '24 hours') AS bot_replies_24h,
       (SELECT COUNT(*)::int FROM whatsapp_agent.outbox WHERE status = 'pending') AS outbox_pending,
       (SELECT COUNT(*)::int FROM whatsapp_agent.ai_providers WHERE enabled = TRUE) AS providers_enabled,
       (SELECT COUNT(*)::int FROM whatsapp_agent.faq_entries WHERE enabled = TRUE) AS faqs_enabled`,
  );
  const row = first<AgentOverviewStats>(result.rows);
  return (
    row ?? {
      contacts: 0,
      awaiting_reply: 0,
      hot_leads: 0,
      human_chats: 0,
      open_alerts: 0,
      inbound_24h: 0,
      bot_replies_24h: 0,
      outbox_pending: 0,
      providers_enabled: 0,
      faqs_enabled: 0,
    }
  );
}

export type ConversationListFilter = "all" | "awaiting" | "hot" | "human" | "bot" | "muted";

export const CONVERSATION_FILTERS: readonly ConversationListFilter[] = [
  "all",
  "awaiting",
  "hot",
  "human",
  "bot",
  "muted",
];

export type ConversationListItem = {
  id: string;
  remote_jid: string;
  phone: string | null;
  push_name: string | null;
  lead_status: string;
  bot_mode: string;
  assigned_to: string | null;
  assigned_name: string | null;
  language: string | null;
  business_type: string | null;
  shop_name: string | null;
  district: string | null;
  lead_summary: string;
  notes: string;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  last_message_at: string | null;
  created_at: string;
  last_direction: string | null;
  last_sender: string | null;
  last_body: string | null;
  last_message_created_at: string | null;
};

function likePattern(query: string): string {
  return `%${query.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
}

export async function listConversations(options: {
  filter: ConversationListFilter;
  query: string;
  limit: number;
  offset: number;
}): Promise<ConversationListItem[]> {
  const where: string[] = [];
  const values: unknown[] = [];
  const param = (value: unknown): string => {
    values.push(value);
    return `$${values.length}`;
  };

  if (options.filter === "awaiting") where.push("lm.direction = 'in'");
  else if (options.filter === "hot") where.push("c.lead_status = 'hot'");
  else if (options.filter === "human") where.push("c.bot_mode = 'human'");
  else if (options.filter === "bot") where.push("c.bot_mode = 'bot'");
  else if (options.filter === "muted") where.push("c.bot_mode = 'muted'");

  if (options.query !== "") {
    const pattern = param(likePattern(options.query));
    where.push(
      `(c.shop_name ILIKE ${pattern} OR c.business_type ILIKE ${pattern} OR c.push_name ILIKE ${pattern}
        OR c.district ILIKE ${pattern} OR c.phone ILIKE ${pattern} OR c.remote_jid ILIKE ${pattern}
        OR c.lead_summary ILIKE ${pattern} OR c.notes ILIKE ${pattern})`,
    );
  }

  const limit = param(options.limit);
  const offset = param(options.offset);
  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const result = await poolClient().query(
    `SELECT c.id, c.remote_jid, c.phone, c.push_name, c.lead_status, c.bot_mode, c.assigned_to,
            su.name AS assigned_name, c.language, c.business_type, c.shop_name, c.district, c.lead_summary,
            c.notes, c.last_inbound_at, c.last_outbound_at, c.last_message_at, c.created_at,
            lm.direction AS last_direction, lm.sender AS last_sender, lm.body AS last_body,
            lm.created_at AS last_message_created_at
     FROM whatsapp_agent.contacts c
     LEFT JOIN staff_users su ON su.id = c.assigned_to
     LEFT JOIN LATERAL (
       SELECT direction, sender, body, created_at
       FROM whatsapp_agent.messages m
       WHERE m.contact_id = c.id
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT 1
     ) lm ON TRUE
     ${whereSql}
     ORDER BY COALESCE(lm.created_at, c.last_message_at, c.created_at) DESC
     LIMIT ${limit} OFFSET ${offset}`,
    values,
  );
  return result.rows as ConversationListItem[];
}

export type ConversationMessage = {
  id: string;
  wa_message_id: string | null;
  direction: string;
  sender: string;
  kind: string;
  body: string;
  status: string;
  provider_id: string | null;
  model: string | null;
  latency_ms: number | null;
  guardrail: string | null;
  error: string | null;
  created_at: string;
  sent_at: string | null;
};

export type ConversationAlert = {
  id: string;
  kind: string;
  title: string;
  detail: string;
  notify_status: string;
  acknowledged_at: string | null;
  created_at: string;
};

export async function getConversationDetail(contactId: string): Promise<{
  contact: ConversationListItem | null;
  messages: ConversationMessage[];
  alerts: ConversationAlert[];
}> {
  const client = poolClient();
  const contactResult = await client.query(
    `SELECT c.id, c.remote_jid, c.phone, c.push_name, c.lead_status, c.bot_mode, c.assigned_to,
            su.name AS assigned_name, c.language, c.business_type, c.shop_name, c.district, c.lead_summary,
            c.notes, c.last_inbound_at, c.last_outbound_at, c.last_message_at, c.created_at,
            NULL::text AS last_direction, NULL::text AS last_sender, NULL::text AS last_body,
            NULL::timestamptz AS last_message_created_at
     FROM whatsapp_agent.contacts c
     LEFT JOIN staff_users su ON su.id = c.assigned_to
     WHERE c.id = $1`,
    [contactId],
  );
  const contact = first<ConversationListItem>(contactResult.rows) ?? null;
  if (!contact) return { contact: null, messages: [], alerts: [] };

  const messages = await client.query(
    `SELECT * FROM (
       SELECT id, wa_message_id, direction, sender, kind, body, status, provider_id, model,
              latency_ms, guardrail, error, created_at, sent_at
       FROM whatsapp_agent.messages
       WHERE contact_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 300
     ) recent
     ORDER BY created_at ASC, id ASC`,
    [contactId],
  );
  const alerts = await client.query(
    `SELECT id, kind, title, detail, notify_status, acknowledged_at, created_at
     FROM whatsapp_agent.alerts
     WHERE contact_id = $1
     ORDER BY created_at DESC
     LIMIT 20`,
    [contactId],
  );
  return {
    contact,
    messages: messages.rows as ConversationMessage[],
    alerts: alerts.rows as ConversationAlert[],
  };
}

export type AlertListItem = {
  id: string;
  contact_id: string | null;
  kind: string;
  title: string;
  detail: string;
  notify_status: string;
  notified_at: string | null;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  created_at: string;
  shop_name: string | null;
  business_type: string | null;
  push_name: string | null;
  phone: string | null;
  district: string | null;
  lead_status: string | null;
};

export async function listAlerts(options: { all: boolean; limit: number }): Promise<{
  alerts: AlertListItem[];
  open_count: number;
}> {
  const client = poolClient();
  const alerts = await client.query(
    `SELECT a.id, a.contact_id, a.kind, a.title, a.detail, a.notify_status, a.notified_at,
            a.acknowledged_at, a.acknowledged_by, a.created_at,
            c.shop_name, c.business_type, c.push_name, c.phone, c.district, c.lead_status
     FROM whatsapp_agent.alerts a
     LEFT JOIN whatsapp_agent.contacts c ON c.id = a.contact_id
     WHERE ($1::boolean = TRUE OR a.acknowledged_at IS NULL)
     ORDER BY a.created_at DESC
     LIMIT $2`,
    [options.all, options.limit],
  );
  const count = await client.query(
    `SELECT COUNT(*)::int AS n FROM whatsapp_agent.alerts WHERE acknowledged_at IS NULL`,
  );
  const row = first<{ n: number }>(count.rows);
  return { alerts: alerts.rows as AlertListItem[], open_count: Number(row?.n ?? 0) };
}
