// Bot settings: defaults and draft validation. Pure module.
import { normalizeWhatsappNumber } from "./phone.ts";
import type { AgentSettings } from "./types.ts";

export const DEFAULT_PERSONA = `Kodernet sells Kodernet POS, a point-of-sale system for Sri Lankan shops, restaurants, cafés, groceries, supermarkets, pharmacies, salons, hardware stores and other small businesses. You are a friendly, practical sales assistant talking on WhatsApp.

How to sell:
- Understand the business first: what they sell or do, how many counters or branches, and what they want the POS to handle. Keep it natural; do not interrogate.
- Recommend the simplest Kodernet POS edition that fits (Mobile, Basic, Pro Offline, Pro Online or Pro Max) and only the hardware that suits their setup (printer, scanner, cash drawer, label or weighing scale, PC or touch machine).
- Explain features from the approved catalog in plain words and tie them to the customer's needs.
- When comparing editions, quote only the listed prices. Never invent step-up totals, bundles, discounts or offers.
- Mention that the Kodernet team can arrange a demo and installation. When the customer shows real buying intent, ask for a good time to be contacted or their location/district.
- Always be honest: if a fact is not in the approved information, say you will check with the team instead of guessing.`;

export const DEFAULT_SETTINGS: Readonly<AgentSettings> = {
  agent_name: "Kodernet Assistant",
  business_name: "Kodernet",
  persona: DEFAULT_PERSONA,
  working_hours: "9:00 AM – 6:00 PM, Monday to Saturday (Sri Lanka time)",
  outside_hours_note:
    "Our team replies during working hours. I can help you right away; if the team needs to follow up, they will message you during working hours.",
  alert_on_hot_leads: true,
  alert_whatsapp_number: "",
  auto_reply_enabled: true,
  max_reply_chars: 900,
  history_messages: 12,
  max_ai_replies_per_day: 40,
  handoff_message: "Sure — I'll pass this to a Kodernet team member. They will message you here as soon as they can.",
};

export function defaultSettings(): AgentSettings {
  return { ...DEFAULT_SETTINGS };
}

export type SettingsParseResult =
  | { ok: true; value: AgentSettings }
  | { ok: false; reason: string };

function readString(
  input: Record<string, unknown>,
  key: keyof AgentSettings,
  label: string,
  min: number,
  max: number,
): string | { reason: string } {
  const raw = input[key];
  const value = raw === undefined || raw === null ? (DEFAULT_SETTINGS[key] as string) : typeof raw === "string" ? raw.trim() : null;
  if (value === null) return { reason: `${label} must be text` };
  if (value.length < min) {
    return { reason: min === 1 ? `${label} is required` : `${label} needs at least ${min} characters` };
  }
  if (value.length > max) return { reason: `${label} must be at most ${max} characters` };
  return value;
}

function readOptionalString(
  input: Record<string, unknown>,
  key: keyof AgentSettings,
  label: string,
  max: number,
): string | { reason: string } {
  const raw = input[key];
  const value = raw === undefined || raw === null ? (DEFAULT_SETTINGS[key] as string) : typeof raw === "string" ? raw.trim() : null;
  if (value === null) return { reason: `${label} must be text` };
  if (value.length > max) return { reason: `${label} must be at most ${max} characters` };
  return value;
}

function readInt(
  input: Record<string, unknown>,
  key: keyof AgentSettings,
  label: string,
  min: number,
  max: number,
): number | { reason: string } {
  const raw = input[key] === undefined || input[key] === null ? DEFAULT_SETTINGS[key] : input[key];
  if (typeof raw !== "number" || !Number.isInteger(raw)) return { reason: `${label} must be a whole number` };
  if (raw < min || raw > max) return { reason: `${label} must be between ${min} and ${max}` };
  return raw;
}

function readBool(input: Record<string, unknown>, key: keyof AgentSettings, label: string): boolean | { reason: string } {
  const raw = input[key] === undefined || input[key] === null ? DEFAULT_SETTINGS[key] : input[key];
  if (typeof raw !== "boolean") return { reason: `${label} must be true or false` };
  return raw;
}

/** Validates a draft or published settings object. Unknown fields are dropped. */
export function parseSettings(body: unknown): SettingsParseResult {
  const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;

  const agentName = readString(input, "agent_name", "Agent name", 1, 60);
  if (typeof agentName !== "string") return { ok: false, reason: agentName.reason };
  const businessName = readString(input, "business_name", "Business name", 1, 80);
  if (typeof businessName !== "string") return { ok: false, reason: businessName.reason };
  const persona = readString(input, "persona", "Sales style", 20, 3000);
  if (typeof persona !== "string") return { ok: false, reason: persona.reason };
  const workingHours = readOptionalString(input, "working_hours", "Working hours", 200);
  if (typeof workingHours !== "string") return { ok: false, reason: workingHours.reason };
  const outsideHoursNote = readOptionalString(input, "outside_hours_note", "Outside-hours note", 400);
  if (typeof outsideHoursNote !== "string") return { ok: false, reason: outsideHoursNote.reason };
  const handoffMessage = readString(input, "handoff_message", "Handoff message", 5, 500);
  if (typeof handoffMessage !== "string") return { ok: false, reason: handoffMessage.reason };

  const alertOnHotLeads = readBool(input, "alert_on_hot_leads", "Alert on hot leads");
  if (typeof alertOnHotLeads !== "boolean") return { ok: false, reason: alertOnHotLeads.reason };
  const autoReplyEnabled = readBool(input, "auto_reply_enabled", "Auto reply");
  if (typeof autoReplyEnabled !== "boolean") return { ok: false, reason: autoReplyEnabled.reason };

  const alertNumberRaw = readOptionalString(input, "alert_whatsapp_number", "Alert WhatsApp number", 30);
  if (typeof alertNumberRaw !== "string") return { ok: false, reason: alertNumberRaw.reason };
  const alertNumber = normalizeWhatsappNumber(alertNumberRaw);
  if (!alertNumber.ok) return { ok: false, reason: `Alert WhatsApp number: ${alertNumber.reason}` };

  const maxReplyChars = readInt(input, "max_reply_chars", "Max reply characters", 200, 2000);
  if (typeof maxReplyChars !== "number") return { ok: false, reason: maxReplyChars.reason };
  const historyMessages = readInt(input, "history_messages", "History messages", 4, 30);
  if (typeof historyMessages !== "number") return { ok: false, reason: historyMessages.reason };
  const maxAiRepliesPerDay = readInt(input, "max_ai_replies_per_day", "Max AI replies per day", 5, 200);
  if (typeof maxAiRepliesPerDay !== "number") return { ok: false, reason: maxAiRepliesPerDay.reason };

  return {
    ok: true,
    value: {
      agent_name: agentName,
      business_name: businessName,
      persona,
      working_hours: workingHours,
      outside_hours_note: outsideHoursNote,
      alert_on_hot_leads: alertOnHotLeads,
      alert_whatsapp_number: alertNumber.digits,
      auto_reply_enabled: autoReplyEnabled,
      max_reply_chars: maxReplyChars,
      history_messages: historyMessages,
      max_ai_replies_per_day: maxAiRepliesPerDay,
      handoff_message: handoffMessage,
    },
  };
}

/** Reads stored JSON (published or draft) with defaults for any missing key. */
export function readSettingsJson(raw: unknown): SettingsParseResult {
  if (typeof raw !== "object" || raw === null) return { ok: true, value: defaultSettings() };
  return parseSettings(raw);
}
