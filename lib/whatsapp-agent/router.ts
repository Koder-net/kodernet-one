// Tries enabled AI providers in order, with rate limits, fallback and guardrails.
// Pure module: the caller passes provider keys and usage counts in.
import { createApprovedPriceSet, checkPriceGuardrails, parseAgentOutput } from "./guardrails.ts";
import { chatCompletion, type ChatDeps, type ChatResult } from "./llm.ts";
import { buildMessages, type PromptInput } from "./prompt.ts";
import type { AgentOutput } from "./types.ts";

export type RouterProvider = {
  id: string;
  name: string;
  base_url: string;
  model: string;
  api_key: string;
  enabled: boolean;
  position: number;
  rpm_limit: number;
  daily_limit: number;
  timeout_ms: number;
  temperature: number;
  /** Requests sent to this provider in the last minute / last 24 hours. */
  used_last_minute: number;
  used_last_day: number;
};

export type RouterPrompt = Omit<PromptInput, "now"> & { now?: Date };

export type RouterAttempt = {
  provider_id: string;
  provider_name: string;
  model: string;
  ok: boolean;
  /** Why this attempt failed, or "ok". Short and safe to store. */
  outcome: string;
  error: string;
  guardrail: string;
  latency_ms: number;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  output: AgentOutput | null;
};

export type RouterResult =
  | {
      ok: true;
      output: AgentOutput;
      provider: RouterProvider;
      latency_ms: number;
      attempts: RouterAttempt[];
    }
  | {
      ok: false;
      reason: "no_providers" | "rate_limited" | "all_failed";
      attempts: RouterAttempt[];
    };

export type RouterDeps = {
  call?: typeof chatCompletion;
} & ChatDeps;

export type RouterRunOptions = {
  /** Runs before the request (e.g. to reserve a rate-limit slot). */
  onAttempt?: (provider: RouterProvider) => void | Promise<void>;
  /** Called for each finished attempt; failures here are ignored. */
  onResult?: (attempt: RouterAttempt) => void | Promise<void>;
};

function attemptError(provider: RouterProvider, result: ChatFailure, outcome: string): RouterAttempt {
  return {
    provider_id: provider.id,
    provider_name: provider.name,
    model: provider.model,
    ok: false,
    outcome,
    error: result.error.slice(0, 300),
    guardrail: "",
    latency_ms: result.latencyMs,
    prompt_tokens: null,
    completion_tokens: null,
    output: null,
  };
}

function skipped(provider: RouterProvider): string | null {
  if (!provider.enabled) return "disabled";
  if (provider.api_key.trim() === "") return "no_api_key";
  if (provider.used_last_minute >= provider.rpm_limit) return "rpm_limit";
  if (provider.used_last_day >= provider.daily_limit) return "daily_limit";
  return null;
}

function guardrailFor(result: ChatResult): string {
  if (result.ok) return "";
  if (result.httpStatus === 429) return "provider_rate_limited";
  if (result.code === "timeout") return "timeout";
  if (result.httpStatus === 401 || result.httpStatus === 403) return "auth_error";
  return "";
}

type ChatFailure = Extract<ChatResult, { ok: false }>;

/**
 * Generates one sales-agent reply. Providers are tried in the order given
 * (position order from the caller). A provider is skipped when over its RPM or
 * 24-hour limit; invalid output and unapproved prices cause fallback to the next
 * provider. Every attempt is handed to `onResult` for usage recording.
 */
export async function generateWithFallback(
  providers: readonly RouterProvider[],
  prompt: RouterPrompt,
  options: RouterRunOptions = {},
  deps: RouterDeps = {},
): Promise<RouterResult> {
  const attempts: RouterAttempt[] = [];
  const call = deps.call ?? chatCompletion;
  const approved = createApprovedPriceSet(prompt.catalog.items.map((item) => item.price_cents));
  // FAQ answers can mention approved rupee amounts; they are already in the set
  // through the caller's approvedPriceKeys when built with buildCatalogContext.
  for (const key of approvedPriceKeys(prompt)) approved.add(key);

  const ordered = [...providers].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  let skippedByLimit = 0;

  for (const provider of ordered) {
    const skip = skipped(provider);
    if (skip === "rpm_limit" || skip === "daily_limit") {
      skippedByLimit += 1;
      continue;
    }
    if (skip !== null) continue;

    await options.onAttempt?.(provider);

    let result: ChatResult;
    try {
      result = await call(
        {
          baseUrl: provider.base_url,
          apiKey: provider.api_key,
          model: provider.model,
          messages: buildMessages(prompt),
          temperature: provider.temperature,
          timeoutMs: provider.timeout_ms,
        },
        deps,
      );
    } catch {
      result = { ok: false, error: "provider call failed unexpectedly", code: "network", latencyMs: 0 };
    }

    if (!result.ok) {
      const outcome = result.httpStatus === 429 ? "provider_rate_limited" : result.code === "timeout" ? "timeout" : "provider_error";
      const attempt = attemptError(provider, result, outcome);
      attempt.guardrail = guardrailFor(result);
      attempts.push(attempt);
      await safeReport(options.onResult, attempt);
      continue;
    }

    const parsed = parseAgentOutput(result.content, { maxReplyChars: prompt.settings.max_reply_chars });
    if (!parsed.ok) {
      const attempt: RouterAttempt = {
        provider_id: provider.id,
        provider_name: provider.name,
        model: provider.model,
        ok: false,
        outcome: "invalid_output",
        error: `invalid model output: ${parsed.reason}`,
        guardrail: "invalid_output",
        latency_ms: result.latencyMs,
        prompt_tokens: result.promptTokens,
        completion_tokens: result.completionTokens,
        output: null,
      };
      attempts.push(attempt);
      await safeReport(options.onResult, attempt);
      continue;
    }

    const priceCheck = checkPriceGuardrails(parsed.value.reply, approved);
    if (!priceCheck.ok) {
      const attempt: RouterAttempt = {
        provider_id: provider.id,
        provider_name: provider.name,
        model: provider.model,
        ok: false,
        outcome: "price_not_approved",
        error: `reply quoted an unapproved amount (${priceCheck.amount})`,
        guardrail: "price_not_approved",
        latency_ms: result.latencyMs,
        prompt_tokens: result.promptTokens,
        completion_tokens: result.completionTokens,
        output: null,
      };
      attempts.push(attempt);
      await safeReport(options.onResult, attempt);
      continue;
    }

    const attempt: RouterAttempt = {
      provider_id: provider.id,
      provider_name: provider.name,
      model: provider.model,
      ok: true,
      outcome: "ok",
      error: "",
      guardrail: "",
      latency_ms: result.latencyMs,
      prompt_tokens: result.promptTokens,
      completion_tokens: result.completionTokens,
      output: parsed.value,
    };
    attempts.push(attempt);
    await safeReport(options.onResult, attempt);
    return { ok: true, output: parsed.value, provider, latency_ms: result.latencyMs, attempts };
  }

  if (attempts.length === 0) {
    return { ok: false, reason: skippedByLimit > 0 ? "rate_limited" : "no_providers", attempts };
  }
  return { ok: false, reason: "all_failed", attempts };
}

function approvedPriceKeys(prompt: RouterPrompt): string[] {
  return prompt.catalog.approvedPriceKeys ?? [];
}

async function safeReport(
  callback: ((attempt: RouterAttempt) => void | Promise<void>) | undefined,
  attempt: RouterAttempt,
): Promise<void> {
  if (!callback) return;
  try {
    await callback(attempt);
  } catch {
    // Recording must never stop a reply.
  }
}
