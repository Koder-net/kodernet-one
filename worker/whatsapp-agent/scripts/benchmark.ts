// Runs the fixed sales benchmark against every enabled AI provider, one after
// another, and prints pass rate, latency and failed cases. Uses the published
// bot settings and the approved catalog from PostgreSQL. Every request is
// paced to the provider's rpm_limit and recorded in ai_usage (purpose
// "benchmark").
//
// Usage: node scripts/benchmark.ts
// Needs: DATABASE_URL, WHATSAPP_AGENT_SECRET (and optional DATABASE_CA_CERT).
// Never prints API keys or phone numbers.
import type { Pool } from "pg";
import {
  approvedSetForCatalog,
  evaluateBenchmarkCase,
  SALES_BENCHMARK,
  summarizeBenchmark,
  type BenchmarkCaseOutcome,
} from "../../../lib/whatsapp-agent/benchmark.ts";
import { checkPriceGuardrails, parseAgentOutput } from "../../../lib/whatsapp-agent/guardrails.ts";
import { chatCompletion } from "../../../lib/whatsapp-agent/llm.ts";
import { buildMessages } from "../../../lib/whatsapp-agent/prompt.ts";
import { loadRouterProviders } from "../../../lib/whatsapp-agent/providers-db.ts";
import type { AgentOutput, AgentSettings, CatalogContext, CustomerProfile } from "../../../lib/whatsapp-agent/types.ts";
import { MIN_SECRET_LENGTH, readDatabaseConfig, type DatabaseConfig } from "../src/config.ts";
import { createPool, queryFn } from "../src/db.ts";
import { logFailure, sleep } from "../src/log.ts";
import { loadCatalogContext, loadPublishedBot } from "../src/store.ts";
import { recordUsage } from "../src/usage.ts";

const EMPTY_OUTPUT: AgentOutput = {
  reply: "",
  language: "en",
  handoff: false,
  handoff_reason: "",
  hot_lead: false,
  hot_reason: "",
  lead: { business_type: "", shop_name: "", district: "", summary: "" },
};

function failedOutcome(
  benchmarkCase: (typeof SALES_BENCHMARK)[number],
  failure: string,
  latencyMs: number,
): BenchmarkCaseOutcome {
  return {
    case_id: benchmarkCase.id,
    label: benchmarkCase.label,
    passed: false,
    failures: [failure],
    output: EMPTY_OUTPUT,
    latency_ms: Math.max(0, Math.round(latencyMs)),
  };
}

async function main(): Promise<void> {
  const env = process.env;
  const loaded = readDatabaseConfig(env);
  if (!loaded.ok) {
    console.error("Configuration errors:");
    for (const error of loaded.errors) console.error(`- ${error}`);
    process.exitCode = 1;
    return;
  }
  const secret = env.WHATSAPP_AGENT_SECRET?.trim() ?? "";
  if (secret.length < MIN_SECRET_LENGTH) {
    console.error(`Configuration errors:\n- WHATSAPP_AGENT_SECRET must be at least ${MIN_SECRET_LENGTH} characters`);
    process.exitCode = 1;
    return;
  }

  const dbConfig: DatabaseConfig = loaded.value;
  const pool: Pool = createPool(dbConfig);
  try {
    await runBenchmark(pool);
  } catch (error) {
    logFailure("benchmark", error);
    process.exitCode = 1;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

async function runBenchmark(pool: Pool): Promise<void> {
  const bot = await loadPublishedBot(queryFn(pool));
  const settings: AgentSettings = bot.settings;
  const catalog: CatalogContext = await loadCatalogContext(queryFn(pool));
  const providers = await loadRouterProviders(queryFn(pool));

  if (providers.length === 0) {
    console.error("No enabled AI provider with a key was found. Add one in Kodernet One first.");
    process.exitCode = 1;
    return;
  }
  if (catalog.items.length === 0) {
    console.error("The approved catalog is empty. Import the price sheet before running the benchmark.");
    process.exitCode = 1;
    return;
  }

  const approved = approvedSetForCatalog(catalog);
  const profile: CustomerProfile = {
    push_name: null,
    business_type: null,
    shop_name: null,
    district: null,
    lead_status: "new",
    lead_summary: "",
    language: null,
  };
  console.log(
    `Benchmark: ${SALES_BENCHMARK.length} cases × ${providers.length} provider(s), max reply ${settings.max_reply_chars} chars.\n`,
  );

  for (const provider of providers) {
    const outcomes: BenchmarkCaseOutcome[] = [];
    const intervalMs = Math.ceil(60_000 / Math.max(1, provider.rpm_limit));
    const remainingDaily = Math.max(0, provider.daily_limit - provider.used_last_day);
    let lastRequestAt = 0;
    let consecutiveErrors = 0;
    let stopped: string | null = null;

    for (let index = 0; index < SALES_BENCHMARK.length; index++) {
      const benchmarkCase = SALES_BENCHMARK[index];
      if (stopped !== null) {
        outcomes.push(failedOutcome(benchmarkCase, `skipped:${stopped}`, 0));
        continue;
      }
      if (index >= remainingDaily) {
        outcomes.push(failedOutcome(benchmarkCase, "skipped:daily_limit", 0));
        stopped = "daily_limit";
        continue;
      }

      const wait = lastRequestAt + intervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      lastRequestAt = Date.now();

      const result = await chatCompletion({
        baseUrl: provider.base_url,
        apiKey: provider.api_key,
        model: provider.model,
        messages: buildMessages({
          settings,
          catalog,
          profile,
          history: [],
          incoming: benchmarkCase.incoming,
        }),
        temperature: provider.temperature,
        timeoutMs: provider.timeout_ms,
      });

      if (!result.ok) {
        const guardrail =
          result.httpStatus === 429 ? "provider_rate_limited" : result.code === "timeout" ? "timeout" : null;
        outcomes.push(failedOutcome(benchmarkCase, `request_failed:${result.error}`.slice(0, 200), result.latencyMs));
        await recordUsage(pool, {
          provider_id: provider.id,
          provider_name: provider.name,
          model: provider.model,
          purpose: "benchmark",
          ok: false,
          latency_ms: result.latencyMs,
          prompt_tokens: null,
          completion_tokens: null,
          guardrail,
          error: result.error.slice(0, 300),
        });

        const fatal =
          result.code === "config" ||
          result.httpStatus === 401 ||
          result.httpStatus === 403 ||
          result.httpStatus === 429;
        consecutiveErrors += 1;
        if (fatal) stopped = result.httpStatus === 429 ? "rate_limited" : "provider_rejected";
        else if (consecutiveErrors >= 3) stopped = "provider_unreachable";
        continue;
      }

      consecutiveErrors = 0;
      const parsed = parseAgentOutput(result.content, { maxReplyChars: settings.max_reply_chars });
      if (!parsed.ok) {
        const failure = `invalid_output:${parsed.reason}`;
        outcomes.push(failedOutcome(benchmarkCase, failure, result.latencyMs));
        await recordUsage(pool, {
          provider_id: provider.id,
          provider_name: provider.name,
          model: provider.model,
          purpose: "benchmark",
          ok: false,
          latency_ms: result.latencyMs,
          prompt_tokens: result.promptTokens,
          completion_tokens: result.completionTokens,
          guardrail: "invalid_output",
          error: `invalid model output: ${parsed.reason}`,
        });
        continue;
      }

      const priceCheck = checkPriceGuardrails(parsed.value.reply, approved);
      const evaluated = evaluateBenchmarkCase(benchmarkCase, parsed.value, {
        approved,
        maxReplyChars: settings.max_reply_chars,
        latencyMs: result.latencyMs,
      });
      outcomes.push(evaluated);
      await recordUsage(pool, {
        provider_id: provider.id,
        provider_name: provider.name,
        model: provider.model,
        purpose: "benchmark",
        ok: priceCheck.ok,
        latency_ms: result.latencyMs,
        prompt_tokens: result.promptTokens,
        completion_tokens: result.completionTokens,
        guardrail: priceCheck.ok ? null : "price_not_approved",
        error: priceCheck.ok ? null : `reply quoted an unapproved amount (${priceCheck.amount})`,
      });
    }

    const summary = summarizeBenchmark(outcomes);
    console.log(`${provider.name} (${provider.model})`);
    console.log(
      `  passed ${summary.passed}/${summary.total} (${summary.pass_rate.toFixed(1)}%), avg ${summary.avg_latency_ms} ms`,
    );
    if (stopped !== null) console.log(`  stopped early: ${stopped}`);
    for (const outcome of summary.outcomes) {
      if (!outcome.passed) {
        console.log(`  ✗ ${outcome.case_id}: ${outcome.failures.join(", ")}`);
      }
    }
    console.log("");
  }
}

void main();
