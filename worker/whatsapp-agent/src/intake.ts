// Persists one inbound WhatsApp message, updates the contact and queues either
// an AI reply job, a deterministic handoff reply, or nothing (muted/human/paused).
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  humanHandoffReply,
  wantsHuman,
  wantsStart,
  wantsStop,
} from "../../../lib/whatsapp-agent/guardrails.ts";
import { defaultSettings, readSettingsJson } from "../../../lib/whatsapp-agent/settings.ts";
import type { AgentSettings, MessageKind } from "../../../lib/whatsapp-agent/types.ts";
import { createAlert, type AlertContact } from "./alerts.ts";
import { firstRow, withTransaction } from "./db.ts";
import type { InboundMessage } from "./inbound.ts";
import { cancelQueuedBotWork } from "./store.ts";

export type IntakeConfig = { jobDebounceMs: number };

export type IntakeOutcome = { duplicate: boolean; action: string };

type ContactRow = {
  id: string;
  remote_jid: string;
  phone: string | null;
  push_name: string | null;
  lead_status: string;
  bot_mode: string;
  business_type: string | null;
  shop_name: string | null;
  district: string | null;
  lead_summary: string;
};

function alertContact(contact: ContactRow): AlertContact {
  return {
    push_name: contact.push_name,
    phone: contact.phone,
    business_type: contact.business_type,
    shop_name: contact.shop_name,
    district: contact.district,
    lead_summary: contact.lead_summary,
  };
}

function mediaLabel(kind: MessageKind): string {
  switch (kind) {
    case "image":
      return "a photo";
    case "audio":
      return "an audio message";
    case "video":
      return "a video";
    case "document":
      return "a document";
    case "sticker":
      return "a sticker";
    default:
      return "an attachment or unsupported message";
  }
}

function singleLine(value: string, max: number): string {
  return value.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Runs the intake in one transaction. The contact row locks serialise messages from one chat. */
export async function storeInbound(
  pool: Pool,
  config: IntakeConfig,
  message: InboundMessage,
): Promise<IntakeOutcome> {
  return withTransaction(pool, async (client: PoolClient) => {
    const now = new Date();
    const inboundAt = message.timestamp > now ? now : message.timestamp;

    const contact = await firstRow<ContactRow>(
      client,
      `INSERT INTO whatsapp_agent.contacts
         (id, remote_jid, phone, push_name, last_inbound_at, last_message_at)
       VALUES ($1, $2, $3, $4, $5, $5)
       ON CONFLICT (remote_jid) DO UPDATE SET
         phone = COALESCE(EXCLUDED.phone, whatsapp_agent.contacts.phone),
         push_name = COALESCE(NULLIF(EXCLUDED.push_name, ''), whatsapp_agent.contacts.push_name),
         last_inbound_at = GREATEST(whatsapp_agent.contacts.last_inbound_at, EXCLUDED.last_inbound_at),
         last_message_at = GREATEST(whatsapp_agent.contacts.last_message_at, EXCLUDED.last_message_at),
         updated_at = NOW()
       RETURNING id, remote_jid, phone, push_name, lead_status, bot_mode,
                 business_type, shop_name, district, lead_summary`,
      [randomUUID(), message.remoteJid, message.phone, message.pushName, inboundAt],
    );
    if (!contact) throw new Error("contact upsert returned no row");

    const stored = await firstRow<{ id: string }>(
      client,
      `INSERT INTO whatsapp_agent.messages
         (id, contact_id, wa_message_id, direction, sender, kind, body, status, created_at)
       VALUES ($1, $2, $3, 'in', 'customer', $4, $5, 'received', $6)
       ON CONFLICT (wa_message_id) DO NOTHING
       RETURNING id`,
      [randomUUID(), contact.id, message.waMessageId, message.kind, message.body, inboundAt],
    );
    if (!stored) return { duplicate: true, action: "duplicate" };

    await client.query(
      `INSERT INTO whatsapp_agent.worker_state (id, last_inbound_at, updated_at)
       VALUES ('default', NOW(), NOW())
       ON CONFLICT (id) DO UPDATE SET last_inbound_at = NOW(), updated_at = NOW()`,
    );

    const settingsRow = await client.query(
      `SELECT published, paused FROM whatsapp_agent.settings WHERE id = 'default'`,
    );
    const row = settingsRow.rows[0] as { published?: unknown; paused?: unknown } | undefined;
    const parsed = readSettingsJson(row?.published);
    const settings: AgentSettings = parsed.ok ? parsed.value : defaultSettings();
    const paused = row?.paused === true;
    const outcome = (action: string): IntakeOutcome => ({ duplicate: false, action });

    // Media or unsupported message with no readable text: the assistant cannot
    // read it, so hand the chat to a person instead of guessing.
    if (!message.hasText) {
      if (contact.bot_mode === "muted") return outcome("muted_media");
      const wasBot = contact.bot_mode === "bot";
      await cancelQueuedBotWork(client, contact.id);
      await client.query(
        `UPDATE whatsapp_agent.contacts
         SET bot_mode = CASE WHEN bot_mode = 'muted' THEN 'muted' ELSE 'human' END,
             lead_status = CASE WHEN lead_status IN ('new', 'engaged') THEN 'warm' ELSE lead_status END,
             updated_at = NOW()
         WHERE id = $1`,
        [contact.id],
      );
      if (wasBot) {
        const label = mediaLabel(message.kind);
        await createAlert(
          client,
          {
            contactId: contact.id,
            kind: "handoff",
            title: `Customer sent ${label} — needs a person`,
            detail: `A customer message arrived with no readable text (${label}), so the assistant stepped back. Reply from Kodernet One.`,
            allowWhatsapp: true,
          },
          settings,
          alertContact(contact),
        );
      }
      return outcome(wasBot ? "media_handoff" : "media_stored");
    }

    if (wantsStop(message.body)) {
      await cancelQueuedBotWork(client, contact.id);
      await client.query(
        `UPDATE whatsapp_agent.contacts SET bot_mode = 'muted', updated_at = NOW() WHERE id = $1`,
        [contact.id],
      );
      return outcome("muted_by_customer");
    }

    let mode = contact.bot_mode;
    if (mode === "muted") {
      if (!wantsStart(message.body)) return outcome("muted");
      await client.query(
        `UPDATE whatsapp_agent.contacts SET bot_mode = 'bot', updated_at = NOW() WHERE id = $1`,
        [contact.id],
      );
      mode = "bot";
    }

    if (mode === "bot" && wantsHuman(message.body)) {
      await cancelQueuedBotWork(client, contact.id);
      const reply = humanHandoffReply(settings);
      if (!paused && settings.auto_reply_enabled) {
        const messageId = randomUUID();
        await client.query(
          `INSERT INTO whatsapp_agent.messages
             (id, contact_id, direction, sender, kind, body, status)
           VALUES ($1, $2, 'out', 'bot', 'text', $3, 'queued')`,
          [messageId, contact.id, reply],
        );
        await client.query(
          `INSERT INTO whatsapp_agent.outbox (id, contact_id, message_id, kind, to_number, body)
           VALUES ($1, $2, $3, 'reply', $4, $5)`,
          [randomUUID(), contact.id, messageId, contact.phone ?? contact.remote_jid, reply],
        );
      }
      await client.query(
        `UPDATE whatsapp_agent.contacts
         SET bot_mode = 'human',
             lead_status = CASE WHEN lead_status IN ('new', 'engaged') THEN 'warm' ELSE lead_status END,
             updated_at = NOW()
         WHERE id = $1`,
        [contact.id],
      );
      const excerpt = singleLine(message.body, 180);
      await createAlert(
        client,
        {
          contactId: contact.id,
          kind: "handoff",
          title: "Customer asked to talk to a person",
          detail: excerpt ? `Customer wrote: "${excerpt}"` : "Customer asked for a team member.",
          allowWhatsapp: true,
        },
        settings,
        alertContact(contact),
      );
      return outcome("human_handoff");
    }

    if (mode !== "bot") return outcome("human_mode");
    if (paused) return outcome("paused");
    if (!settings.auto_reply_enabled) return outcome("auto_reply_off");

    const payload = JSON.stringify({ message_id: stored.id });
    const debounced = await firstRow<{ id: string }>(
      client,
      `UPDATE whatsapp_agent.jobs
       SET payload = $2::jsonb,
           run_after = NOW() + ($3::int * INTERVAL '1 millisecond')
       WHERE contact_id = $1 AND kind = 'ai_reply' AND status = 'pending'
       RETURNING id`,
      [contact.id, payload, config.jobDebounceMs],
    );
    if (debounced) return outcome("job_debounced");

    await client.query(
      `INSERT INTO whatsapp_agent.jobs (id, kind, contact_id, payload, status, run_after)
       VALUES ($1, 'ai_reply', $2, $3::jsonb, 'pending', NOW() + ($4::int * INTERVAL '1 millisecond'))`,
      [randomUUID(), contact.id, payload, config.jobDebounceMs],
    );
    return outcome("job_enqueued");
  });
}
