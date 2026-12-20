// Parses Evolution API (v2 Baileys) webhook payloads into customer messages.
// Pure module: no database, network or logging. Never keeps the payload's
// `apikey` field and never returns it to callers.
import { isIgnoredJid, phoneFromJid } from "../../../lib/whatsapp-agent/phone.ts";
import type { MessageKind } from "../../../lib/whatsapp-agent/types.ts";

export type InboundMessage = {
  waMessageId: string;
  /** JID to send replies to (normally `94...@s.whatsapp.net`). */
  remoteJid: string;
  phone: string | null;
  pushName: string | null;
  kind: MessageKind;
  /** Text, caption or empty for media without text. */
  body: string;
  /** False when the customer sent media or an unsupported message with no readable text. */
  hasText: boolean;
  timestamp: Date;
};

export type ParsedWebhook =
  | { kind: "messages"; messages: InboundMessage[]; ignored: number }
  | { kind: "connection"; connected: boolean | null }
  | { kind: "ignore"; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** "MESSAGES_UPSERT", "messages.upsert" and "messages-upsert" all become "messages.upsert". */
export function normalizeEvent(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().toLowerCase().replace(/[_-]/g, ".");
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

function cleanSingleLine(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const WRAPPERS = [
  "ephemeralMessage",
  "viewOnceMessage",
  "viewOnceMessageV2",
  "viewOnceMessageV2Extension",
  "documentWithCaptionMessage",
  "editedMessage",
] as const;

/** Looks inside disappearing/view-once/caption wrappers for the real message. */
function unwrap(raw: Record<string, unknown>): Record<string, unknown> {
  let message = raw;
  for (let depth = 0; depth < 4; depth++) {
    const wrapper = WRAPPERS.find((key) => isRecord(message[key]));
    if (!wrapper) break;
    const inner = (message[wrapper] as Record<string, unknown>).message;
    if (!isRecord(inner)) break;
    message = inner;
  }
  return message;
}

const IGNORED_KEYS = new Set([
  "reactionMessage",
  "encReactionMessage",
  "protocolMessage",
  "pollUpdateMessage",
  "keepInChatMessage",
  "pinInChatMessage",
  "senderKeyDistributionMessage",
  "messageContextInfo",
  "deviceSentMessage",
]);

function stringField(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function classify(message: Record<string, unknown>): { kind: MessageKind; body: string } {
  if (isRecord(message.imageMessage)) {
    return { kind: "image", body: cleanText(message.imageMessage.caption, 4000) };
  }
  if (isRecord(message.videoMessage)) {
    return { kind: "video", body: cleanText(message.videoMessage.caption, 4000) };
  }
  if (isRecord(message.ptvMessage)) {
    return { kind: "video", body: cleanText(message.ptvMessage.caption, 4000) };
  }
  if (isRecord(message.audioMessage)) {
    return { kind: "audio", body: "" };
  }
  if (isRecord(message.documentMessage)) {
    return { kind: "document", body: cleanText(message.documentMessage.caption, 4000) };
  }
  if (isRecord(message.stickerMessage)) {
    return { kind: "sticker", body: "" };
  }
  if (typeof message.conversation === "string") {
    return { kind: "text", body: cleanText(message.conversation, 4000) };
  }
  if (isRecord(message.extendedTextMessage)) {
    return { kind: "text", body: cleanText(message.extendedTextMessage.text, 4000) };
  }
  if (isRecord(message.buttonsResponseMessage)) {
    return { kind: "text", body: cleanText(message.buttonsResponseMessage.selectedDisplayText, 4000) };
  }
  if (isRecord(message.templateButtonReplyMessage)) {
    return { kind: "text", body: cleanText(message.templateButtonReplyMessage.selectedDisplayText, 4000) };
  }
  if (isRecord(message.listResponseMessage)) {
    return { kind: "text", body: cleanText(message.listResponseMessage.title, 4000) };
  }
  return { kind: "other", body: "" };
}

/** WhatsApp timestamps are seconds (sometimes milliseconds). Odd values fall back to now. */
export function parseWaTimestamp(value: unknown, nowMs: number): Date {
  let ms = nowMs;
  if (typeof value === "number" && Number.isFinite(value)) {
    ms = Math.abs(value) > 1_000_000_000_000 ? value : value * 1000;
  } else if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const numeric = Number(value.trim());
    ms = numeric > 1_000_000_000_000 ? numeric : numeric * 1000;
  }
  const oldest = nowMs - 7 * 24 * 60 * 60 * 1000;
  const newest = nowMs + 5 * 60 * 1000;
  if (!Number.isFinite(ms) || ms < oldest || ms > newest) ms = nowMs;
  return new Date(Math.round(ms));
}

/** Returns null for messages that are never a customer's incoming chat message. */
export function parseMessage(raw: unknown, now: Date = new Date()): InboundMessage | null {
  if (!isRecord(raw) || !isRecord(raw.key)) return null;
  const key = raw.key;
  if (key.fromMe === true) return null;

  const messageId = stringField(key.id).trim();
  if (messageId === "" || messageId.length > 200 || /[\r\n]/.test(messageId)) return null;

  let remoteJid = stringField(key.remoteJid).trim();
  const alt = stringField(key.remoteJidAlt).trim();
  // Evolution replaces @lid with remoteJidAlt before the webhook; do it again
  // defensively for older builds so replies go to a real phone JID.
  if (remoteJid.toLowerCase().endsWith("@lid") && alt !== "") remoteJid = alt;
  if (remoteJid === "" || remoteJid.length > 200 || isIgnoredJid(remoteJid)) return null;

  if (!isRecord(raw.message)) return null;
  const message = unwrap(raw.message);
  const contentKeys = Object.keys(message).filter((name) => !IGNORED_KEYS.has(name));
  if (contentKeys.length === 0) return null;

  const { kind, body } = classify(message);
  // A text-shaped message with no readable text is not a customer message.
  if (kind === "text" && body === "") return null;
  const pushName = cleanSingleLine(raw.pushName, 80);

  return {
    waMessageId: messageId,
    remoteJid,
    phone: phoneFromJid(remoteJid),
    pushName: pushName === "" ? null : pushName,
    kind,
    body,
    hasText: body !== "",
    timestamp: parseWaTimestamp(raw.messageTimestamp, now.getTime()),
  };
}

function collectRawMessages(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  if (!isRecord(data)) return [];
  if ("key" in data) return [data];
  if (Array.isArray(data.messages)) return data.messages;
  return [];
}

function connectionState(data: unknown): boolean | null {
  if (typeof data === "string") {
    const value = data.trim().toLowerCase();
    if (value === "") return null;
    return value === "open";
  }
  if (!isRecord(data)) return null;
  const instance = isRecord(data.instance) ? data.instance : null;
  const state = instance ? instance.state : data.state;
  if (typeof state !== "string" || state.trim() === "") return null;
  return state.trim().toLowerCase() === "open";
}

/**
 * The webhook receiver calls this for every POST body. `configuredInstance`
 * makes sure webhooks from any other Evolution instance are ignored.
 */
export function parseWebhook(
  payload: unknown,
  configuredInstance: string,
  now: Date = new Date(),
): ParsedWebhook {
  if (!isRecord(payload)) return { kind: "ignore", reason: "not_an_object" };
  const event = normalizeEvent(payload.event);
  const instance = typeof payload.instance === "string" ? payload.instance : "";
  if (event === "" || instance === "") return { kind: "ignore", reason: "missing_fields" };
  if (instance !== configuredInstance) return { kind: "ignore", reason: "other_instance" };

  if (event === "connection.update") {
    return { kind: "connection", connected: connectionState(payload.data) };
  }
  if (event !== "messages.upsert") return { kind: "ignore", reason: "unsupported_event" };

  const rawList = collectRawMessages(payload.data);
  const messages: InboundMessage[] = [];
  let ignored = 0;
  for (const raw of rawList) {
    const parsed = parseMessage(raw, now);
    if (parsed) messages.push(parsed);
    else ignored += 1;
  }
  return { kind: "messages", messages, ignored };
}
