// Loads enabled AI providers with decrypted keys and recent usage counts.
// DB-agnostic: the caller passes a `query` function (pg Pool or the Next app's pool).
import { decryptAgentSecret } from "./crypto.ts";
import { temperatureFromDb } from "./providers.ts";
import type { RouterProvider } from "./router.ts";

export type DbQuery = (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }>;

type ProviderDbRow = {
  id: string;
  name: string;
  base_url: string;
  model: string;
  api_key_ciphertext: string;
  enabled: boolean;
  position: number;
  rpm_limit: number;
  daily_limit: number;
  timeout_ms: number;
  temperature: string | number;
  used_last_minute: string | number;
  used_last_day: string | number;
};

const SELECT_PROVIDERS = `
  SELECT p.id, p.name, p.base_url, p.model, p.api_key_ciphertext, p.enabled, p.position,
         p.rpm_limit, p.daily_limit, p.timeout_ms, p.temperature,
         (SELECT COUNT(*)::int FROM whatsapp_agent.ai_usage u
           WHERE u.provider_id = p.id AND u.created_at > NOW() - INTERVAL '1 minute') AS used_last_minute,
         (SELECT COUNT(*)::int FROM whatsapp_agent.ai_usage u
           WHERE u.provider_id = p.id AND u.created_at > NOW() - INTERVAL '24 hours') AS used_last_day
  FROM whatsapp_agent.ai_providers p
  WHERE p.enabled = TRUE
  ORDER BY p.position, p.id
`;

/**
 * Returns enabled providers. A key that cannot be decrypted (for example after
 * WHATSAPP_AGENT_SECRET changed) is loaded with an empty key, so the router
 * skips it and falls through to the next provider instead of crashing.
 */
export async function loadRouterProviders(query: DbQuery): Promise<RouterProvider[]> {
  const result = await query(SELECT_PROVIDERS);
  const providers: RouterProvider[] = [];
  for (const raw of result.rows as ProviderDbRow[]) {
    let apiKey = "";
    try {
      apiKey = raw.api_key_ciphertext ? decryptAgentSecret(raw.api_key_ciphertext) : "";
    } catch {
      apiKey = "";
    }
    providers.push({
      id: raw.id,
      name: raw.name,
      base_url: raw.base_url,
      model: raw.model,
      api_key: apiKey,
      enabled: Boolean(raw.enabled),
      position: Number(raw.position),
      rpm_limit: Number(raw.rpm_limit),
      daily_limit: Number(raw.daily_limit),
      timeout_ms: Number(raw.timeout_ms),
      temperature: temperatureFromDb(raw.temperature),
      used_last_minute: Number(raw.used_last_minute ?? 0),
      used_last_day: Number(raw.used_last_day ?? 0),
    });
  }
  return providers;
}
