// Validation for admin actions on the WhatsApp agent. Pure module.
import { cleanIncoming } from "./prompt.ts";
import { LEAD_STATUSES, type LeadStatus } from "./types.ts";

export const MAX_STAFF_MESSAGE_CHARS = 4000;
export const MAX_PAUSE_REASON_CHARS = 200;
export const DEFAULT_PAUSE_REASON = "Paused by the Kodernet team";

export type LeadFieldsInput = {
  business_type: string;
  shop_name: string;
  district: string;
  lead_summary: string;
  notes: string;
};

export type ConversationAction =
  | { action: "send"; body: string }
  | { action: "takeover" }
  | { action: "return_to_bot" }
  | { action: "mute" }
  | { action: "set_status"; status: LeadStatus }
  | { action: "save_lead"; fields: LeadFieldsInput };

export type ParseResult<T> = { ok: true; value: T } | { ok: false; reason: string };

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function oneLine(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function leadText(value: unknown, label: string, max: number): string | { reason: string } {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return { reason: `${label} must be text` };
  const text = value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (text.length > max) return { reason: `${label} must be at most ${max} characters` };
  return text;
}

/** Validates one conversation action sent by the admin panel. */
export function parseConversationAction(body: unknown): ParseResult<ConversationAction> {
  const input = record(body);
  const action = typeof input.action === "string" ? input.action : "";

  if (action === "takeover") return { ok: true, value: { action: "takeover" } };
  if (action === "return_to_bot") return { ok: true, value: { action: "return_to_bot" } };
  if (action === "mute") return { ok: true, value: { action: "mute" } };

  if (action === "send") {
    if (typeof input.body !== "string") return { ok: false, reason: "Write a message to send" };
    const text = input.body
      .replace(/\r\n?/g, "\n")
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (text === "") return { ok: false, reason: "Write a message to send" };
    if (text.length > MAX_STAFF_MESSAGE_CHARS) {
      return { ok: false, reason: `The message must be at most ${MAX_STAFF_MESSAGE_CHARS} characters` };
    }
    return { ok: true, value: { action: "send", body: text } };
  }

  if (action === "set_status") {
    const status = LEAD_STATUSES.find((candidate) => candidate === input.status);
    if (!status) return { ok: false, reason: `The lead status must be one of: ${LEAD_STATUSES.join(", ")}` };
    return { ok: true, value: { action: "set_status", status } };
  }

  if (action === "save_lead") {
    const fields = record(input.fields);
    const businessType = leadText(fields.business_type, "Business type", 160);
    if (typeof businessType !== "string") return { ok: false, reason: businessType.reason };
    const shopName = leadText(fields.shop_name, "Shop name", 160);
    if (typeof shopName !== "string") return { ok: false, reason: shopName.reason };
    const district = leadText(fields.district, "District", 80);
    if (typeof district !== "string") return { ok: false, reason: district.reason };
    const summary = leadText(fields.lead_summary, "Lead summary", 800);
    if (typeof summary !== "string") return { ok: false, reason: summary.reason };
    const notes = leadText(fields.notes, "Notes", 2000);
    if (typeof notes !== "string") return { ok: false, reason: notes.reason };
    return {
      ok: true,
      value: {
        action: "save_lead",
        fields: {
          business_type: businessType,
          shop_name: shopName,
          district,
          lead_summary: summary,
          notes,
        },
      },
    };
  }

  return { ok: false, reason: "Unknown conversation action" };
}

export type PauseInput = { paused: boolean; reason: string | null };

/** Validates the pause/resume switch. */
export function parsePauseInput(body: unknown): ParseResult<PauseInput> {
  const input = record(body);
  if (typeof input.paused !== "boolean") return { ok: false, reason: "paused must be true or false" };
  if (!input.paused) return { ok: true, value: { paused: false, reason: null } };
  if (input.reason !== undefined && input.reason !== null && typeof input.reason !== "string") {
    return { ok: false, reason: "reason must be text" };
  }
  const reason = oneLine(input.reason, MAX_PAUSE_REASON_CHARS) || DEFAULT_PAUSE_REASON;
  return { ok: true, value: { paused: true, reason } };
}

export type TestInput = { message: string; providerId: string | null };

/** Validates the "test the draft" message. */
export function parseTestInput(body: unknown): ParseResult<TestInput> {
  const input = record(body);
  if (typeof input.message !== "string") return { ok: false, reason: "Write a test customer message" };
  const message = cleanIncoming(input.message);
  if (message === "") return { ok: false, reason: "Write a test customer message" };
  let providerId: string | null = null;
  if (input.provider_id !== undefined && input.provider_id !== null && input.provider_id !== "") {
    if (typeof input.provider_id !== "string" || input.provider_id.length > 100) {
      return { ok: false, reason: "provider_id is not valid" };
    }
    providerId = input.provider_id;
  }
  return { ok: true, value: { message, providerId } };
}
