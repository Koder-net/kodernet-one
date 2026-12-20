// Output validation and deterministic guardrails. Pure module.
import { LANGUAGES, type AgentLanguage, type AgentOutput, type LeadFields } from "./types.ts";

const AMOUNT = String.raw`(\d{1,3}(?:,\d{3})+|\d{1,9})(?:\.(\d{1,2}))?`;
const MONEY = new RegExp(
  String.raw`(?:(?<![A-Za-z])(?:rs\.?|lkr|rupees?|රු\.?|ரூ\.?)\s*:?\s*${AMOUNT})|(?:${AMOUNT}\s*(?:\/=|rupees?|රු|ரூ))`,
  "gi",
);

export type CurrencyAmount = { raw: string; cents: bigint };

function toCents(whole: string, fraction: string | undefined): bigint {
  const digits = whole.replace(/,/g, "");
  return BigInt(digits) * BigInt(100) + BigInt((fraction ?? "").padEnd(2, "0") || "0");
}

/** Every rupee-marked amount in a text (Rs., LKR, රු, ரூ, rupees, 15,000/=). */
export function extractCurrencyAmounts(text: string): CurrencyAmount[] {
  const found: CurrencyAmount[] = [];
  for (const match of text.matchAll(MONEY)) {
    const whole = match[1] ?? match[3];
    const fraction = match[1] !== undefined ? match[2] : match[4];
    if (!whole) continue;
    found.push({ raw: match[0].trim(), cents: toCents(whole, fraction) });
  }
  return found;
}

export function centsKey(cents: bigint): string {
  return cents.toString();
}

export function createApprovedPriceSet(prices: Iterable<bigint>): Set<string> {
  const set = new Set<string>();
  for (const price of prices) set.add(centsKey(price));
  return set;
}

export type PriceGuardrailResult = { ok: true } | { ok: false; reason: string; amount: string };

/** Every currency amount the reply mentions must be an approved price. */
export function checkPriceGuardrails(reply: string, approved: ReadonlySet<string>): PriceGuardrailResult {
  for (const amount of extractCurrencyAmounts(reply)) {
    if (!approved.has(centsKey(amount.cents))) {
      return { ok: false, reason: "price_not_approved", amount: amount.raw };
    }
  }
  return { ok: true };
}

function plainText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

function oneLine(value: unknown, max: number): string {
  return plainText(value, max).replace(/\s+/g, " ").trim();
}

export function normalizeLanguage(value: unknown): AgentLanguage {
  if (typeof value !== "string") return "other";
  const lower = value.trim().toLowerCase();
  return (LANGUAGES as readonly string[]).includes(lower) ? (lower as AgentLanguage) : "other";
}

export type AgentOutputResult = { ok: true; value: AgentOutput } | { ok: false; reason: string };

/** Parses the model's JSON answer. Anything malformed is a failed attempt (try the next provider). */
export function parseAgentOutput(raw: string, options: { maxReplyChars: number }): AgentOutputResult {
  let text = raw.trim();
  if (text === "") return { ok: false, reason: "empty_output" };
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  if (fenced?.[1]) text = fenced[1].trim();
  if (!text.startsWith("{")) {
    const first = text.indexOf("{");
    const last = text.lastIndexOf("}");
    if (first < 0 || last <= first) return { ok: false, reason: "invalid_json" };
    text = text.slice(first, last + 1);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, reason: "not_an_object" };
  }
  const record = parsed as Record<string, unknown>;

  const reply = plainText(record.reply, 6000);
  if (reply === "") return { ok: false, reason: "empty_reply" };
  if (reply.length > options.maxReplyChars * 2) return { ok: false, reason: "reply_too_long" };
  if (reply.length > options.maxReplyChars) {
    // Keep a complete sentence where possible instead of cutting mid-word.
    const limit = options.maxReplyChars;
    const slice = reply.slice(0, limit);
    const breakpoint = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "), slice.lastIndexOf("\n"));
    const trimmed = breakpoint >= Math.floor(limit * 0.6) ? slice.slice(0, breakpoint + 1).trim() : slice.trim();
    if (trimmed === "") return { ok: false, reason: "reply_too_long" };
    return finishOutput(record, trimmed);
  }
  return finishOutput(record, reply);
}

function finishOutput(record: Record<string, unknown>, reply: string): AgentOutputResult {
  const leadRaw = typeof record.lead === "object" && record.lead !== null ? (record.lead as Record<string, unknown>) : {};
  const lead: LeadFields = {
    business_type: oneLine(leadRaw.business_type, 120),
    shop_name: oneLine(leadRaw.shop_name, 120),
    district: oneLine(leadRaw.district, 120),
    summary: oneLine(leadRaw.summary, 800),
  };
  const handoff = record.handoff === true;
  const hot = record.hot_lead === true;
  return {
    ok: true,
    value: {
      reply,
      language: normalizeLanguage(record.language),
      handoff,
      handoff_reason: handoff ? oneLine(record.handoff_reason, 300) : "",
      hot_lead: hot,
      hot_reason: hot ? oneLine(record.hot_reason, 300) : "",
      lead,
    },
  };
}

const HUMAN_REQUEST =
  /\b(?:human|real person|live agent|sales (?:person|rep|representative|team|agent)|talk to (?:someone|a person|your team|an agent)|speak to (?:someone|a person|your team|an agent)|connect me (?:to|with)|call me|phone me|contact me by (?:phone|call)|your (?:manager|owner)|customer care|hotline)\b/i;
const HUMAN_REQUEST_UNICODE = /(?:මනුස්සයෙක්|මිනිසෙක්|කෙනෙක්ට|கால்\s*பண்ண|மனிதன்|ஆள்கிட்ட)/i;

/** Clear requests to talk to a person. The model can also choose handoff on its own. */
export function wantsHuman(text: string): boolean {
  return HUMAN_REQUEST.test(text) || HUMAN_REQUEST_UNICODE.test(text);
}

const STOP = /^\s*(?:please\s+)?(?:stop|unsubscribe|remove me|do not message(?: me)?|don't message(?: me)?)(?:\s+(?:messages?|now|please))?\s*[.!]*\s*$/i;
const START = /^\s*(?:please\s+)?(?:start|resume|subscribe)(?:\s+(?:messages?|now|please))?\s*[.!]*\s*$/i;

/** Someone asking the bot to stop messaging this chat. */
export function wantsStop(text: string): boolean {
  return STOP.test(text);
}

/** Someone opting back in after STOP. */
export function wantsStart(text: string): boolean {
  return START.test(text);
}

/** A short deterministic reply when the customer asks for a person. */
export function humanHandoffReply(settings: { handoff_message: string }): string {
  return settings.handoff_message.trim() || "Sure — I'll pass this to a Kodernet team member. They will message you here as soon as they can.";
}
