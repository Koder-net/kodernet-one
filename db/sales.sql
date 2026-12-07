-- Quotation and invoice tables (PostgreSQL).
-- Readable copy of the sales migrations in lib/db/migrations.ts (tasks QT2, S1).
-- One DDL statement per step, each safe to run again.

-- issued_at is empty only for a draft (QT3).
CREATE TABLE IF NOT EXISTS quotations (
  id            TEXT        PRIMARY KEY,
  customer_name TEXT        NOT NULL,
  created_by    TEXT        NOT NULL,
  issued_at     TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- item_name and unit_price are copies taken at issue, not live catalog values.
CREATE TABLE IF NOT EXISTS quotation_lines (
  id           TEXT          PRIMARY KEY,
  quotation_id TEXT          NOT NULL REFERENCES quotations (id),
  line_no      INTEGER       NOT NULL CHECK (line_no > 0),
  item_id      TEXT          NOT NULL REFERENCES catalog_items (id),
  item_name    TEXT          NOT NULL,
  unit_price   NUMERIC(14,2) NOT NULL CHECK (unit_price > 0),
  quantity     INTEGER       NOT NULL CHECK (quantity > 0),
  UNIQUE (quotation_id, line_no)
);

-- One counter per year. Taking a number and storing the invoice share a transaction.
CREATE TABLE IF NOT EXISTS invoice_sequences (
  id          TEXT    PRIMARY KEY,
  year        INTEGER NOT NULL UNIQUE,
  last_number INTEGER NOT NULL CHECK (last_number > 0)
);

CREATE TABLE IF NOT EXISTS invoices (
  id            TEXT        PRIMARY KEY,
  number        TEXT        NOT NULL UNIQUE,
  year          INTEGER     NOT NULL,
  seq           INTEGER     NOT NULL CHECK (seq > 0),
  customer_name TEXT        NOT NULL,
  created_by    TEXT        NOT NULL,
  issued_at     TIMESTAMPTZ NOT NULL,
  UNIQUE (year, seq)
);

CREATE TABLE IF NOT EXISTS invoice_lines (
  id          TEXT          PRIMARY KEY,
  invoice_id  TEXT          NOT NULL REFERENCES invoices (id),
  line_no     INTEGER       NOT NULL CHECK (line_no > 0),
  description TEXT          NOT NULL,
  unit_price  NUMERIC(14,2) NOT NULL CHECK (unit_price > 0),
  quantity    INTEGER       NOT NULL CHECK (quantity > 0),
  UNIQUE (invoice_id, line_no)
);

CREATE TABLE IF NOT EXISTS invoice_payments (
  id          TEXT          PRIMARY KEY,
  invoice_id  TEXT          NOT NULL REFERENCES invoices (id),
  amount      NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  method      TEXT          NOT NULL,
  paid_on     DATE          NOT NULL,
  recorded_by TEXT          NOT NULL,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS invoice_payments_invoice_idx
  ON invoice_payments (invoice_id);

-- Logged void and payment reversal columns (S4); rows are never deleted.
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS voided_by TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS void_reason TEXT;

ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS reversed_by TEXT;
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ;
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS reversal_reason TEXT;

-- Auto-posted account link for recorded invoice payments (Q15, FN5).
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS account_id TEXT REFERENCES accounts (id);
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS transaction_id TEXT REFERENCES account_transactions (id);

-- Licence charges and 12-month instalment plans (S2; D1, D2, D4, D6).
CREATE TABLE IF NOT EXISTS license_charges (
  id             TEXT          PRIMARY KEY,
  license_id     INTEGER       NOT NULL REFERENCES licenses (id),
  charge_kind    TEXT          NOT NULL CHECK (charge_kind IN ('instalment', 'yearly_fee', 'one_time')),
  instalment_no  INTEGER       CHECK (instalment_no IS NULL OR instalment_no > 0),
  amount         NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  due_at         TIMESTAMPTZ   NOT NULL,
  paid_at        TIMESTAMPTZ,
  account_id     TEXT          REFERENCES accounts (id),
  transaction_id TEXT          REFERENCES account_transactions (id),
  recorded_by    TEXT          NOT NULL,
  created_at     TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS license_charges_license_idx
  ON license_charges (license_id, due_at);

-- Quotation workflow fields, discounts, tax rate, and contacts (QT3; D12, D13).
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'draft';
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS customer_phone TEXT;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS customer_email TEXT;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS valid_until DATE;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS discount_kind TEXT NOT NULL DEFAULT 'none';
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS discount_value TEXT;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS tax_rate TEXT NOT NULL DEFAULT '0';
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE quotation_lines ADD COLUMN IF NOT EXISTS discount_kind TEXT NOT NULL DEFAULT 'none';
ALTER TABLE quotation_lines ADD COLUMN IF NOT EXISTS discount_value TEXT;

DO $$ BEGIN IF EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema = current_schema() AND table_name = 'quotations' AND column_name = 'status'
) THEN
  UPDATE quotations SET status = 'issued' WHERE issued_at IS NOT NULL AND status = 'draft';
END IF; END $$;

-- Quotation send ledger per channel with retry count (QT5; D13).
CREATE TABLE IF NOT EXISTS quotation_sends (
  id            TEXT        PRIMARY KEY,
  quotation_id  TEXT        NOT NULL REFERENCES quotations (id),
  channel       TEXT        NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  status        TEXT        NOT NULL CHECK (status IN ('sent', 'failed')),
  attempt_count INTEGER     NOT NULL CHECK (attempt_count >= 1),
  provider      TEXT        NOT NULL,
  external_id   TEXT,
  error_reason  TEXT,
  sent_by       TEXT        NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS quotation_sends_quotation_idx
  ON quotation_sends (quotation_id, created_at);

-- Customer contact fields on licenses and deduplicated charge reminders (S3; D13).
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS customer_phone TEXT;
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS customer_email TEXT;

CREATE TABLE IF NOT EXISTS charge_reminders (
  id            TEXT        PRIMARY KEY,
  charge_id     TEXT        NOT NULL REFERENCES license_charges (id),
  stage         TEXT        NOT NULL CHECK (stage IN ('before_due', 'warning_week')),
  channel       TEXT        NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  status        TEXT        NOT NULL CHECK (status IN ('sent', 'failed')),
  attempt_count INTEGER     NOT NULL CHECK (attempt_count >= 1),
  provider      TEXT        NOT NULL,
  external_id   TEXT,
  error_reason  TEXT,
  sent_by       TEXT        NOT NULL,
  sent_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (charge_id, stage)
);

CREATE INDEX IF NOT EXISTS charge_reminders_sent_at_idx
  ON charge_reminders (sent_at);

-- Quotation document fields (QT6, QT7). quote_number is the printed number, less 100.
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS quote_number BIGSERIAL;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS business_type TEXT;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS delivery_charge NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS advance_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS google_doc_id TEXT;
ALTER TABLE quotation_lines ADD COLUMN IF NOT EXISTS item_kind TEXT;

-- Invoice document fields and the quotation an invoice came from (QT8, S5).
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS customer_phone TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS customer_email TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS business_type TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS quotation_id TEXT REFERENCES quotations (id);
CREATE INDEX IF NOT EXISTS invoices_quotation_idx ON invoices (quotation_id);
ALTER TABLE invoice_lines ADD COLUMN IF NOT EXISTS item_kind TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS google_doc_id TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS google_doc_hash TEXT;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS google_doc_hash TEXT;
