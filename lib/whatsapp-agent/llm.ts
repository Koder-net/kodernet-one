// OpenAI-compatible chat completions client with timeouts and safe errors.
// Pure module: only uses global fetch and its caller's clock/signal.

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export type ChatRequest = {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: readonly ChatMessage[];
  temperature?: number;
  timeoutMs?: number;
  maxTokens?: number;
};

export type ChatSuccess = {
  ok: true;
  content: string;
  latencyMs: number;
  promptTokens: number | null;
  completionTokens: number | null;
};

export type ChatFailure = {
  ok: false;
  error: string;
  code: "config" | "timeout" | "network" | "http" | "bad_response";
  httpStatus?: number;
  retryAfterMs?: number;
  latencyMs: number;
};

export type ChatResult = ChatSuccess | ChatFailure;

export type ChatDeps = { fetch?: typeof fetch; now?: () => number };

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_ERROR_BODY = 2000;

/** Joins a base URL and `/chat/completions`, trimming trailing slashes. */
export function chatCompletionsUrl(baseUrl: string): string {
  return `${baseUrl.trim().replace(/\/+$/, "")}/chat/completions`;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

/** Removes secrets and control characters, then keeps a short single line. */
export function safeDetail(text: string, apiKey: string): string {
  let value = text;
  if (apiKey.length >= 4) value = value.split(apiKey).join("[hidden]");
  return value
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
}

function friendlyHttpStatus(status: number): string {
  if (status === 400 || status === 422) return "provider rejected the request";
  if (status === 401) return "invalid API key";
  if (status === 403) return "access denied";
  if (status === 404) return "model or endpoint not found";
  if (status === 408) return "provider timed out";
  if (status === 429) return "rate limited by provider";
  if (status >= 500) return "provider server error";
  return "provider request failed";
}

/** Pulls a short provider message without ever echoing the key. */
function providerMessage(bodyText: string, apiKey: string): string {
  let message = "";
  try {
    const body = record(JSON.parse(bodyText));
    const error = body.error;
    if (typeof error === "string") message = error;
    else if (typeof error === "object" && error !== null) {
      const value = record(error).message;
      if (typeof value === "string") message = value;
    }
    if (message === "" && typeof body.message === "string") message = body.message;
    if (message === "" && typeof body.detail === "string") message = body.detail;
  } catch {
    message = bodyText;
  }
  return safeDetail(message, apiKey);
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(Math.round(seconds * 1000), 15 * 60_000);
  return undefined;
}

function messageText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        if (typeof part === "string") return part;
        const object = record(part);
        return typeof object.text === "string" ? object.text : "";
      })
      .join("");
  }
  return "";
}

function tokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/** Calls an OpenAI-compatible `/chat/completions` endpoint. Never throws. */
export async function chatCompletion(req: ChatRequest, deps: ChatDeps = {}): Promise<ChatResult> {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const started = now();
  const elapsed = (): number => Math.max(0, Math.round(now() - started));

  if (req.apiKey.trim() === "") {
    return { ok: false, error: "missing API key", code: "config", latencyMs: 0 };
  }
  if (req.model.trim() === "") {
    return { ok: false, error: "missing model", code: "config", latencyMs: 0 };
  }

  const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const payload = {
    model: req.model,
    messages: req.messages,
    temperature: req.temperature ?? 0.3,
    max_tokens: req.maxTokens ?? 900,
    stream: false,
  };

  let response: Response;
  try {
    response = await doFetch(chatCompletionsUrl(req.baseUrl), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${req.apiKey}`,
      },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    const message = error instanceof Error ? `${error.name} ${error.message}` : "";
    if (name === "TimeoutError" || name === "AbortError" || /timeout|abort/i.test(message)) {
      return { ok: false, error: `request timed out after ${timeoutMs} ms`, code: "timeout", latencyMs: elapsed() };
    }
    return { ok: false, error: "could not reach the provider", code: "network", latencyMs: elapsed() };
  }

  const bodyText = await response.text().catch(() => "");

  if (!response.ok) {
    const summary = friendlyHttpStatus(response.status);
    const detail = providerMessage(bodyText.slice(0, MAX_ERROR_BODY), req.apiKey);
    const retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
    return {
      ok: false,
      error: `${summary} (HTTP ${response.status})${detail ? `: ${detail}` : ""}`,
      code: "http",
      httpStatus: response.status,
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      latencyMs: elapsed(),
    };
  }

  let body: Record<string, unknown>;
  try {
    body = record(JSON.parse(bodyText));
  } catch {
    return { ok: false, error: "provider sent a response that is not JSON", code: "bad_response", latencyMs: elapsed() };
  }

  const choices = body.choices;
  const first = Array.isArray(choices) ? record(choices[0]) : {};
  const message = record(first.message);
  const content = messageText(message.content).trim();
  if (content === "") {
    return { ok: false, error: "provider returned an empty message", code: "bad_response", latencyMs: elapsed() };
  }

  const usage = record(body.usage);
  return {
    ok: true,
    content,
    latencyMs: elapsed(),
    promptTokens: tokenCount(usage.prompt_tokens),
    completionTokens: tokenCount(usage.completion_tokens),
  };
}
