-- Expense and account tables (PostgreSQL).
-- Readable copy of the finance migrations in lib/db/migrations.ts (tasks FN1, FN2).
-- One DDL statement per step, each safe to run again.

CREATE TABLE IF NOT EXISTS expense_categories (
  id         TEXT        PRIMARY KEY,
  name       TEXT        NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A draft can be edited. An approved expense can only be reversed, and the row
-- then says who did it, when and why.
CREATE TABLE IF NOT EXISTS expenses (
  id              TEXT          PRIMARY KEY,
  category_id     TEXT          NOT NULL REFERENCES expense_categories (id),
  description     TEXT          NOT NULL,
  amount          NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  spent_on        DATE          NOT NULL,
  status          TEXT          NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'reversed')),
  created_by      TEXT          NOT NULL,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  approved_by     TEXT,
  approved_at     TIMESTAMPTZ,
  reversed_by     TEXT,
  reversed_at     TIMESTAMPTZ,
  reversal_reason TEXT
);

CREATE INDEX IF NOT EXISTS expenses_spent_on_idx
  ON expenses (spent_on);

CREATE TABLE IF NOT EXISTS accounts (
  id         TEXT        PRIMARY KEY,
  name       TEXT        NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Signed amounts: above zero is money in. Rows are only ever added.
CREATE TABLE IF NOT EXISTS account_transactions (
  id          TEXT          PRIMARY KEY,
  account_id  TEXT          NOT NULL REFERENCES accounts (id),
  amount      NUMERIC(14,2) NOT NULL CHECK (amount <> 0),
  description TEXT          NOT NULL,
  occurred_on DATE          NOT NULL,
  recorded_by TEXT          NOT NULL,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS account_transactions_account_idx
  ON account_transactions (account_id, occurred_on);

-- Auto-posted account link for approved expenses (Q15, FN5).
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS account_id TEXT REFERENCES accounts (id);
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS transaction_id TEXT REFERENCES account_transactions (id);
