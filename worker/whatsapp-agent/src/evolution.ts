// Evolution API (v2.3.x) client for the dedicated Kodernet instance.
// The API key is only sent in the `apikey` header and is never logged or
// included in error text. Response bodies are never returned to callers.
import type { EvolutionSettings } from "./config.ts";

const SEND_TIMEOUT_MS = 20_000;
const STATE_TIMEOUT_MS = 10_000;

export type SendOutcome =
  | { ok: true; waMessageId: string | null }
  | { ok: false; error: string; retryable: boolean };

export type ConnectionOutcome =
  | { ok: true; connected: boolean; state: string }
  | { ok: false; error: string };

export type EvolutionDeps = { fetch?: typeof fetch };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function instancePath(settings: EvolutionSettings, path: string): string {
  return `${settings.evolutionUrl}${path}/${encodeURIComponent(settings.evolutionInstance)}`;
}

function postHeaders(settings: EvolutionSettings): Record<string, string> {
  return { "content-type": "application/json", apikey: settings.evolutionApiKey };
}

/** `key.id` can be returned on the message object itself, under `data`, or under `response`. */
export function extractSentMessageId(body: unknown): string | null {
  if (!isRecord(body)) return null;
  const candidates: unknown[] = [
    isRecord(body.key) ? body.key.id : undefined,
    isRecord(body.data) && isRecord(body.data.key) ? body.data.key.id : undefined,
    isRecord(body.response) && isRecord(body.response.key) ? body.response.key.id : undefined,
    isRecord(body.data) && typeof body.data.id === "string" ? body.data.id : undefined,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim() !== "" && candidate.length <= 200) {
      return candidate.trim();
    }
  }
  return null;
}

/**
 * Sends a plain text WhatsApp message. `number` may be digits or a JID (both
 * are accepted by Evolution's `createJid`).
 */
export async function sendText(
  settings: EvolutionSettings,
  number: string,
  text: string,
  deps: EvolutionDeps = {},
): Promise<SendOutcome> {
  if (number.trim() === "") return { ok: false, error: "missing WhatsApp recipient", retryable: false };
  if (text.trim() === "") return { ok: false, error: "empty WhatsApp message", retryable: false };

  const doFetch = deps.fetch ?? fetch;
  let response: Response;
  try {
    response = await doFetch(instancePath(settings, "/message/sendText"), {
      method: "POST",
      headers: postHeaders(settings),
      body: JSON.stringify({ number, text, linkPreview: false }),
      redirect: "error",
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      return { ok: false, error: "Evolution API request timed out", retryable: true };
    }
    return { ok: false, error: "Could not reach Evolution API", retryable: true };
  }

  const bodyText = await response.text().catch(() => "");
  if (!response.ok) {
    return { ok: false, error: describeHttpFailure(response.status), retryable: isRetryableStatus(response.status) };
  }

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    // A 2xx with a non-JSON body still means Evolution accepted the send.
  }
  return { ok: true, waMessageId: extractSentMessageId(parsed) };
}

export function isRetryableStatus(status: number): boolean {
  // 400/413/422 are about this message or recipient; retrying the same text
  // cannot fix them and they must not pause the whole bot.
  if (status === 408 || status === 429) return true;
  if (status === 401 || status === 403 || status === 404) return true;
  return status >= 500;
}

export function describeHttpFailure(status: number): string {
  if (status === 401 || status === 403) return `Evolution API rejected the API key (HTTP ${status})`;
  if (status === 404) return "Evolution API instance was not found (HTTP 404)";
  if (status === 408) return "Evolution API timed out (HTTP 408)";
  if (status === 429) return "Evolution API rate limited the request (HTTP 429)";
  if (status >= 500) return `Evolution API server error (HTTP ${status})`;
  return `Evolution API rejected the message (HTTP ${status})`;
}

/** Reads the instance connection state (`open` means connected). */
export async function connectionState(
  settings: EvolutionSettings,
  deps: EvolutionDeps = {},
): Promise<ConnectionOutcome> {
  const doFetch = deps.fetch ?? fetch;
  let response: Response;
  try {
    response = await doFetch(instancePath(settings, "/instance/connectionState"), {
      method: "GET",
      headers: { apikey: settings.evolutionApiKey },
      redirect: "error",
      signal: AbortSignal.timeout(STATE_TIMEOUT_MS),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      return { ok: false, error: "Evolution API state check timed out" };
    }
    return { ok: false, error: "Could not reach Evolution API for the connection state" };
  }

  const bodyText = await response.text().catch(() => "");
  if (!response.ok) return { ok: false, error: describeHttpFailure(response.status) };

  let body: unknown;
  try {
    body = JSON.parse(bodyText);
  } catch {
    return { ok: false, error: "Evolution API sent an unreadable connection state" };
  }
  if (!isRecord(body)) return { ok: false, error: "Evolution API sent an unreadable connection state" };
  const instance = isRecord(body.instance) ? body.instance : null;
  const candidate = instance && typeof instance.state === "string" ? instance.state : body.state;
  if (typeof candidate !== "string" || candidate.trim() === "") {
    return { ok: false, error: "Evolution API sent an unknown connection state" };
  }
  const state = candidate.trim().toLowerCase().slice(0, 30);
  return { ok: true, connected: state === "open", state };
}
