// Tests for the standalone WhatsApp worker helpers that need no database.
import assert from "node:assert/strict";
import test from "node:test";
import { alertWhatsappBody } from "../worker/whatsapp-agent/src/alerts.ts";
import {
  MIN_SECRET_LENGTH,
  readEvolutionConfig,
  readWorkerConfig,
  type WorkerConfig,
} from "../worker/whatsapp-agent/src/config.ts";
import { extractSentMessageId } from "../worker/whatsapp-agent/src/evolution.ts";
import { parseMessage, parseWaTimestamp, parseWebhook } from "../worker/whatsapp-agent/src/inbound.ts";
import { normalizeDistrict } from "../worker/whatsapp-agent/src/pipeline.ts";
import { tokenMatches } from "../worker/whatsapp-agent/src/server.ts";
import { defaultSettings } from "../lib/whatsapp-agent/settings.ts";
import {
  buildWebhookUrl,
  readWorkerPublicUrl,
  redactWebhookUrl,
} from "../worker/whatsapp-agent/scripts/set-webhook.ts";

const INSTANCE = "kodernet-whatsapp-bot";
const NOW = new Date("2026-12-21T05:00:00.000Z");

function rawMessage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    key: { remoteJid: "94771234567@s.whatsapp.net", fromMe: false, id: "WA-MSG-1" },
    pushName: "Nimal",
    message: { conversation: "How much is Kodernet POS?" },
    messageTimestamp: 1766289990,
    ...overrides,
  };
}

function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    event: "messages.upsert",
    instance: INSTANCE,
    data: rawMessage(),
    apikey: "must-not-leak",
    ...overrides,
  };
}

test("parseWebhook reads a text message on the configured instance", () => {
  const parsed = parseWebhook(payload(), INSTANCE, NOW);
  assert.equal(parsed.kind, "messages");
  if (parsed.kind !== "messages") return;
  assert.equal(parsed.ignored, 0);
  assert.equal(parsed.messages.length, 1);
  const message = parsed.messages[0];
  assert.equal(message.waMessageId, "WA-MSG-1");
  assert.equal(message.remoteJid, "94771234567@s.whatsapp.net");
  assert.equal(message.phone, "94771234567");
  assert.equal(message.pushName, "Nimal");
  assert.equal(message.kind, "text");
  assert.equal(message.body, "How much is Kodernet POS?");
  assert.equal(message.hasText, true);
  assert.ok(!JSON.stringify(message).includes("must-not-leak"));
});

test("parseWebhook ignores other instances, events and malformed payloads", () => {
  assert.deepEqual(parseWebhook(payload({ instance: "another-instance" }), INSTANCE, NOW), {
    kind: "ignore",
    reason: "other_instance",
  });
  assert.deepEqual(parseWebhook(payload({ event: "MESSAGES_UPDATE" }), INSTANCE, NOW), {
    kind: "ignore",
    reason: "unsupported_event",
  });
  assert.equal(parseWebhook(null, INSTANCE, NOW).kind, "ignore");
  assert.equal(parseWebhook({ event: "messages.upsert" }, INSTANCE, NOW).kind, "ignore");
});

test("parseWebhook reads connection updates in upper, lower or dashed event names", () => {
  for (const event of ["CONNECTION_UPDATE", "connection.update", "connection-update"]) {
    const started = parseWebhook(payload({ event, data: { instance: { state: "open" } } }), INSTANCE, NOW);
    assert.deepEqual(started, { kind: "connection", connected: true });
  }
  const down = parseWebhook(payload({ event: "connection.update", data: { state: "close" } }), INSTANCE, NOW);
  assert.deepEqual(down, { kind: "connection", connected: false });
  const unknown = parseWebhook(payload({ event: "connection.update", data: {} }), INSTANCE, NOW);
  assert.deepEqual(unknown, { kind: "connection", connected: null });
});

test("parseWebhook skips own, group, empty and protocol messages", () => {
  const bodies = [
    rawMessage({ key: { remoteJid: "94771234567@s.whatsapp.net", fromMe: true, id: "A" } }),
    rawMessage({ key: { remoteJid: "120363000000000000@g.us", fromMe: false, id: "B" } }),
    rawMessage({ key: { remoteJid: "94771234567@s.whatsapp.net", fromMe: false, id: "" } }),
    rawMessage({ message: { protocolMessage: { type: 0 } } }),
    rawMessage({ message: { reactionMessage: { text: "👍" } } }),
    rawMessage({ message: {} }),
    rawMessage({ message: { conversation: "   " } }),
  ];
  const parsed = parseWebhook(payload({ data: { messages: bodies } }), INSTANCE, NOW);
  assert.equal(parsed.kind, "messages");
  if (parsed.kind !== "messages") return;
  assert.equal(parsed.messages.length, 0);
  assert.equal(parsed.ignored, bodies.length);
});

test("parseWebhook reads media captions and bare media", () => {
  const photo = rawMessage({
    key: { remoteJid: "94771234567@s.whatsapp.net", fromMe: false, id: "IMG-1" },
    message: { imageMessage: { caption: "This is my shop" } },
  });
  const audio = rawMessage({
    key: { remoteJid: "94771234567@s.whatsapp.net", fromMe: false, id: "AUD-1" },
    message: { audioMessage: { seconds: 5 } },
  });
  const parsed = parseWebhook(payload({ data: [photo, audio] }), INSTANCE, NOW);
  assert.equal(parsed.kind, "messages");
  if (parsed.kind !== "messages") return;
  assert.equal(parsed.messages.length, 2);
  assert.equal(parsed.messages[0].kind, "image");
  assert.equal(parsed.messages[0].body, "This is my shop");
  assert.equal(parsed.messages[0].hasText, true);
  assert.equal(parsed.messages[1].kind, "audio");
  assert.equal(parsed.messages[1].body, "");
  assert.equal(parsed.messages[1].hasText, false);
});

test("parseWebhook unwraps disappearing messages and replaces @lid with remoteJidAlt", () => {
  const lid = rawMessage({
    key: {
      remoteJid: "123456789012345@lid",
      remoteJidAlt: "94770001111@s.whatsapp.net",
      fromMe: false,
      id: "LID-1",
    },
    message: {
      ephemeralMessage: {
        message: { extendedTextMessage: { text: "  Need a printer too  " } },
      },
    },
  });
  const parsed = parseWebhook(payload({ data: lid }), INSTANCE, NOW);
  assert.equal(parsed.kind, "messages");
  if (parsed.kind !== "messages") return;
  assert.equal(parsed.messages.length, 1);
  const message = parsed.messages[0];
  assert.equal(message.remoteJid, "94770001111@s.whatsapp.net");
  assert.equal(message.phone, "94770001111");
  assert.equal(message.kind, "text");
  assert.equal(message.body, "Need a printer too");
});

test("parseMessage returns null for non-objects and validates timestamps", () => {
  assert.equal(parseMessage(null, NOW), null);
  assert.equal(parseMessage("text", NOW), null);
  const nowMs = NOW.getTime();
  const waSeconds = Math.floor(nowMs / 1000) - 60;
  assert.equal(parseWaTimestamp(waSeconds, nowMs).getTime(), waSeconds * 1000);
  assert.equal(parseWaTimestamp(waSeconds * 1000, nowMs).getTime(), waSeconds * 1000);
  assert.equal(parseWaTimestamp(String(waSeconds), nowMs).getTime(), waSeconds * 1000);
  assert.equal(parseWaTimestamp("not-a-date", nowMs).getTime(), nowMs);
  assert.equal(parseWaTimestamp(0, nowMs).getTime(), nowMs);
});

test("extractSentMessageId accepts the shapes Evolution may return", () => {
  assert.equal(extractSentMessageId({ key: { id: "M1" } }), "M1");
  assert.equal(extractSentMessageId({ data: { key: { id: "M2" } } }), "M2");
  assert.equal(extractSentMessageId({ response: { key: { id: "M3" } } }), "M3");
  assert.equal(extractSentMessageId({ data: { id: "M4" } }), "M4");
  assert.equal(extractSentMessageId({ key: { id: "   " } }), null);
  assert.equal(extractSentMessageId(null), null);
  assert.equal(extractSentMessageId("M5"), null);
});

test("tokenMatches compares tokens without length shortcuts", () => {
  assert.equal(tokenMatches("abcdef", "abcdef"), true);
  assert.equal(tokenMatches("abcdef", "abcdeg"), false);
  assert.equal(tokenMatches("abc", "abcdef"), false);
  assert.equal(tokenMatches("", "abcdef"), false);
});

const VALID_ENV = {
  DATABASE_URL: "postgres://worker:pw@localhost:5432/kodernetone",
  EVOLUTION_API_URL: "https://evolution.example.com/",
  EVOLUTION_API_KEY: "evo-key",
  WHATSAPP_AGENT_SECRET: "s".repeat(MIN_SECRET_LENGTH),
  WEBHOOK_TOKEN: "t".repeat(16),
};

test("readWorkerConfig applies safe defaults", () => {
  const loaded = readWorkerConfig(VALID_ENV);
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  const config: WorkerConfig = loaded.value;
  assert.equal(config.evolutionUrl, "https://evolution.example.com");
  assert.equal(config.evolutionInstance, "kodernet-whatsapp-bot");
  assert.equal(config.port, 8080);
  assert.equal(config.host, "0.0.0.0");
  assert.equal(config.sendMinIntervalMs, 2500);
  assert.equal(config.pollMs, 1000);
  assert.equal(config.healthCheckMs, 60_000);
  assert.equal(config.jobDebounceMs, 1500);
  assert.equal(config.databaseCaCert, undefined);
});

test("readWorkerConfig reports all configuration problems together", () => {
  const loaded = readWorkerConfig({
    DATABASE_URL: "mysql://wrong",
    EVOLUTION_API_URL: "ftp://wrong",
    EVOLUTION_API_KEY: "",
    EVOLUTION_INSTANCE: "bad instance!",
    WHATSAPP_AGENT_SECRET: "short",
    WEBHOOK_TOKEN: "tiny",
    WORKER_PORT: "99999",
    SEND_MIN_INTERVAL_MS: "-1",
  });
  assert.equal(loaded.ok, false);
  if (loaded.ok) return;
  const joined = loaded.errors.join(" | ");
  assert.match(joined, /DATABASE_URL must start with postgres/);
  assert.match(joined, /EVOLUTION_API_URL must be an http\(s\) URL/);
  assert.match(joined, /EVOLUTION_API_KEY is required/);
  assert.match(joined, /EVOLUTION_INSTANCE may only contain/);
  assert.match(joined, /WHATSAPP_AGENT_SECRET must be at least 32/);
  assert.match(joined, /WEBHOOK_TOKEN must be at least 16/);
  assert.match(joined, /WORKER_PORT must be between/);
  assert.match(joined, /SEND_MIN_INTERVAL_MS must be a whole number/);
});

test("readEvolutionConfig normalizes the instance and requires a valid URL", () => {
  const missing = readEvolutionConfig({});
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.deepEqual(missing.errors, ["EVOLUTION_API_URL is required", "EVOLUTION_API_KEY is required"]);
  }
  const ok = readEvolutionConfig({ EVOLUTION_API_URL: "http://127.0.0.1:8080", EVOLUTION_API_KEY: "k" });
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.value.evolutionInstance, "kodernet-whatsapp-bot");
});

test("set-webhook helpers build and redact the webhook URL safely", () => {
  assert.equal(readWorkerPublicUrl({ WORKER_PUBLIC_URL: "https://wa-bot.example.com/" }), "https://wa-bot.example.com");
  assert.equal(readWorkerPublicUrl({ WORKER_PUBLIC_URL: "http://wa-bot.example.com" }), null);
  assert.equal(readWorkerPublicUrl({ WORKER_PUBLIC_URL: "http://127.0.0.1:8080" }), "http://127.0.0.1:8080");
  assert.equal(readWorkerPublicUrl({ WORKER_PUBLIC_URL: "https://wa-bot.example.com/path" }), null);
  assert.equal(readWorkerPublicUrl({ WORKER_PUBLIC_URL: "https://user:pass@wa-bot.example.com" }), null);
  assert.equal(readWorkerPublicUrl({}), null);

  const token = "tok en/with?chars";
  const url = buildWebhookUrl("https://wa-bot.example.com", token);
  assert.equal(url, "https://wa-bot.example.com/webhook?token=tok%20en%2Fwith%3Fchars");
  const redacted = redactWebhookUrl(url, token);
  assert.ok(!redacted.includes(token));
  assert.ok(!redacted.includes(encodeURIComponent(token)));
  assert.match(redacted, /token=\*\*\*/);
});

test("normalizeDistrict canonicalizes known Sri Lankan districts", () => {
  assert.equal(normalizeDistrict("colombo"), "Colombo");
  assert.equal(normalizeDistrict("  Jaffna District "), "Jaffna");
  assert.equal(normalizeDistrict("Nuwara Eliya"), "Nuwara Eliya");
  assert.equal(normalizeDistrict(""), "");
  assert.equal(normalizeDistrict("Somewhere Else"), "Somewhere Else");
});

test("alertWhatsappBody includes lead context and never internal ids", () => {
  const body = alertWhatsappBody(
    {
      contactId: "internal-uuid-should-not-appear",
      kind: "hot_lead",
      title: "Hot lead: Nimal Stores",
      detail: "Wants Pro Online and a printer today.",
      allowWhatsapp: true,
    },
    defaultSettings(),
    {
      push_name: "Nimal",
      phone: "94771234567",
      business_type: "Grocery",
      shop_name: "Nimal Stores",
      district: "Colombo",
      lead_summary: "Needs 2 counters.",
    },
  );
  assert.match(body, /HOT LEAD/);
  assert.match(body, /Hot lead: Nimal Stores/);
  assert.match(body, /Grocery/);
  assert.match(body, /District: Colombo/);
  assert.match(body, /\+94 77 123 4567/);
  assert.match(body, /Open Kodernet One/);
  assert.ok(!body.includes("internal-uuid"));
});
