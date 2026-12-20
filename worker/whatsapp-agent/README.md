# Kodernet WhatsApp Sales Agent Worker

Standalone Node 22 / TypeScript service that receives Evolution API webhooks
for the dedicated WhatsApp number, replies to customers with the approved
Kodernet POS catalog and FAQ, stores leads in PostgreSQL (`whatsapp_agent`
schema), and raises alerts for the Kodernet One team. It is a separate
Dokploy service and shares no code, database or keys with Aluthjob.

- Node runs the `.ts` files directly (`node src/index.ts`); no build step.
- Runtime dependency: `pg` only (already approved in Kodernet One).
- The worker is the **only** component that sends WhatsApp messages through
  Evolution API. Kodernet One admin actions enqueue rows in
  `whatsapp_agent.outbox`.

## Environment variables

| Variable | Required | Meaning |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string for `kodernetone` as the restricted `whatsapp_agent_worker` role. |
| `DATABASE_CA_CERT` | no | CA certificate in PEM with literal `\n` for line breaks. When set, TLS is verified; when empty, no TLS (D35). |
| `EVOLUTION_API_URL` | yes | Evolution API base URL, for example `https://evolution.example.com`. |
| `EVOLUTION_INSTANCE` | no | WhatsApp instance name. Default `kodernet-whatsapp-bot`. |
| `EVOLUTION_API_KEY` | yes | Evolution API key (sent in the `apikey` header, never logged). |
| `WHATSAPP_AGENT_SECRET` | yes | At least 32 characters. Encrypts provider API keys stored in `whatsapp_agent.ai_providers` (AES-256-GCM). Keep it stable; changing it invalidates stored provider keys. |
| `WEBHOOK_TOKEN` | yes | At least 16 characters. Compared in constant time on `POST /webhook` (`?token=` or `x-webhook-token`). |
| `WORKER_PORT` | no | HTTP port, default `8080`. |
| `WORKER_HOST` | no | Bind address, default `0.0.0.0`. |
| `WORKER_POLL_MS` | no | Job/outbox poll interval, default `1000`. |
| `SEND_MIN_INTERVAL_MS` | no | Minimum spacing between outbound WhatsApp sends, default `2500` ms (keeps the dedicated SIM at low volume). |
| `HEALTH_CHECK_MS` | no | Evolution connection-state poll interval, default `60000`. |
| `AI_JOB_DEBOUNCE_MS` | no | Wait before answering so rapid follow-up messages collapse into one reply, default `1500`. |
| `WORKER_PUBLIC_URL` | scripts only | HTTPS origin where Evolution can reach this worker, e.g. `https://wa-bot.kodernet.example`. Required by `scripts/set-webhook.ts`. |

Secrets belong only in the Dokploy service environment (or `.env` locally,
never committed). The worker never logs phone numbers, message bodies, tokens,
API keys or raw database errors.

## Database role and grants

Run migrations first from Kodernet One (`POST /api/setup`). Create a dedicated
login role and grant only what the worker needs (example, replace the
password locally):

```sql
CREATE ROLE whatsapp_agent_worker LOGIN PASSWORD '<generated>';
GRANT USAGE ON SCHEMA whatsapp_agent TO whatsapp_agent_worker;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA whatsapp_agent TO whatsapp_agent_worker;
GRANT SELECT ON catalog_items, catalog_packages, catalog_package_items TO whatsapp_agent_worker;
```

No `DELETE` grant is needed. Admin writes (settings, providers, FAQ, staff
replies) go through Kodernet One's own database connection.

## Run locally

```bash
cd worker/whatsapp-agent
npm install          # installs pg for the standalone service
node src/index.ts
```

From the repository root the worker also resolves the root `node_modules`.

## Docker / Dokploy

Build context is the **repository root**; the Dockerfile is at
`worker/whatsapp-agent/Dockerfile`:

```bash
docker build -f worker/whatsapp-agent/Dockerfile -t kodernet-whatsapp-agent .
docker run --env-file worker/whatsapp-agent/.env -p 8080:8080 kodernet-whatsapp-agent
```

In Dokploy create a separate service for this worker (do not modify the
PostgreSQL or Evolution API services), set the Dockerfile path to
`worker/whatsapp-agent/Dockerfile` with build context `.`, expose the worker
port through the chosen domain (HTTPS in production), and set the environment
variables above.

## Evolution API webhook

The webhook is set for `MESSAGES_UPSERT` only and points at
`${WORKER_PUBLIC_URL}/webhook?token=${WEBHOOK_TOKEN}`. Preview first, then
apply:

```bash
cd worker/whatsapp-agent
EVOLUTION_API_URL=... EVOLUTION_API_KEY=... \
WORKER_PUBLIC_URL=https://wa-bot.example.com WEBHOOK_TOKEN=... \
node scripts/set-webhook.ts --dry-run

# same variables, then:
node scripts/set-webhook.ts
```

The script never prints the API key or webhook token; it reads the webhook
back with `GET /webhook/find/{instance}` and masks the token.

## Benchmarking AI providers

After adding providers in Kodernet One (owner/admin), run the fixed 14-case
sales benchmark against every enabled provider and model. It uses the
published bot settings and the approved catalog, paces requests to each
provider's `rpm_limit`, and records results in `whatsapp_agent.ai_usage` with
purpose `benchmark`:

```bash
cd worker/whatsapp-agent
DATABASE_URL=... WHATSAPP_AGENT_SECRET=... node scripts/benchmark.ts
```

Output lists each provider's pass rate, average latency and failed cases.
Provider API keys are decrypted in memory only and are never printed.

## Behaviour

- `POST /webhook?token=...` validates the token in constant time, caps the
  body at 256 KiB, ignores other Evolution instances and non-message events,
  stores new inbound messages (deduplicated by WhatsApp message id) and returns
  `200`. Duplicate deliveries are safe.
- Inbound text messages from a chat on `bot` mode enqueue (debounced) an
  `ai_reply` job. AI replies use ordered providers with per-minute/daily limits
  and automatic fallback. Output is JSON-validated; any rupee amount in the
  reply must match the approved catalog/FAQ prices.
- A customer asking for a person, or the model choosing `handoff`, switches the
  chat to `human`, cancels pending bot work, sends the configured handoff reply
  and raises a `handoff` alert. `hot_lead` moves the lead to `hot` and raises a
  `hot_lead` alert only on the transition into `hot`.
- Media or unsupported messages with no readable text switch the chat to
  `human` (unless muted) and alert the team instead of guessing.
- `STOP` / `unsubscribe` / `remove me` mutes the chat (`bot_mode = 'muted'`)
  and cancels queued bot work. `START` / `resume` / `subscribe` from a muted
  chat opts back in and queues an AI reply.
- The daily per-chat cap (`max_ai_replies_per_day`) hands the chat to a person
  with a `handoff` alert.
- `alerts` rows always appear in Kodernet One. If `alert_whatsapp_number` is
  set, `failure` and `handoff` alerts and (when `alert_on_hot_leads` is on)
  `hot_lead` alerts are also sent as WhatsApp messages.
- Outbox sends are serialised and paced by `SEND_MIN_INTERVAL_MS`. Retryable
  Evolution failures back off exponentially up to 5 attempts; 4xx message
  rejections fail immediately. Stale `sending` rows are recovered after 3
  minutes.
- Auto-pause: 3 consecutive AI failures or 5 consecutive send failures set
  `settings.paused = true`, cancel queued bot replies/jobs and create a
  `failure` alert. Staff replies still send while paused. Resuming is done in
  Kodernet One.
- Heartbeat and Evolution connection state are written to
  `whatsapp_agent.worker_state`; a connection drop raises one `failure` alert
  and a reconnect raises an `info` notice. `GET /healthz` checks PostgreSQL
  reachability.

## Forgotten / first-run notes

- Import the FAQ tab from the Google Sheet in Kodernet One before going live;
  without an approved catalog and prices the worker fails jobs and auto-pauses.
- The WhatsApp alert number, working hours and persona are configured in the
  Kodernet One WhatsApp Agent admin page and published from draft.
