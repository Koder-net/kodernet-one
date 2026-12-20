-- WhatsApp sales-agent schema (PostgreSQL).
-- Readable copy of the whatsapp migrations in lib/db/migrations.ts.
-- One DDL statement per step, each safe to run again.
-- Data here (phone numbers, transcripts, lead notes) is personal data (Sri Lanka PDPA, AGENTS.md 5.8).

CREATE SCHEMA IF NOT EXISTS whatsapp_agent;

CREATE TABLE IF NOT EXISTS whatsapp_agent.settings (
  id            TEXT        PRIMARY KEY,
  draft         JSONB       NOT NULL DEFAULT '{}'::jsonb,
  published     JSONB       NOT NULL DEFAULT '{}'::jsonb,
  published_at  TIMESTAMPTZ,
  published_by  TEXT,
  paused        BOOLEAN     NOT NULL DEFAULT FALSE,
  paused_reason TEXT,
  paused_at     TIMESTAMPTZ,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS whatsapp_agent.contacts (
  id              TEXT        PRIMARY KEY,
  remote_jid      TEXT        NOT NULL UNIQUE,
  phone           TEXT,
  push_name       TEXT,
  lead_status     TEXT        NOT NULL DEFAULT 'new' CHECK (lead_status IN ('new', 'engaged', 'warm', 'hot', 'customer', 'not_interested')),
  bot_mode        TEXT        NOT NULL DEFAULT 'bot' CHECK (bot_mode IN ('bot', 'human', 'muted')),
  assigned_to     TEXT,
  language        TEXT        CHECK (language IS NULL OR language IN ('en', 'si', 'ta', 'singlish', 'other')),
  business_type   TEXT,
  shop_name       TEXT,
  district        TEXT,
  lead_summary    TEXT        NOT NULL DEFAULT '',
  notes           TEXT        NOT NULL DEFAULT '',
  last_inbound_at TIMESTAMPTZ,
  last_outbound_at TIMESTAMPTZ,
  last_message_at TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS whatsapp_agent.messages (
  id            TEXT        PRIMARY KEY,
  contact_id    TEXT        NOT NULL REFERENCES whatsapp_agent.contacts (id),
  wa_message_id TEXT        UNIQUE,
  direction     TEXT        NOT NULL CHECK (direction IN ('in', 'out')),
  sender        TEXT        NOT NULL CHECK (sender IN ('customer', 'bot', 'staff', 'system')),
  kind          TEXT        NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'image', 'audio', 'video', 'document', 'sticker', 'other')),
  body          TEXT        NOT NULL DEFAULT '',
  status        TEXT        NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'queued', 'sent', 'failed', 'skipped')),
  provider_id   TEXT,
  model         TEXT,
  latency_ms    INTEGER,
  guardrail     TEXT,
  error         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at       TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS whatsapp_agent.jobs (
  id          TEXT        PRIMARY KEY,
  kind        TEXT        NOT NULL CHECK (kind IN ('ai_reply')),
  contact_id  TEXT        NOT NULL REFERENCES whatsapp_agent.contacts (id),
  payload     JSONB       NOT NULL DEFAULT '{}'::jsonb,
  status      TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done', 'failed')),
  attempts    INTEGER     NOT NULL DEFAULT 0,
  run_after   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at   TIMESTAMPTZ,
  last_error  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS whatsapp_agent.alerts (
  id              TEXT        PRIMARY KEY,
  contact_id      TEXT        REFERENCES whatsapp_agent.contacts (id),
  kind            TEXT        NOT NULL CHECK (kind IN ('hot_lead', 'handoff', 'failure', 'info')),
  title           TEXT        NOT NULL,
  detail          TEXT        NOT NULL DEFAULT '',
  notify_status   TEXT        NOT NULL DEFAULT 'skipped' CHECK (notify_status IN ('skipped', 'queued', 'sent', 'failed')),
  notified_at     TIMESTAMPTZ,
  acknowledged_at TIMESTAMPTZ,
  acknowledged_by TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS whatsapp_agent.outbox (
  id              TEXT        PRIMARY KEY,
  contact_id      TEXT        REFERENCES whatsapp_agent.contacts (id),
  message_id      TEXT        REFERENCES whatsapp_agent.messages (id),
  alert_id        TEXT,
  kind            TEXT        NOT NULL CHECK (kind IN ('reply', 'staff', 'alert')),
  to_number       TEXT        NOT NULL,
  body            TEXT        NOT NULL,
  status          TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'cancelled')),
  attempts        INTEGER     NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at       TIMESTAMPTZ,
  sent_at         TIMESTAMPTZ,
  wa_message_id   TEXT,
  last_error      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS whatsapp_agent.ai_providers (
  id                 TEXT         PRIMARY KEY,
  name               TEXT         NOT NULL UNIQUE,
  preset             TEXT         NOT NULL DEFAULT 'custom' CHECK (preset IN ('groq', 'gemini', 'nvidia', 'openrouter', 'custom')),
  base_url           TEXT         NOT NULL CHECK (base_url LIKE 'https://%'),
  model              TEXT         NOT NULL,
  api_key_ciphertext TEXT         NOT NULL DEFAULT '',
  api_key_hint       TEXT         NOT NULL DEFAULT '',
  enabled            BOOLEAN      NOT NULL DEFAULT TRUE,
  position           INTEGER      NOT NULL DEFAULT 100 CHECK (position >= 1 AND position <= 9999),
  rpm_limit          INTEGER      NOT NULL DEFAULT 8 CHECK (rpm_limit >= 1 AND rpm_limit <= 600),
  daily_limit        INTEGER      NOT NULL DEFAULT 200 CHECK (daily_limit >= 1 AND daily_limit <= 100000),
  timeout_ms         INTEGER      NOT NULL DEFAULT 30000 CHECK (timeout_ms >= 1000 AND timeout_ms <= 120000),
  temperature        NUMERIC(3,2) NOT NULL DEFAULT 0.30 CHECK (temperature >= 0 AND temperature <= 1.5),
  last_ok_at         TIMESTAMPTZ,
  last_error_at      TIMESTAMPTZ,
  last_error         TEXT,
  created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS whatsapp_agent.ai_usage (
  id                TEXT        PRIMARY KEY,
  provider_id       TEXT        NOT NULL,
  provider_name     TEXT        NOT NULL DEFAULT '',
  model             TEXT        NOT NULL,
  purpose           TEXT        NOT NULL CHECK (purpose IN ('reply', 'test', 'provider_test', 'benchmark')),
  ok                BOOLEAN     NOT NULL,
  latency_ms        INTEGER     NOT NULL DEFAULT 0,
  prompt_tokens     INTEGER,
  completion_tokens INTEGER,
  guardrail         TEXT,
  error             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS whatsapp_agent.worker_state (
  id                   TEXT        PRIMARY KEY,
  instance_name        TEXT        NOT NULL DEFAULT '',
  version              TEXT        NOT NULL DEFAULT '',
  heartbeat_at              TIMESTAMPTZ,
  started_at                TIMESTAMPTZ,
  evolution_connected       BOOLEAN,
  evolution_checked_at      TIMESTAMPTZ,
  last_inbound_at           TIMESTAMPTZ,
  last_reply_at             TIMESTAMPTZ,
  last_alert_at             TIMESTAMPTZ,
  consecutive_failures      INTEGER     NOT NULL DEFAULT 0,
  consecutive_send_failures INTEGER     NOT NULL DEFAULT 0,
  last_error                TEXT,
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS whatsapp_agent.faq_entries (
  id         TEXT        PRIMARY KEY,
  code       TEXT        NOT NULL UNIQUE,
  topic      TEXT        NOT NULL DEFAULT '',
  question   TEXT        NOT NULL,
  answer     TEXT        NOT NULL,
  language   TEXT        NOT NULL DEFAULT 'en',
  enabled    BOOLEAN     NOT NULL DEFAULT TRUE,
  source     TEXT        NOT NULL DEFAULT 'sheet',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS messages_contact_created_idx ON whatsapp_agent.messages (contact_id, created_at);

CREATE UNIQUE INDEX IF NOT EXISTS jobs_pending_ai_idx ON whatsapp_agent.jobs (contact_id) WHERE kind = 'ai_reply' AND status = 'pending';

CREATE INDEX IF NOT EXISTS jobs_due_idx ON whatsapp_agent.jobs (status, run_after);

CREATE INDEX IF NOT EXISTS outbox_due_idx ON whatsapp_agent.outbox (status, next_attempt_at);

CREATE INDEX IF NOT EXISTS alerts_created_idx ON whatsapp_agent.alerts (created_at DESC);

CREATE INDEX IF NOT EXISTS providers_order_idx ON whatsapp_agent.ai_providers (enabled, position);

CREATE INDEX IF NOT EXISTS usage_provider_created_idx ON whatsapp_agent.ai_usage (provider_id, created_at);

CREATE INDEX IF NOT EXISTS contacts_last_message_idx ON whatsapp_agent.contacts (last_message_at DESC);

CREATE INDEX IF NOT EXISTS contacts_phone_idx ON whatsapp_agent.contacts (phone) WHERE phone IS NOT NULL;
