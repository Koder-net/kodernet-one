-- Staff accounts (PostgreSQL).
-- Readable copy of the staff migrations in lib/db/migrations.ts.
-- One DDL statement per step, each safe to run again.

CREATE TABLE IF NOT EXISTS staff_users (
  id            TEXT        PRIMARY KEY,
  username      TEXT        NOT NULL UNIQUE,
  name          TEXT        NOT NULL,
  role          TEXT        NOT NULL CHECK (role IN ('owner', 'admin', 'staff')),
  password_hash TEXT        NOT NULL,
  disabled_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Password and one-time code sign in (F9).
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS totp_secret TEXT;
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS totp_last_step BIGINT;
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS failed_logins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS sessions_valid_after TIMESTAMPTZ;
