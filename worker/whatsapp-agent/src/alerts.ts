// Admin alerts stored in Kodernet One and, when configured, sent by WhatsApp.
// Runs inside the caller's transaction.
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { displayNumber } from "../../../lib/whatsapp-agent/phone.ts";
import type { AgentSettings } from "../../../lib/whatsapp-agent/types.ts";

export type AlertKind = "hot_lead" | "handoff" | "failure" | "info";

export type AlertContact = {
  push_name: string | null;
  phone: string | null;
  business_type: string | null;
  shop_name: string | null;
  district: string | null;
  lead_summary: string;
};

export type AlertInput = {
  contactId: string | null;
  kind: AlertKind;
  title: string;
  detail: string;
  /**
   * Whether this alert may be sent to the alert WhatsApp number. Hot-lead
   * alerts also require the owner's `alert_on_hot_leads` setting.
   */
  allowWhatsapp: boolean;
};

export type CreatedAlert = { id: string; notify: "queued" | "skipped" };

function oneLine(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const HEADINGS: Record<AlertKind, string> = {
  hot_lead: "HOT LEAD",
  handoff: "HUMAN HANDOFF",
  failure: "BOT ALERT",
  info: "NOTICE",
};

/** Plain WhatsApp text for the owner's alert number. No secrets, no internal ids. */
export function alertWhatsappBody(
  input: AlertInput,
  settings: AgentSettings,
  contact: AlertContact | null,
): string {
  const lines: string[] = [`${oneLine(settings.business_name, 60) || "Kodernet"} WhatsApp assistant — ${HEADINGS[input.kind]}`];
  const title = oneLine(input.title, 120);
  if (title) lines.push(title);

  if (contact) {
    const who = [oneLine(contact.shop_name, 60), oneLine(contact.business_type, 60)].filter((part) => part !== "").join(" · ");
    const details: string[] = [];
    if (who) details.push(who);
    if (contact.district) details.push(`District: ${oneLine(contact.district, 60)}`);
    if (contact.push_name) details.push(`Contact: ${oneLine(contact.push_name, 60)}`);
    if (contact.phone) details.push(displayNumber(contact.phone));
    if (details.length > 0) lines.push(details.join(" | "));
    const summary = oneLine(contact.lead_summary, 200);
    if (summary) lines.push(summary);
  }

  const detail = oneLine(input.detail, 220);
  if (detail) lines.push(detail);
  if (contact) lines.push("Open Kodernet One → WhatsApp Agent to follow up.");
  return lines.join("\n").slice(0, 1000);
}

/**
 * Inserts an alert row and, if the owner set an alert WhatsApp number and the
 * alert is allowed to notify, queues an outbox row of kind `alert`.
 */
export async function createAlert(
  client: PoolClient,
  input: AlertInput,
  settings: AgentSettings,
  contact: AlertContact | null,
): Promise<CreatedAlert> {
  const id = randomUUID();
  const title = oneLine(input.title, 160) || "Alert";
  const detail = oneLine(input.detail, 1000);
  const notifyNumber = settings.alert_whatsapp_number;
  const notify =
    input.allowWhatsapp &&
    notifyNumber !== "" &&
    (input.kind !== "hot_lead" || settings.alert_on_hot_leads) &&
    (input.kind === "hot_lead" || input.kind === "handoff" || input.kind === "failure");

  await client.query(
    `INSERT INTO whatsapp_agent.alerts (id, contact_id, kind, title, detail, notify_status)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, input.contactId, input.kind, title, detail, notify ? "queued" : "skipped"],
  );

  if (notify) {
    const body = alertWhatsappBody(input, settings, contact);
    await client.query(
      `INSERT INTO whatsapp_agent.outbox (id, contact_id, alert_id, kind, to_number, body)
       VALUES ($1, $2, $3, 'alert', $4, $5)`,
      [randomUUID(), input.contactId, id, notifyNumber, body],
    );
    await client.query(
      `INSERT INTO whatsapp_agent.worker_state (id, last_alert_at, updated_at)
       VALUES ('default', NOW(), NOW())
       ON CONFLICT (id) DO UPDATE SET last_alert_at = NOW(), updated_at = NOW()`,
    );
  }

  return { id, notify: notify ? "queued" : "skipped" };
}
