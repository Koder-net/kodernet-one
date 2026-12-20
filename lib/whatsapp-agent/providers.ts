// AI provider configuration: presets, validation, public projection. Pure module.
// Every provider is called through its OpenAI-compatible /chat/completions endpoint.
import {
  PROVIDER_PRESETS_IDS,
  type ProviderInput,
  type ProviderPresetId,
  type PublicProvider,
} from "./types.ts";

export type ProviderPreset = {
  id: ProviderPresetId;
  label: string;
  base_url: string;
  key_url: string;
  models_note: string;
  suggested_models: string[];
};

/**
 * Starter suggestions only. Free model catalogs change often; the owner can
 * edit the model name and benchmark before publishing (AGENTS.md, owner task).
 */
export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: "groq",
    label: "Groq",
    base_url: "https://api.groq.com/openai/v1",
    key_url: "https://console.groq.com/keys",
    models_note: "Free tier. Check the current model list in the Groq console.",
    suggested_models: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b", "qwen/qwen3-32b"],
  },
  {
    id: "gemini",
    label: "Google Gemini (OpenAI-compatible)",
    base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
    key_url: "https://aistudio.google.com/apikey",
    models_note: "AI Studio keys have a free tier. Check the current Flash/Lite model names.",
    suggested_models: ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-2.5-flash-lite"],
  },
  {
    id: "nvidia",
    label: "NVIDIA NIM",
    base_url: "https://integrate.api.nvidia.com/v1",
    key_url: "https://build.nvidia.com",
    models_note: "Developer free credits. Model IDs are the full publisher/model names.",
    suggested_models: ["meta/llama-3.3-70b-instruct", "qwen/qwen2.5-72b-instruct", "deepseek-ai/deepseek-v3"],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    base_url: "https://openrouter.ai/api/v1",
    key_url: "https://openrouter.ai/keys",
    models_note: "Free models end with :free and rotate; check openrouter.ai/models.",
    suggested_models: [
      "meta-llama/llama-3.3-70b-instruct:free",
      "google/gemma-2-9b-it:free",
      "deepseek/deepseek-r1:free",
    ],
  },
  {
    id: "custom",
    label: "Custom (OpenAI-compatible HTTPS endpoint)",
    base_url: "",
    key_url: "",
    models_note: "Any OpenAI-compatible endpoint using HTTPS.",
    suggested_models: [],
  },
];

export function presetById(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((preset) => preset.id === id);
}

export type ProviderParseResult =
  | { ok: true; provider: ProviderInput }
  | { ok: false; reason: string };

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readInt(value: unknown, label: string, min: number, max: number, fallback?: number): number | { reason: string } {
  if (value === undefined || value === null || value === "") {
    if (fallback !== undefined) return fallback;
    return { reason: `${label} is required` };
  }
  if (typeof value !== "number" || !Number.isInteger(value)) return { reason: `${label} must be a whole number` };
  if (value < min || value > max) return { reason: `${label} must be between ${min} and ${max}` };
  return value;
}

function readBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Validates an admin provider form. `requireKey` is true when creating a provider. */
export function parseProviderInput(body: unknown, options: { requireKey: boolean }): ProviderParseResult {
  const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;

  const name = text(input.name);
  if (name.length < 1 || name.length > 80) return { ok: false, reason: "The name needs 1 to 80 characters" };

  const presetValue = text(input.preset) || "custom";
  const preset = PROVIDER_PRESETS_IDS.find((id) => id === presetValue);
  if (!preset) return { ok: false, reason: `The preset must be one of: ${PROVIDER_PRESETS_IDS.join(", ")}` };

  const baseUrl = text(input.base_url).replace(/\/+$/, "");
  if (baseUrl.length < 9 || baseUrl.length > 300) return { ok: false, reason: "The base URL is empty or too long" };
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    return { ok: false, reason: "The base URL is not a valid URL" };
  }
  if (parsedUrl.protocol !== "https:") return { ok: false, reason: "The base URL must start with https://" };
  if (parsedUrl.username || parsedUrl.password) return { ok: false, reason: "Do not put credentials in the base URL" };

  const model = text(input.model);
  if (model.length < 1 || model.length > 160) return { ok: false, reason: "The model name needs 1 to 160 characters" };
  if (/[\r\n\t]/.test(model)) return { ok: false, reason: "The model name has invalid characters" };

  const apiKeyRaw = typeof input.api_key === "string" ? input.api_key.trim() : "";
  if (apiKeyRaw.length > 500) return { ok: false, reason: "The API key is too long" };
  if (apiKeyRaw.length > 0 && (apiKeyRaw.length < 8 || /[\r\n]/.test(apiKeyRaw))) {
    return { ok: false, reason: "The API key must be at least 8 characters on one line" };
  }
  if (options.requireKey && apiKeyRaw.length === 0) return { ok: false, reason: "The API key is required" };

  const enabled = readBool(input.enabled, true);
  const position = readInt(input.position, "Position", 1, 9999, 100);
  if (typeof position !== "number") return { ok: false, reason: position.reason };
  const rpmLimit = readInt(input.rpm_limit, "Requests per minute", 1, 600, 8);
  if (typeof rpmLimit !== "number") return { ok: false, reason: rpmLimit.reason };
  const dailyLimit = readInt(input.daily_limit, "Requests per day", 1, 100000, 200);
  if (typeof dailyLimit !== "number") return { ok: false, reason: dailyLimit.reason };
  const timeoutMs = readInt(input.timeout_ms, "Timeout (ms)", 1000, 120000, 30000);
  if (typeof timeoutMs !== "number") return { ok: false, reason: timeoutMs.reason };

  const temperatureRaw = input.temperature === undefined || input.temperature === null ? 0.3 : input.temperature;
  if (typeof temperatureRaw !== "number" || !Number.isFinite(temperatureRaw)) {
    return { ok: false, reason: "Temperature must be a number" };
  }
  if (temperatureRaw < 0 || temperatureRaw > 1.5) return { ok: false, reason: "Temperature must be between 0 and 1.5" };
  const temperature = Math.round(temperatureRaw * 100) / 100;

  return {
    ok: true,
    provider: {
      name,
      preset,
      base_url: baseUrl,
      model,
      api_key: apiKeyRaw === "" ? null : apiKeyRaw,
      enabled,
      position,
      rpm_limit: rpmLimit,
      daily_limit: dailyLimit,
      timeout_ms: timeoutMs,
      temperature,
    },
  };
}

/** Parses the DB NUMERIC(3,2) string (or a number) as temperature. */
export function temperatureFromDb(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value * 100) / 100;
  if (typeof value === "string" && /^\d+(?:\.\d{1,2})?$/.test(value)) return Math.round(Number(value) * 100) / 100;
  return 0.3;
}

type ProviderRow = {
  id: string;
  name: string;
  preset: string;
  base_url: string;
  model: string;
  api_key_ciphertext?: string;
  api_key_hint?: string;
  enabled: boolean;
  position: number;
  rpm_limit: number;
  daily_limit: number;
  timeout_ms: number;
  temperature: string | number;
  last_ok_at: string | Date | null;
  last_error_at: string | Date | null;
  last_error: string | null;
  created_at?: string | Date;
  updated_at?: string | Date;
};

function iso(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

/** What the admin panel may see. The encrypted key and plain key never leave the server. */
export function toPublicProvider(row: ProviderRow): PublicProvider {
  const preset = presetById(row.preset)?.id ?? "custom";
  return {
    id: row.id,
    name: row.name,
    preset,
    base_url: row.base_url,
    model: row.model,
    has_key: Boolean(row.api_key_ciphertext),
    api_key_hint: row.api_key_hint ?? "",
    enabled: Boolean(row.enabled),
    position: Number(row.position),
    rpm_limit: Number(row.rpm_limit),
    daily_limit: Number(row.daily_limit),
    timeout_ms: Number(row.timeout_ms),
    temperature: temperatureFromDb(row.temperature),
    last_ok_at: iso(row.last_ok_at),
    last_error_at: iso(row.last_error_at),
    last_error: row.last_error ?? null,
    created_at: iso(row.created_at) ?? "",
    updated_at: iso(row.updated_at) ?? "",
  };
}
