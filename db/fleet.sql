-- Licence server and fleet tables (PostgreSQL), as ported from pos-license-server (F19).
-- Readable copy of the fleet migrations in lib/db/migrations.ts (task F6).
-- One DDL statement per step, each safe to run again.

CREATE TABLE IF NOT EXISTS licenses (
  id            SERIAL PRIMARY KEY,
  key           VARCHAR(50)  UNIQUE NOT NULL,
  machine_id    VARCHAR(255),
  type          VARCHAR(20)  NOT NULL DEFAULT 'lifetime',
  activated_at  TIMESTAMPTZ,
  expires_at    TIMESTAMPTZ,
  is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
  customer_name VARCHAR(255),
  notes         TEXT,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Columns added after the first license-server deployments.
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS type VARCHAR(20) NOT NULL DEFAULT 'lifetime';

ALTER TABLE licenses ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

ALTER TABLE licenses ADD COLUMN IF NOT EXISTS installments_paid INT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS installations (
  id               SERIAL PRIMARY KEY,
  machine_id       VARCHAR(255) UNIQUE NOT NULL,
  hostname         VARCHAR(255),
  cpu_model        VARCHAR(255),
  platform         VARCHAR(50),
  os_version       VARCHAR(100),
  arch             VARCHAR(20),
  total_ram_gb     NUMERIC(5,1),
  app_version      VARCHAR(20),
  ip_address       VARCHAR(50),
  country          VARCHAR(100),
  city             VARCHAR(100),
  trial_started_at TIMESTAMPTZ,
  last_seen_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  license_key      VARCHAR(50),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Remote-control and labelling columns.
ALTER TABLE installations ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE installations ADD COLUMN IF NOT EXISTS lock_reason TEXT;

ALTER TABLE installations ADD COLUMN IF NOT EXISTS nickname VARCHAR(255);

ALTER TABLE installations ADD COLUMN IF NOT EXISTS last_heartbeat_at TIMESTAMPTZ;

-- Health and storage snapshot, one row per machine.
CREATE TABLE IF NOT EXISTS installation_stats (
  machine_id      VARCHAR(255) PRIMARY KEY,
  db_size_mb      NUMERIC(10,2),
  disk_free_gb    NUMERIC(10,2),
  disk_total_gb   NUMERIC(10,2),
  ram_used_gb     NUMERIC(10,2),
  uptime_seconds  BIGINT,
  app_version     VARCHAR(20),
  last_backup_at  TIMESTAMPTZ,
  sales_today     INT     DEFAULT 0,
  revenue_today   NUMERIC(14,2) DEFAULT 0,
  sales_total     INT     DEFAULT 0,
  revenue_total   NUMERIC(14,2) DEFAULT 0,
  pos_user_count  INT     DEFAULT 0,
  branch_count    INT     DEFAULT 0,
  product_count   INT     DEFAULT 0,
  customer_count  INT     DEFAULT 0,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- POS user accounts inside each installation. pos_user_id is text, not INT:
-- real installs store UUID strings (AGENTS.md 5.7). Never narrow it.
CREATE TABLE IF NOT EXISTS pos_users (
  id             SERIAL PRIMARY KEY,
  machine_id     VARCHAR(255) NOT NULL,
  pos_user_id    VARCHAR(64),
  username       VARCHAR(255),
  name           VARCHAR(255),
  role           VARCHAR(50),
  active         BOOLEAN DEFAULT TRUE,
  last_login_at  TIMESTAMPTZ,
  synced_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (machine_id, pos_user_id)
);

CREATE TABLE IF NOT EXISTS pos_branches (
  id            SERIAL PRIMARY KEY,
  machine_id    VARCHAR(255) NOT NULL,
  pos_branch_id VARCHAR(64),
  name          VARCHAR(255),
  address       TEXT,
  phone         VARCHAR(50),
  is_default    BOOLEAN DEFAULT FALSE,
  active        BOOLEAN DEFAULT TRUE,
  synced_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (machine_id, pos_branch_id)
);

-- Databases created while these ids were INT: widen them to text.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'pos_users'
               AND column_name = 'pos_user_id' AND data_type <> 'character varying') THEN
    ALTER TABLE pos_users ALTER COLUMN pos_user_id TYPE VARCHAR(64) USING pos_user_id::text;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'pos_branches'
               AND column_name = 'pos_branch_id' AND data_type <> 'character varying') THEN
    ALTER TABLE pos_branches ALTER COLUMN pos_branch_id TYPE VARCHAR(64) USING pos_branch_id::text;
  END IF;
END $$;

-- Daily sales rollup per installation.
CREATE TABLE IF NOT EXISTS daily_stats (
  machine_id   VARCHAR(255) NOT NULL,
  date         DATE NOT NULL,
  sales_count  INT DEFAULT 0,
  revenue      NUMERIC(14,2) DEFAULT 0,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (machine_id, date)
);

CREATE TABLE IF NOT EXISTS remote_logs (
  id             BIGSERIAL PRIMARY KEY,
  machine_id     VARCHAR(255) NOT NULL,
  level          VARCHAR(20)  NOT NULL DEFAULT 'info',
  category       VARCHAR(50),
  message        TEXT         NOT NULL,
  meta           JSONB,
  pos_created_at TIMESTAMPTZ,
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_remote_logs_machine ON remote_logs (machine_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_remote_logs_level ON remote_logs (level, created_at DESC);

-- Remote commands queue.
CREATE TABLE IF NOT EXISTS commands (
  id           SERIAL PRIMARY KEY,
  machine_id   VARCHAR(255) NOT NULL,
  type         VARCHAR(50)  NOT NULL,
  payload      JSONB,
  status       VARCHAR(20)  NOT NULL DEFAULT 'pending',
  result       TEXT,
  created_by   VARCHAR(100),
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  delivered_at TIMESTAMPTZ,
  acked_at     TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_commands_pending ON commands (machine_id, status);

-- Admin action audit trail.
CREATE TABLE IF NOT EXISTS admin_audit (
  id         BIGSERIAL PRIMARY KEY,
  action     VARCHAR(100) NOT NULL,
  target     VARCHAR(255),
  detail     JSONB,
  ip_address VARCHAR(50),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit (created_at DESC);

-- Who did it: a staff account id, or break-glass (F10).
ALTER TABLE admin_audit ADD COLUMN IF NOT EXISTS actor_id TEXT;

-- Licence key hashing, masked preview, and edition separation (L2, D24).
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS key_hash TEXT;

DO $$ BEGIN IF EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema = current_schema() AND table_name = 'licenses' AND column_name = 'key_hash'
) THEN
  CREATE UNIQUE INDEX IF NOT EXISTS licenses_key_hash_idx ON licenses (key_hash);
END IF; END $$;

ALTER TABLE licenses ADD COLUMN IF NOT EXISTS key_preview VARCHAR(50);

ALTER TABLE licenses ADD COLUMN IF NOT EXISTS edition VARCHAR(20) NOT NULL DEFAULT 'pro_offline';

ALTER TABLE installations ADD COLUMN IF NOT EXISTS license_key_hash TEXT;

DO $$ BEGIN IF EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema = current_schema() AND table_name = 'licenses' AND column_name = 'key_hash'
) THEN
  UPDATE licenses
  SET key_hash = encode(sha256(convert_to(upper(trim(key)), 'UTF8')), 'hex'),
      key_preview = CASE
        WHEN position('-' in trim(key)) > 0 THEN split_part(upper(trim(key)), '-', 1) || '-****-****-****-' || right(upper(trim(key)), 4)
        ELSE '****-' || right(upper(trim(key)), 4)
      END,
      key = 'sha256:' || substr(encode(sha256(convert_to(upper(trim(key)), 'UTF8')), 'hex'), 1, 32)
  WHERE key_hash IS NULL AND key NOT LIKE 'sha256:%';
  UPDATE installations
  SET license_key_hash = encode(sha256(convert_to(upper(trim(license_key)), 'UTF8')), 'hex'),
      license_key = 'sha256:' || substr(encode(sha256(convert_to(upper(trim(license_key)), 'UTF8')), 'hex'), 1, 32)
  WHERE license_key IS NOT NULL AND license_key_hash IS NULL AND license_key NOT LIKE 'sha256:%';
END IF; END $$;

-- Mobile POS telemetry (F34). The Flutter app sends counts and totals only.
CREATE TABLE IF NOT EXISTS mobile_devices (
  device_id       TEXT PRIMARY KEY,
  shop_name       TEXT,
  platform        TEXT,
  app_version     TEXT,
  ip_address      VARCHAR(50),
  sales_today     INT           NOT NULL DEFAULT 0,
  revenue_today   NUMERIC(14,2) NOT NULL DEFAULT 0,
  sales_total     INT           NOT NULL DEFAULT 0,
  revenue_total   NUMERIC(14,2) NOT NULL DEFAULT 0,
  product_count   INT           NOT NULL DEFAULT 0,
  customer_count  INT           NOT NULL DEFAULT 0,
  last_sent_at    TIMESTAMPTZ,
  first_seen_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  last_seen_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS mobile_daily_stats (
  device_id   TEXT          NOT NULL,
  date        DATE          NOT NULL,
  sales_count INT           NOT NULL DEFAULT 0,
  revenue     NUMERIC(14,2) NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  PRIMARY KEY (device_id, date)
);

-- fleet-30-licenses-key-plain: the full key, so the Licences page can show it (D36).
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS key_plain TEXT;

-- fleet-42-installations-contact-number: the customer's phone number, to reach them about this device.
ALTER TABLE installations ADD COLUMN IF NOT EXISTS contact_number VARCHAR(30);

-- fleet-43-installations-anydesk-id: to connect to this device for remote support.
ALTER TABLE installations ADD COLUMN IF NOT EXISTS anydesk_id VARCHAR(50);
