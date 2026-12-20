// Shared plain types for the Kodernet WhatsApp sales agent.
// Pure module: no framework, database or runtime imports.

export const LEAD_STATUSES = ["new", "engaged", "warm", "hot", "customer", "not_interested"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const BOT_MODES = ["bot", "human", "muted"] as const;
export type BotMode = (typeof BOT_MODES)[number];

export const MESSAGE_KINDS = ["text", "image", "audio", "video", "document", "sticker", "other"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

export const MESSAGE_STATUSES = ["received", "queued", "sent", "failed", "skipped"] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const LANGUAGES = ["en", "si", "ta", "singlish", "other"] as const;
export type AgentLanguage = (typeof LANGUAGES)[number];

export type AgentSettings = {
  agent_name: string;
  business_name: string;
  persona: string;
  working_hours: string;
  outside_hours_note: string;
  alert_on_hot_leads: boolean;
  alert_whatsapp_number: string;
  auto_reply_enabled: boolean;
  max_reply_chars: number;
  history_messages: number;
  max_ai_replies_per_day: number;
  handoff_message: string;
};

export type ProviderPresetId = "groq" | "gemini" | "nvidia" | "openrouter" | "custom";

export const PROVIDER_PRESETS_IDS: readonly ProviderPresetId[] = ["groq", "gemini", "nvidia", "openrouter", "custom"];

export type ProviderInput = {
  name: string;
  preset: ProviderPresetId;
  base_url: string;
  model: string;
  api_key: string | null;
  enabled: boolean;
  position: number;
  rpm_limit: number;
  daily_limit: number;
  timeout_ms: number;
  temperature: number;
};

export type PublicProvider = {
  id: string;
  name: string;
  preset: ProviderPresetId;
  base_url: string;
  model: string;
  has_key: boolean;
  api_key_hint: string;
  enabled: boolean;
  position: number;
  rpm_limit: number;
  daily_limit: number;
  timeout_ms: number;
  temperature: number;
  last_ok_at: string | null;
  last_error_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

export type CatalogFact = {
  code: string;
  kind: "software" | "hardware" | "package";
  name: string;
  description: string;
  price_cents: bigint;
  price_label: string;
  condition: "new" | "used" | null;
  features: { feature: string; includes: string }[];
  includes: { name: string; quantity: number }[];
};

export type FaqFact = {
  code: string;
  topic: string;
  question: string;
  answer: string;
  language: string;
};

export type CatalogContext = {
  items: CatalogFact[];
  faqs: FaqFact[];
  approvedPriceKeys: string[];
};

export type LeadFields = {
  business_type: string;
  shop_name: string;
  district: string;
  summary: string;
};

export type AgentOutput = {
  reply: string;
  language: AgentLanguage;
  handoff: boolean;
  handoff_reason: string;
  hot_lead: boolean;
  hot_reason: string;
  lead: LeadFields;
};

export type ChatHistoryMessage = {
  direction: "in" | "out";
  sender: string;
  body: string;
  created_at: string;
};

export type CustomerProfile = {
  push_name: string | null;
  business_type: string | null;
  shop_name: string | null;
  district: string | null;
  lead_status: string;
  lead_summary: string;
  language: string | null;
};
