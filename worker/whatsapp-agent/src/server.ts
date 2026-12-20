// HTTP server for the worker: Evolution's messages.upsert webhook and a health check.
// The webhook is authorised by the WEBHOOK_TOKEN query parameter (or x-webhook-token).
import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { VERSION, type WorkerConfig } from "./config.ts";
import { parseWebhook, type InboundMessage } from "./inbound.ts";
import { logFailure, logInfo } from "./log.ts";

const MAX_BODY_BYTES = 256 * 1024;

export type WebhookDeps = {
  storeInbound: (message: InboundMessage) => Promise<{ duplicate: boolean; action: string }>;
  checkDb: () => Promise<boolean>;
};

export type HttpHandle = { close: () => Promise<void> };

/** Constant-time comparison of the provided token with the configured one. */
export function tokenMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) {
    // Burn a comparison anyway so the time taken does not reveal the length match.
    timingSafeEqual(b, b);
    return false;
  }
  return timingSafeEqual(a, b);
}

function readBody(req: IncomingMessage, limit: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const settle = (value: Buffer | null): void => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        settle(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => settle(Buffer.concat(chunks)));
    req.on("error", (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded) return;
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

function requestToken(req: IncomingMessage): string {
  let token = "";
  try {
    const url = new URL(req.url ?? "/", "http://worker.local");
    token = url.searchParams.get("token") ?? "";
  } catch {
    token = "";
  }
  if (token === "") {
    const header = req.headers["x-webhook-token"];
    token = typeof header === "string" ? header.trim() : "";
  }
  return token;
}

/**
 * Starts the worker's HTTP listener. `POST /webhook?token=...` accepts
 * Evolution webhook bodies; `GET /healthz` reports database reachability.
 * The server is the only part that listens publicly; all heavy work runs in
 * the background loops started by `startWorker`.
 */
export function startHttpServer(config: WorkerConfig, deps: WebhookDeps): Promise<HttpHandle> {
  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? "GET";
    let pathname = "/";
    try {
      pathname = new URL(req.url ?? "/", "http://worker.local").pathname;
    } catch {
      pathname = "/";
    }

    if (pathname === "/healthz") {
      if (method !== "GET") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return;
      }
      const ok = await deps.checkDb().catch(() => false);
      sendJson(res, ok ? 200 : 503, { ok, service: "kodernet-whatsapp-agent", version: VERSION });
      return;
    }

    if (pathname === "/webhook") {
      if (method !== "POST") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return;
      }
      const provided = requestToken(req);
      if (provided === "" || !tokenMatches(provided, config.webhookToken)) {
        sendJson(res, 401, { ok: false, error: "unauthorized" });
        return;
      }

      const body = await readBody(req, MAX_BODY_BYTES);
      if (body === null) {
        sendJson(res, 413, { ok: false, error: "payload_too_large" });
        return;
      }
      let payload: unknown;
      try {
        payload = JSON.parse(body.toString("utf8"));
      } catch {
        sendJson(res, 400, { ok: false, error: "invalid_json" });
        return;
      }

      const parsed = parseWebhook(payload, config.evolutionInstance);
      if (parsed.kind !== "messages" || parsed.messages.length === 0) {
        // Connection updates are polled by the worker; unknown events are ignored
        // with 200 so Evolution does not retry them.
        sendJson(res, 200, { ok: true, accepted: 0 });
        return;
      }

      let accepted = 0;
      let duplicates = 0;
      try {
        for (const message of parsed.messages) {
          const outcome = await deps.storeInbound(message);
          if (outcome.duplicate) duplicates += 1;
          else accepted += 1;
        }
      } catch (error) {
        logFailure("webhook store", error);
        // A 5xx makes Evolution retry; already-stored messages are deduplicated.
        sendJson(res, 500, { ok: false, error: "store_failed" });
        return;
      }

      if (accepted > 0) {
        logInfo(
          `[webhook] stored ${accepted} new message(s)` +
            (duplicates > 0 ? `, ignored ${duplicates} duplicate(s)` : ""),
        );
      }
      sendJson(res, 200, { ok: true, accepted, duplicates });
      return;
    }

    sendJson(res, 404, { ok: false, error: "not_found" });
  }

  const server = createServer((req, res) => {
    void handle(req, res).catch((error) => {
      logFailure("http request", error);
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: "internal_error" });
      else res.end();
    });
  });

  return new Promise<HttpHandle>((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, () => {
      server.off("error", reject);
      server.on("error", (error) => logFailure("http server", error));
      resolve({
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    });
  });
}
