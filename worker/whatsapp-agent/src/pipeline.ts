// The AI reply job: loads published settings, approved catalog facts and the
// chat history, asks the provider router for one answer, then saves the lead,
// queues the reply for sending and raises hot-lead / handoff alerts.
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { LEAD_AREAS } from "../../../lib/whatsapp-agent/lead.ts";
import { loadRouterProviders } from "../../../lib/whatsapp-agent/providers-db.ts";
import { generateWithFallback, type RouterProvider } from "../../../lib/whatsapp-agent/router.ts";
import { defaultSettings, readSettingsJson } from "../../../lib/whatsapp-agent/settings.ts";
import type {
  AgentOutput,
  AgentSettings,
  ChatHistoryMessage,
  CustomerProfile,
  LeadStatus,
} from "../../../lib/whatsapp-agent/types.ts";
import { createAlert, type AlertContact } from "./alerts.ts";
import { firstRow, queryFn, rows, withTransaction } from "./db.ts";
import { logFailure, logInfo } from "./log.ts";
import {
  cancelQueuedBotWork,
  loadCatalogContext,
  loadPublishedBot,
  recordAiFailure,
} from "./store.ts";
import { recordUsage } from "./usage.ts";

export type ClaimedJob = { id: string; contactId: string; attempts: number };

type ContactRow = {
  id: string;
  remote_jid: string;
  phone: string | null;
  push_name: string | null;
  lead_status: string;
  bot_mode: string;
  language: string | null;
  business_type: string | null;
  shop_name: string | null;
  district: string | null;
  lead_summary: string;
};

type MessageRow = {
  id: string;
  direction: string;
  sender: string | null;
  body: string;
  created_at: Date | string;
};

const CONTACT_COLUMNS = `id, remote_jid, phone, push_name, lead_status, bot_mode, language,
  business_type, shop_name, district, lead_summary`;

const HISTORY_FETCH_LIMIT = 40;

const DISTRICT_LOOKUP: ReadonlyMap<string, string> = new Map(
  LEAD_AREAS.map((area) => [area.toLowerCase(), area as string]),
);

/** Canonical district name when the model's text matches a Sri Lankan district. */
export function normalizeDistrict(value: string): string {
  const text = value.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  if (text === "") return "";
  const withoutSuffix = text.replace(/\s+district\.?$/i, "").trim();
  return DISTRICT_LOOKUP.get(withoutSuffix.toLowerCase()) ?? text;
}

function alertContactFromContact(contact: ContactRow | null, overrides?: Partial<AlertContact>): AlertContact {
  return {
    push_name: overrides?.push_name ?? contact?.push_name ?? null,
    phone: overrides?.phone ?? contact?.phone ?? null,
    business_type: overrides?.business_type ?? contact?.business_type ?? null,
    shop_name: overrides?.shop_name ?? contact?.shop_name ?? null,
    district: overrides?.district ?? contact?.district ?? null,
    lead_summary: overrides?.lead_summary ?? contact?.lead_summary ?? "",
  };
}

function safeNote(value: string, max = 300): string {
  return value.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Claims one due AI job atomically. Returns null when nothing is due. */
export async function claimNextJob(pool: Pool): Promise<ClaimedJob | null> {
  return withTransaction(pool, async (client) => {
    const claimed = await firstRow<{ id: string; contact_id: string; attempts: number | string }>(
      client,
      `WITH candidate AS (
         SELECT id
         FROM whatsapp_agent.jobs
         WHERE kind = 'ai_reply' AND status = 'pending' AND run_after <= NOW()
         ORDER BY run_after, created_at
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE whatsapp_agent.jobs j
       SET status = 'processing', attempts = j.attempts + 1, locked_at = NOW()
       FROM candidate
       WHERE j.id = candidate.id
       RETURNING j.id, j.contact_id, j.attempts`,
    );
    if (!claimed) return null;
    return { id: claimed.id, contactId: claimed.contact_id, attempts: Number(claimed.attempts) };
  });
}

/** Moves a job to done/failed if it is still the one this worker claimed. */
async function finishJob(
  pool: Pool,
  jobId: string,
  status: "done" | "failed",
  note: string,
): Promise<void> {
  await pool.query(
    `UPDATE whatsapp_agent.jobs
     SET status = $2, last_error = $3, finished_at = NOW()
     WHERE id = $1 AND status = 'processing'`,
    [jobId, status, safeNote(note)],
  );
}

async function currentPublished(client: PoolClient): Promise<{ settings: AgentSettings; paused: boolean }> {
  const row = await firstRow<{ published?: unknown; paused?: unknown }>(
    client,
    `SELECT published, paused FROM whatsapp_agent.settings WHERE id = 'default'`,
  );
  const parsed = readSettingsJson(row?.published);
  return { settings: parsed.ok ? parsed.value : defaultSettings(), paused: row?.paused === true };
}

/**
 * The contact reached the daily bot-reply limit: stop replying in this chat,
 * hand it to the team and alert them once.
 */
async function applyDailyLimitHandoff(pool: Pool, job: ClaimedJob, limit: number): Promise<void> {
  const result = await withTransaction(pool, async (client) => {
    const contact = await firstRow<ContactRow>(
      client,
      `SELECT ${CONTACT_COLUMNS} FROM whatsapp_agent.contacts WHERE id = $1 FOR UPDATE`,
      [job.contactId],
    );
    if (!contact || contact.bot_mode !== "bot") return "skipped: chat is no longer on the bot";
    const current = await currentPublished(client);
    if (current.paused) return "skipped: paused";

    await cancelQueuedBotWork(client, contact.id);
    await client.query(
      `UPDATE whatsapp_agent.contacts
       SET bot_mode = 'human',
           lead_status = CASE WHEN lead_status IN ('new', 'engaged') THEN 'warm' ELSE lead_status END,
           updated_at = NOW()
       WHERE id = $1`,
      [contact.id],
    );
    await createAlert(
      client,
      {
        contactId: contact.id,
        kind: "handoff",
        title: "Daily bot reply limit reached",
        detail: `This chat already received ${limit} bot replies today. A team member should continue the conversation.`,
        allowWhatsapp: true,
      },
      current.settings,
      alertContactFromContact(contact),
    );
    await client.query(
      `UPDATE whatsapp_agent.jobs
       SET status = 'done', last_error = 'handed off: daily bot reply limit', finished_at = NOW()
       WHERE id = $1 AND status = 'processing'`,
      [job.id],
    );
    return "handed off: daily limit";
  });
  logInfo(`[job] ${result}`);
}

/**
 * Saves the approved AI answer and lead fields in one transaction, re-checking
 * that the chat is still on the bot and that the bot is not paused.
 */
async function applyReply(
  pool: Pool,
  job: ClaimedJob,
  output: AgentOutput,
  provider: Pick<RouterProvider, "id" | "name" | "model">,
  latencyMs: number,
): Promise<void> {
  const result = await withTransaction(pool, async (client) => {
    const contact = await firstRow<ContactRow>(
      client,
      `SELECT ${CONTACT_COLUMNS} FROM whatsapp_agent.contacts WHERE id = $1 FOR UPDATE`,
      [job.contactId],
    );
    if (!contact) return "skipped: contact not found";
    const current = await currentPublished(client);
    if (current.paused) return "skipped: paused";
    if (!current.settings.auto_reply_enabled) return "skipped: auto reply is off";
    if (contact.bot_mode !== "bot") return `skipped: chat is ${contact.bot_mode}`;

    const previousStatus = contact.lead_status as LeadStatus;
    const locked = previousStatus === "customer" || previousStatus === "not_interested";

    let nextStatus: LeadStatus = previousStatus;
    if (!locked) {
      if (output.hot_lead) nextStatus = "hot";
      else if (output.handoff && (previousStatus === "new" || previousStatus === "engaged")) nextStatus = "warm";
      else if (previousStatus === "new") nextStatus = "engaged";
    }

    const finalBusiness = output.lead.business_type !== "" ? output.lead.business_type.slice(0, 160) : contact.business_type;
    const finalShop = output.lead.shop_name !== "" ? output.lead.shop_name.slice(0, 160) : contact.shop_name;
    const normalizedDistrict = normalizeDistrict(output.lead.district);
    const finalDistrict = normalizedDistrict !== "" ? normalizedDistrict : contact.district;
    const finalSummary = (output.lead.summary || contact.lead_summary || "").slice(0, 800);
    const nextLanguage = output.language !== "other" ? output.language : contact.language;
    const handoff = output.handoff;
    const nextMode = handoff ? "human" : "bot";
    const becomesHot = output.hot_lead && !locked && previousStatus !== "hot";

    const messageId = randomUUID();
    await client.query(
      `INSERT INTO whatsapp_agent.messages
         (id, contact_id, direction, sender, kind, body, status, provider_id, model, latency_ms, guardrail)
       VALUES ($1, $2, 'out', 'bot', 'text', $3, 'queued', $4, $5, $6, 'ok')`,
      [messageId, contact.id, output.reply, provider.id, provider.model, Math.max(0, Math.round(latencyMs))],
    );
    const outboxId = randomUUID();
    await client.query(
      `INSERT INTO whatsapp_agent.outbox (id, contact_id, message_id, kind, to_number, body)
       VALUES ($1, $2, $3, 'reply', $4, $5)`,
      [outboxId, contact.id, messageId, contact.phone ?? contact.remote_jid, output.reply],
    );

    if (handoff) {
      // The handoff reply above is kept; everything else queued for this chat is stale.
      await client.query(
        `UPDATE whatsapp_agent.jobs
         SET status = 'failed', last_error = 'handed to team', finished_at = NOW()
         WHERE contact_id = $1 AND kind = 'ai_reply' AND status = 'pending' AND id <> $2`,
        [contact.id, job.id],
      );
      await client.query(
        `WITH cancelled AS (
           UPDATE whatsapp_agent.outbox
           SET status = 'cancelled'
           WHERE contact_id = $1 AND kind = 'reply' AND status = 'pending' AND id <> $2
           RETURNING message_id
         )
         UPDATE whatsapp_agent.messages m
         SET status = 'skipped'
         WHERE m.id IN (SELECT message_id FROM cancelled WHERE message_id IS NOT NULL)
           AND m.status = 'queued'`,
        [contact.id, outboxId],
      );
    }

    await client.query(
      `UPDATE whatsapp_agent.contacts
       SET lead_status = $2, bot_mode = $3, language = COALESCE($4, language),
           business_type = $5, shop_name = $6, district = $7, lead_summary = $8, updated_at = NOW()
       WHERE id = $1`,
      [contact.id, nextStatus, nextMode, nextLanguage, finalBusiness, finalShop, finalDistrict, finalSummary],
    );

    const alertContact = alertContactFromContact(contact, {
      business_type: finalBusiness,
      shop_name: finalShop,
      district: finalDistrict,
      lead_summary: finalSummary,
    });

    if (handoff) {
      await createAlert(
        client,
        {
          contactId: contact.id,
          kind: "handoff",
          title: "Customer needs a team member",
          detail: output.handoff_reason || "The assistant handed this chat to the team.",
          allowWhatsapp: true,
        },
        current.settings,
        alertContact,
      );
    }
    if (becomesHot) {
      const title = finalShop
        ? `Hot lead: ${finalShop}`
        : finalBusiness
          ? `Hot lead: ${finalBusiness}`
          : "Hot lead — ready to buy";
      await createAlert(
        client,
        {
          contactId: contact.id,
          kind: "hot_lead",
          title,
          detail: output.hot_reason || finalSummary || "Clear buying intent shown in chat.",
          allowWhatsapp: true,
        },
        current.settings,
        alertContact,
      );
    }

    await client.query(
      `UPDATE whatsapp_agent.jobs SET status = 'done', last_error = NULL, finished_at = NOW()
       WHERE id = $1 AND status = 'processing'`,
      [job.id],
    );
    await client.query(
      `INSERT INTO whatsapp_agent.worker_state (id, last_reply_at, consecutive_failures, last_error, updated_at)
       VALUES ('default', NOW(), 0, NULL, NOW())
       ON CONFLICT (id) DO UPDATE
       SET last_reply_at = NOW(), consecutive_failures = 0, last_error = NULL, updated_at = NOW()`,
    );
    return handoff ? "reply queued (handoff)" : "reply queued";
  });

  logInfo(`[job] ${result}${result.startsWith("reply queued") ? ` via ${provider.name}` : ""}`);
}

/** Runs one claimed AI job. Never throws to the caller. */
export async function processJob(pool: Pool, job: ClaimedJob): Promise<void> {
  try {
    const bot = await loadPublishedBot(queryFn(pool));
    if (bot.paused) {
      await finishJob(pool, job.id, "done", "skipped: paused");
      return;
    }
    if (!bot.settings.auto_reply_enabled) {
      await finishJob(pool, job.id, "done", "skipped: auto reply is off");
      return;
    }

    const contact = await firstRow<ContactRow>(
      pool,
      `SELECT ${CONTACT_COLUMNS} FROM whatsapp_agent.contacts WHERE id = $1`,
      [job.contactId],
    );
    if (!contact) {
      await finishJob(pool, job.id, "failed", "contact not found");
      return;
    }
    if (contact.bot_mode !== "bot") {
      await finishJob(pool, job.id, "done", `skipped: chat is ${contact.bot_mode}`);
      return;
    }

    const historyLimit = Math.min(HISTORY_FETCH_LIMIT, bot.settings.history_messages + 10);
    const messages = await rows<MessageRow>(
      pool,
      `SELECT id, direction, sender, body, created_at
       FROM whatsapp_agent.messages
       WHERE contact_id = $1 AND body <> ''
       ORDER BY created_at DESC, id DESC
       LIMIT $2`,
      [contact.id, historyLimit],
    );
    const latestIndex = messages.findIndex((message) => message.direction === "in");
    if (latestIndex < 0) {
      await finishJob(pool, job.id, "done", "skipped: nothing to answer");
      return;
    }
    if (latestIndex > 0) {
      // A newer outbound message exists, so this inbound was already answered.
      await finishJob(pool, job.id, "done", "skipped: already answered");
      return;
    }
    const incoming = messages[0];
    const history: ChatHistoryMessage[] = messages
      .slice(1, 1 + bot.settings.history_messages)
      .reverse()
      .map((message) => ({
        direction: message.direction === "out" ? ("out" as const) : ("in" as const),
        sender: message.sender ?? (message.direction === "out" ? "bot" : "customer"),
        body: message.body,
        created_at: message.created_at instanceof Date ? message.created_at.toISOString() : String(message.created_at),
      }));

    const today = await firstRow<{ count: number | string }>(
      pool,
      `SELECT COUNT(*)::int AS count
       FROM whatsapp_agent.messages
       WHERE contact_id = $1 AND direction = 'out' AND sender = 'bot'
         AND created_at >= (date_trunc('day', NOW() AT TIME ZONE 'Asia/Colombo') AT TIME ZONE 'Asia/Colombo')`,
      [contact.id],
    );
    if (Number(today?.count ?? 0) >= bot.settings.max_ai_replies_per_day) {
      await applyDailyLimitHandoff(pool, job, bot.settings.max_ai_replies_per_day);
      return;
    }

    const catalog = await loadCatalogContext(queryFn(pool));
    if (catalog.items.length === 0) {
      const reason = "the approved catalog is empty";
      await finishJob(pool, job.id, "failed", reason);
      await recordAiFailure(pool, reason);
      logInfo(`[job] failed: ${reason}`);
      return;
    }
    if (catalog.approvedPriceKeys.length === 0) {
      const reason = "the approved catalog has no prices";
      await finishJob(pool, job.id, "failed", reason);
      await recordAiFailure(pool, reason);
      logInfo(`[job] failed: ${reason}`);
      return;
    }

    const profile: CustomerProfile = {
      push_name: contact.push_name,
      business_type: contact.business_type,
      shop_name: contact.shop_name,
      district: contact.district,
      lead_status: contact.lead_status,
      lead_summary: contact.lead_summary,
      language: contact.language,
    };

    const providers = await loadRouterProviders(queryFn(pool));
    const result = await generateWithFallback(providers, {
      settings: bot.settings,
      catalog,
      profile,
      history,
      incoming: incoming.body,
    }, {
      onResult: async (attempt) => {
        try {
          await recordUsage(pool, {
            provider_id: attempt.provider_id,
            provider_name: attempt.provider_name,
            model: attempt.model,
            purpose: "reply",
            ok: attempt.ok,
            latency_ms: attempt.latency_ms,
            prompt_tokens: attempt.prompt_tokens,
            completion_tokens: attempt.completion_tokens,
            guardrail: attempt.guardrail || null,
            error: attempt.ok ? null : attempt.error || attempt.outcome,
          });
        } catch (error) {
          logFailure("usage record", error);
        }
      },
    });

    if (!result.ok) {
      const lastAttempt = result.attempts[result.attempts.length - 1];
      const summary =
        result.reason === "no_providers"
          ? "no enabled AI provider with a readable API key"
          : result.reason === "rate_limited"
            ? "all AI providers are at their rate limits"
            : lastAttempt?.error || "all AI providers failed";
      await finishJob(pool, job.id, "failed", summary);
      await recordAiFailure(pool, summary);
      logInfo(`[job] failed: ${safeNote(summary, 160)}`);
      return;
    }

    await applyReply(pool, job, result.output, result.provider, result.latency_ms);
  } catch (error) {
    logFailure("ai job", error);
    // Infrastructure error (for example the database dropped): retry a few
    // times before giving up, without counting it as an AI failure.
    await pool
      .query(
        `UPDATE whatsapp_agent.jobs
         SET status = CASE WHEN attempts >= 4 THEN 'failed' ELSE 'pending' END,
             last_error = 'worker error',
             run_after = NOW() + INTERVAL '15 seconds',
             locked_at = NULL,
             finished_at = CASE WHEN attempts >= 4 THEN NOW() ELSE NULL END
         WHERE id = $1 AND status = 'processing'`,
        [job.id],
      )
      .catch(() => undefined);
  }
}
