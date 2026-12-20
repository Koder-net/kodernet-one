// Configures the Evolution API instance webhook to call the worker for
// MESSAGES_UPSERT only, using the worker's query token for authorization.
//
// Usage: node scripts/set-webhook.ts [--dry-run]
// Needs: EVOLUTION_API_URL, EVOLUTION_API_KEY, EVOLUTION_INSTANCE (optional),
//        WORKER_PUBLIC_URL, WEBHOOK_TOKEN.
// Never prints the API key or the webhook token.
import { pathToFileURL } from "node:url";
import {
  MIN_WEBHOOK_TOKEN_LENGTH,
  readEvolutionConfig,
  type EvolutionSettings,
} from "../src/config.ts";

const TIMEOUT_MS = 15_000;

function isLocal(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

/** Public worker origin without trailing slash; production must be HTTPS. */
export function readWorkerPublicUrl(env: Readonly<Record<string, string | undefined>>): string | null {
  const raw = env.WORKER_PUBLIC_URL?.trim().replace(/\/+$/, "") ?? "";
  if (raw === "") return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal(url.hostname))) return null;
    if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return null;
    if (url.pathname !== "" && url.pathname !== "/") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** The webhook URL sent to Evolution: worker origin + /webhook?token=... */
export function buildWebhookUrl(publicUrl: string, token: string): string {
  return `${publicUrl.replace(/\/+$/, "")}/webhook?token=${encodeURIComponent(token)}`;
}

/** Hides the token query parameter and any secret value before printing. */
export function redactWebhookUrl(url: string, secret: string): string {
  let text = url;
  try {
    const parsed = new URL(url);
    if (parsed.searchParams.has("token")) parsed.searchParams.set("token", "***");
    text = parsed.toString();
  } catch {
    // Not a URL: still scrub the token value below.
  }
  if (secret !== "") text = text.split(secret).join("***");
  return text;
}

function sanitize(text: string, secrets: readonly string[]): string {
  let safe = text;
  for (const secret of secrets) {
    if (secret !== "") safe = safe.split(secret).join("***");
  }
  return safe.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
}

function webhookEndpoint(settings: EvolutionSettings): string {
  return `${settings.evolutionUrl}/webhook/set/${encodeURIComponent(settings.evolutionInstance)}`;
}

function findEndpoint(settings: EvolutionSettings): string {
  return `${settings.evolutionUrl}/webhook/find/${encodeURIComponent(settings.evolutionInstance)}`;
}

export async function main(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): Promise<number> {
  const errors: string[] = [];
  const evolution = readEvolutionConfig(env);
  if (!evolution.ok) errors.push(...evolution.errors);

  const publicUrl = readWorkerPublicUrl(env);
  if (publicUrl === null) {
    errors.push("WORKER_PUBLIC_URL must be an HTTPS origin (for example https://wa-bot.example.com)");
  }
  const token = env.WEBHOOK_TOKEN?.trim() ?? "";
  if (token.length < MIN_WEBHOOK_TOKEN_LENGTH) {
    errors.push(`WEBHOOK_TOKEN must be at least ${MIN_WEBHOOK_TOKEN_LENGTH} characters`);
  }
  if (errors.length > 0 || !evolution.ok || publicUrl === null) {
    console.error("Configuration errors:");
    for (const error of errors) console.error(`- ${error}`);
    return 1;
  }

  const settings = evolution.value;
  const webhookUrl = buildWebhookUrl(publicUrl, token);
  const body = {
    webhook: {
      enabled: true,
      url: webhookUrl,
      byEvents: false,
      base64: false,
      events: ["MESSAGES_UPSERT"],
    },
  };

  if (argv.includes("--dry-run")) {
    console.log(
      JSON.stringify(
        {
          dry_run: true,
          instance: settings.evolutionInstance,
          endpoint: webhookEndpoint(settings),
          webhook: { enabled: true, url: redactWebhookUrl(webhookUrl, token), byEvents: false, base64: false, events: ["MESSAGES_UPSERT"] },
        },
        null,
        2,
      ),
    );
    return 0;
  }

  let response: Response;
  try {
    response = await fetch(webhookEndpoint(settings), {
      method: "POST",
      headers: { "content-type": "application/json", apikey: settings.evolutionApiKey },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    console.error(`Could not reach Evolution API (${name}).`);
    return 1;
  }
  const text = await response.text().catch(() => "");
  if (!response.ok) {
    console.error(`Evolution API refused the webhook (HTTP ${response.status}): ${sanitize(text, [token, settings.evolutionApiKey])}`);
    return 1;
  }

  // Read it back so the operator sees what Evolution stored. Never print the token.
  type FoundWebhook = { enabled?: unknown; url?: unknown; events?: unknown };
  let found: FoundWebhook | null = null;
  try {
    const check = await fetch(findEndpoint(settings), {
      method: "GET",
      headers: { apikey: settings.evolutionApiKey },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (check.ok) {
      const parsed: unknown = await check.json();
      if (typeof parsed === "object" && parsed !== null) found = parsed as FoundWebhook;
    }
  } catch {
    found = null;
  }

  console.log(`Webhook set on instance ${settings.evolutionInstance} for MESSAGES_UPSERT.`);
  if (found) {
    console.log(
      JSON.stringify({
        enabled: found.enabled === true,
        url: typeof found.url === "string" ? redactWebhookUrl(found.url, token) : null,
        events: Array.isArray(found.events) ? found.events : null,
      }),
    );
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main(process.argv.slice(2), process.env).then((code) => {
    process.exitCode = code;
  });
}
