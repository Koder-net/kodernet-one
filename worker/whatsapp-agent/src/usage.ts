// Records each AI provider attempt in whatsapp_agent.ai_usage and keeps the
// provider's last success/error timestamps current for the admin panel.
import type { Pool } from "pg";
import { newId } from "./store.ts";

export type UsagePurpose = "reply" | "test" | "provider_test" | "benchmark";

export type UsageRecord = {
  provider_id: string;
  provider_name: string;
  model: string;
  purpose: UsagePurpose;
  ok: boolean;
  latency_ms: number;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  guardrail: string | null;
  error: string | null;
};

function clean(value: string | null, max: number): string | null {
  if (value === null) return null;
  const text = value.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim();
  return text === "" ? null : text.slice(0, max);
}

/** Inserts the usage row, then updates the provider's last status. Never throws for status updates. */
export async function recordUsage(pool: Pool, usage: UsageRecord): Promise<void> {
  const latency = Number.isFinite(usage.latency_ms) ? Math.max(0, Math.round(usage.latency_ms)) : 0;
  await pool.query(
    `INSERT INTO whatsapp_agent.ai_usage
       (id, provider_id, provider_name, model, purpose, ok, latency_ms, prompt_tokens, completion_tokens, guardrail, error)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      newId(),
      usage.provider_id,
      clean(usage.provider_name, 120) ?? "",
      clean(usage.model, 160) ?? "",
      usage.purpose,
      usage.ok,
      latency,
      usage.prompt_tokens,
      usage.completion_tokens,
      clean(usage.guardrail, 80),
      clean(usage.error, 300),
    ],
  );

  if (usage.ok) {
    await pool.query(
      `UPDATE whatsapp_agent.ai_providers
       SET last_ok_at = NOW(), last_error_at = NULL, last_error = NULL
       WHERE id = $1`,
      [usage.provider_id],
    );
  } else {
    await pool.query(
      `UPDATE whatsapp_agent.ai_providers
       SET last_error_at = NOW(), last_error = $2
       WHERE id = $1`,
      [usage.provider_id, clean(usage.error, 300) ?? clean(usage.guardrail, 80) ?? "request failed"],
    );
  }
}
