// Ordered schema migrations, one DDL statement each (AGENTS.md 5.2).
// The db/*.sql files are the readable copies, one per id prefix. A test fails if they differ.
// Never edit or reorder an entry that has been applied: add a new one at the end.

export type Migration = { id: string; sql: string };

export const MIGRATIONS: readonly Migration[] = [
  {
    id: "fleet-01-licenses",
    sql: `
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
)
`,
  },
  {
    id: "fleet-02-licenses-type",
    sql: `
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS type VARCHAR(20) NOT NULL DEFAULT 'lifetime'
`,
  },
  {
    id: "fleet-03-licenses-expires-at",
    sql: `
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ
`,
  },
  {
    id: "fleet-04-licenses-installments-paid",
    sql: `
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS installments_paid INT NOT NULL DEFAULT 0
`,
  },
  {
    id: "fleet-05-installations",
    sql: `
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
)
`,
  },
  {
    id: "fleet-06-installations-is-locked",
    sql: `
ALTER TABLE installations ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT FALSE
`,
  },
  {
    id: "fleet-07-installations-lock-reason",
    sql: `
ALTER TABLE installations ADD COLUMN IF NOT EXISTS lock_reason TEXT
`,
  },
  {
    id: "fleet-08-installations-nickname",
    sql: `
ALTER TABLE installations ADD COLUMN IF NOT EXISTS nickname VARCHAR(255)
`,
  },
  {
    id: "fleet-09-installations-last-heartbeat-at",
    sql: `
ALTER TABLE installations ADD COLUMN IF NOT EXISTS last_heartbeat_at TIMESTAMPTZ
`,
  },
  {
    id: "fleet-10-installation-stats",
    sql: `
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
)
`,
  },
  {
    id: "fleet-11-pos-users",
    sql: `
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
)
`,
  },
  {
    id: "fleet-12-pos-branches",
    sql: `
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
)
`,
  },
  {
    id: "fleet-13-pos-users-text-id",
    sql: `
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'pos_users'
               AND column_name = 'pos_user_id' AND data_type <> 'character varying') THEN
    ALTER TABLE pos_users ALTER COLUMN pos_user_id TYPE VARCHAR(64) USING pos_user_id::text;
  END IF;
END $$
`,
  },
  {
    id: "fleet-14-pos-branches-text-id",
    sql: `
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'pos_branches'
               AND column_name = 'pos_branch_id' AND data_type <> 'character varying') THEN
    ALTER TABLE pos_branches ALTER COLUMN pos_branch_id TYPE VARCHAR(64) USING pos_branch_id::text;
  END IF;
END $$
`,
  },
  {
    id: "fleet-15-daily-stats",
    sql: `
CREATE TABLE IF NOT EXISTS daily_stats (
  machine_id   VARCHAR(255) NOT NULL,
  date         DATE NOT NULL,
  sales_count  INT DEFAULT 0,
  revenue      NUMERIC(14,2) DEFAULT 0,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (machine_id, date)
)
`,
  },
  {
    id: "fleet-16-remote-logs",
    sql: `
CREATE TABLE IF NOT EXISTS remote_logs (
  id             BIGSERIAL PRIMARY KEY,
  machine_id     VARCHAR(255) NOT NULL,
  level          VARCHAR(20)  NOT NULL DEFAULT 'info',
  category       VARCHAR(50),
  message        TEXT         NOT NULL,
  meta           JSONB,
  pos_created_at TIMESTAMPTZ,
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
)
`,
  },
  {
    id: "fleet-17-remote-logs-machine-index",
    sql: `
CREATE INDEX IF NOT EXISTS idx_remote_logs_machine ON remote_logs (machine_id, created_at DESC)
`,
  },
  {
    id: "fleet-18-remote-logs-level-index",
    sql: `
CREATE INDEX IF NOT EXISTS idx_remote_logs_level ON remote_logs (level, created_at DESC)
`,
  },
  {
    id: "fleet-19-commands",
    sql: `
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
)
`,
  },
  {
    id: "fleet-20-commands-pending-index",
    sql: `
CREATE INDEX IF NOT EXISTS idx_commands_pending ON commands (machine_id, status)
`,
  },
  {
    id: "fleet-21-admin-audit",
    sql: `
CREATE TABLE IF NOT EXISTS admin_audit (
  id         BIGSERIAL PRIMARY KEY,
  action     VARCHAR(100) NOT NULL,
  target     VARCHAR(255),
  detail     JSONB,
  ip_address VARCHAR(50),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)
`,
  },
  {
    id: "fleet-22-admin-audit-created-index",
    sql: `
CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit (created_at DESC)
`,
  },
  {
    id: "catalog-01-items",
    sql: `
CREATE TABLE IF NOT EXISTS catalog_items (
  id             TEXT          PRIMARY KEY,
  code           TEXT          NOT NULL UNIQUE,
  kind           TEXT          NOT NULL CHECK (kind IN ('software', 'hardware')),
  name           TEXT          NOT NULL,
  item_condition TEXT          CHECK (item_condition IN ('new', 'used')),
  description    TEXT          NOT NULL DEFAULT '',
  price          NUMERIC(14,2) NOT NULL CHECK (price > 0),
  created_at     TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CHECK ((kind = 'hardware') = (item_condition IS NOT NULL))
)
`,
  },
  {
    id: "catalog-02-import-runs",
    sql: `
CREATE TABLE IF NOT EXISTS catalog_import_runs (
  id             TEXT        PRIMARY KEY,
  items_seen     INTEGER     NOT NULL,
  items_added    INTEGER     NOT NULL,
  prices_changed INTEGER     NOT NULL,
  issues         JSONB       NOT NULL DEFAULT '[]'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
)
`,
  },
  {
    id: "catalog-03-price-history",
    sql: `
CREATE TABLE IF NOT EXISTS catalog_price_history (
  id            TEXT          PRIMARY KEY,
  item_id       TEXT          NOT NULL REFERENCES catalog_items (id),
  import_run_id TEXT          NOT NULL REFERENCES catalog_import_runs (id),
  old_price     NUMERIC(14,2),
  new_price     NUMERIC(14,2) NOT NULL CHECK (new_price > 0),
  changed_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
)
`,
  },
  {
    id: "catalog-04-price-history-item-index",
    sql: `
CREATE INDEX IF NOT EXISTS catalog_price_history_item_idx
  ON catalog_price_history (item_id, changed_at)
`,
  },
  {
    id: "catalog-05-packages",
    sql: `
CREATE TABLE IF NOT EXISTS catalog_packages (
  id          TEXT          PRIMARY KEY,
  code        TEXT          NOT NULL UNIQUE,
  name        TEXT          NOT NULL,
  description TEXT          NOT NULL DEFAULT '',
  price       NUMERIC(14,2) NOT NULL CHECK (price > 0),
  created_by  TEXT          NOT NULL,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
)
`,
  },
  {
    id: "catalog-06-package-items",
    sql: `
CREATE TABLE IF NOT EXISTS catalog_package_items (
  id         TEXT    PRIMARY KEY,
  package_id TEXT    NOT NULL REFERENCES catalog_packages (id),
  item_id    TEXT    NOT NULL REFERENCES catalog_items (id),
  quantity   INTEGER NOT NULL CHECK (quantity > 0),
  UNIQUE (package_id, item_id)
)
`,
  },
  {
    id: "catalog-07-package-items-idx",
    sql: `
CREATE INDEX IF NOT EXISTS catalog_package_items_pkg_idx
  ON catalog_package_items (package_id)
`,
  },
  {
    id: "staff-01-users",
    sql: `
CREATE TABLE IF NOT EXISTS staff_users (
  id            TEXT        PRIMARY KEY,
  username      TEXT        NOT NULL UNIQUE,
  name          TEXT        NOT NULL,
  role          TEXT        NOT NULL CHECK (role IN ('owner', 'admin', 'staff')),
  password_hash TEXT        NOT NULL,
  disabled_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
)
`,
  },
  {
    id: "staff-02-users-totp-secret",
    sql: `
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS totp_secret TEXT
`,
  },
  {
    id: "staff-03-users-totp-last-step",
    sql: `
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS totp_last_step BIGINT
`,
  },
  {
    id: "staff-04-users-failed-logins",
    sql: `
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS failed_logins INTEGER NOT NULL DEFAULT 0
`,
  },
  {
    id: "staff-05-users-locked-until",
    sql: `
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ
`,
  },
  {
    id: "staff-06-users-sessions-valid-after",
    sql: `
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS sessions_valid_after TIMESTAMPTZ
`,
  },
  {
    id: "fleet-23-admin-audit-actor-id",
    sql: `
ALTER TABLE admin_audit ADD COLUMN IF NOT EXISTS actor_id TEXT
`,
  },
  {
    id: "hardware-01-suppliers",
    sql: `
CREATE TABLE IF NOT EXISTS suppliers (
  id         TEXT        PRIMARY KEY,
  name       TEXT        NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)
`,
  },
  {
    id: "hardware-02-supplier-prices",
    sql: `
CREATE TABLE IF NOT EXISTS supplier_prices (
  id          TEXT          PRIMARY KEY,
  supplier_id TEXT          NOT NULL REFERENCES suppliers (id),
  item_id     TEXT          NOT NULL REFERENCES catalog_items (id),
  price       NUMERIC(14,2) NOT NULL CHECK (price > 0),
  priced_on   DATE          NOT NULL,
  recorded_by TEXT          NOT NULL,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
)
`,
  },
  {
    id: "hardware-03-supplier-prices-item-index",
    sql: `
CREATE INDEX IF NOT EXISTS supplier_prices_item_idx
  ON supplier_prices (item_id, supplier_id, priced_on)
`,
  },
  {
    id: "sales-01-quotations",
    sql: `
CREATE TABLE IF NOT EXISTS quotations (
  id            TEXT        PRIMARY KEY,
  customer_name TEXT        NOT NULL,
  created_by    TEXT        NOT NULL,
  issued_at     TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
)
`,
  },
  {
    id: "sales-02-quotation-lines",
    sql: `
CREATE TABLE IF NOT EXISTS quotation_lines (
  id           TEXT          PRIMARY KEY,
  quotation_id TEXT          NOT NULL REFERENCES quotations (id),
  line_no      INTEGER       NOT NULL CHECK (line_no > 0),
  item_id      TEXT          NOT NULL REFERENCES catalog_items (id),
  item_name    TEXT          NOT NULL,
  unit_price   NUMERIC(14,2) NOT NULL CHECK (unit_price > 0),
  quantity     INTEGER       NOT NULL CHECK (quantity > 0),
  UNIQUE (quotation_id, line_no)
)
`,
  },
  {
    id: "sales-03-invoice-sequences",
    sql: `
CREATE TABLE IF NOT EXISTS invoice_sequences (
  id          TEXT    PRIMARY KEY,
  year        INTEGER NOT NULL UNIQUE,
  last_number INTEGER NOT NULL CHECK (last_number > 0)
)
`,
  },
  {
    id: "sales-04-invoices",
    sql: `
CREATE TABLE IF NOT EXISTS invoices (
  id            TEXT        PRIMARY KEY,
  number        TEXT        NOT NULL UNIQUE,
  year          INTEGER     NOT NULL,
  seq           INTEGER     NOT NULL CHECK (seq > 0),
  customer_name TEXT        NOT NULL,
  created_by    TEXT        NOT NULL,
  issued_at     TIMESTAMPTZ NOT NULL,
  UNIQUE (year, seq)
)
`,
  },
  {
    id: "sales-05-invoice-lines",
    sql: `
CREATE TABLE IF NOT EXISTS invoice_lines (
  id          TEXT          PRIMARY KEY,
  invoice_id  TEXT          NOT NULL REFERENCES invoices (id),
  line_no     INTEGER       NOT NULL CHECK (line_no > 0),
  description TEXT          NOT NULL,
  unit_price  NUMERIC(14,2) NOT NULL CHECK (unit_price > 0),
  quantity    INTEGER       NOT NULL CHECK (quantity > 0),
  UNIQUE (invoice_id, line_no)
)
`,
  },
  {
    id: "sales-06-invoice-payments",
    sql: `
CREATE TABLE IF NOT EXISTS invoice_payments (
  id          TEXT          PRIMARY KEY,
  invoice_id  TEXT          NOT NULL REFERENCES invoices (id),
  amount      NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  method      TEXT          NOT NULL,
  paid_on     DATE          NOT NULL,
  recorded_by TEXT          NOT NULL,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
)
`,
  },
  {
    id: "sales-07-invoice-payments-index",
    sql: `
CREATE INDEX IF NOT EXISTS invoice_payments_invoice_idx
  ON invoice_payments (invoice_id)
`,
  },
  {
    id: "sales-08-invoices-voided-by",
    sql: `
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS voided_by TEXT
`,
  },
  {
    id: "sales-09-invoices-voided-at",
    sql: `
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ
`,
  },
  {
    id: "sales-10-invoices-void-reason",
    sql: `
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS void_reason TEXT
`,
  },
  {
    id: "sales-11-invoice-payments-reversed-by",
    sql: `
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS reversed_by TEXT
`,
  },
  {
    id: "sales-12-invoice-payments-reversed-at",
    sql: `
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ
`,
  },
  {
    id: "sales-13-invoice-payments-reversal-reason",
    sql: `
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS reversal_reason TEXT
`,
  },
  {
    id: "finance-01-expense-categories",
    sql: `
CREATE TABLE IF NOT EXISTS expense_categories (
  id         TEXT        PRIMARY KEY,
  name       TEXT        NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)
`,
  },
  {
    id: "finance-02-expenses",
    sql: `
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
)
`,
  },
  {
    id: "finance-03-expenses-date-index",
    sql: `
CREATE INDEX IF NOT EXISTS expenses_spent_on_idx
  ON expenses (spent_on)
`,
  },
  {
    id: "finance-04-accounts",
    sql: `
CREATE TABLE IF NOT EXISTS accounts (
  id         TEXT        PRIMARY KEY,
  name       TEXT        NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
)
`,
  },
  {
    id: "finance-05-account-transactions",
    sql: `
CREATE TABLE IF NOT EXISTS account_transactions (
  id          TEXT          PRIMARY KEY,
  account_id  TEXT          NOT NULL REFERENCES accounts (id),
  amount      NUMERIC(14,2) NOT NULL CHECK (amount <> 0),
  description TEXT          NOT NULL,
  occurred_on DATE          NOT NULL,
  recorded_by TEXT          NOT NULL,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
)
`,
  },
  {
    id: "finance-06-account-transactions-index",
    sql: `
CREATE INDEX IF NOT EXISTS account_transactions_account_idx
  ON account_transactions (account_id, occurred_on)
`,
  },
  {
    id: "finance-07-expenses-account-id",
    sql: `
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS account_id TEXT REFERENCES accounts (id)
`,
  },
  {
    id: "finance-08-expenses-transaction-id",
    sql: `
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS transaction_id TEXT REFERENCES account_transactions (id)
`,
  },
  {
    id: "sales-14-invoice-payments-account-id",
    sql: `
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS account_id TEXT REFERENCES accounts (id)
`,
  },
  {
    id: "sales-15-invoice-payments-transaction-id",
    sql: `
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS transaction_id TEXT REFERENCES account_transactions (id)
`,
  },
  {
    id: "sales-16-license-charges",
    sql: `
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
)
`,
  },
  {
    id: "sales-17-license-charges-index",
    sql: `
CREATE INDEX IF NOT EXISTS license_charges_license_idx
  ON license_charges (license_id, due_at)
`,
  },
  {
    id: "sales-18-quotations-status",
    sql: `
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'draft'
`,
  },
  {
    id: "sales-19-quotations-customer-phone",
    sql: `
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS customer_phone TEXT
`,
  },
  {
    id: "sales-20-quotations-customer-email",
    sql: `
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS customer_email TEXT
`,
  },
  {
    id: "sales-21-quotations-valid-until",
    sql: `
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS valid_until DATE
`,
  },
  {
    id: "sales-22-quotations-discount-kind",
    sql: `
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS discount_kind TEXT NOT NULL DEFAULT 'none'
`,
  },
  {
    id: "sales-23-quotations-discount-value",
    sql: `
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS discount_value TEXT
`,
  },
  {
    id: "sales-24-quotations-tax-rate",
    sql: `
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS tax_rate TEXT NOT NULL DEFAULT '0'
`,
  },
  {
    id: "sales-25-quotations-notes",
    sql: `
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS notes TEXT
`,
  },
  {
    id: "sales-26-quotations-updated-at",
    sql: `
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
`,
  },
  {
    id: "sales-27-quotation-lines-discount-kind",
    sql: `
ALTER TABLE quotation_lines ADD COLUMN IF NOT EXISTS discount_kind TEXT NOT NULL DEFAULT 'none'
`,
  },
  {
    id: "sales-28-quotation-lines-discount-value",
    sql: `
ALTER TABLE quotation_lines ADD COLUMN IF NOT EXISTS discount_value TEXT
`,
  },
  {
    id: "sales-29-quotations-issue-status-backfill",
    sql: `
DO $$ BEGIN IF EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema = current_schema() AND table_name = 'quotations' AND column_name = 'status'
) THEN
  UPDATE quotations SET status = 'issued' WHERE issued_at IS NOT NULL AND status = 'draft';
END IF; END $$
`,
  },
  {
    id: "fleet-24-licenses-key-hash",
    sql: `
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS key_hash TEXT
`,
  },
  {
    id: "fleet-25-licenses-key-hash-idx",
    sql: `
DO $$ BEGIN IF EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema = current_schema() AND table_name = 'licenses' AND column_name = 'key_hash'
) THEN
  CREATE UNIQUE INDEX IF NOT EXISTS licenses_key_hash_idx ON licenses (key_hash);
END IF; END $$
`,
  },
  {
    id: "fleet-26-licenses-key-preview",
    sql: `
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS key_preview VARCHAR(50)
`,
  },
  {
    id: "fleet-27-licenses-edition",
    sql: `
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS edition VARCHAR(20) NOT NULL DEFAULT 'pro_offline'
`,
  },
  {
    id: "fleet-28-installations-license-key-hash",
    sql: `
ALTER TABLE installations ADD COLUMN IF NOT EXISTS license_key_hash TEXT
`,
  },
  {
    id: "fleet-29-backfill-license-hashes",
    sql: `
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
END IF; END $$
`,
  },
  {
    id: "sales-30-quotation-sends",
    sql: `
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
)
`,
  },
  {
    id: "sales-31-quotation-sends-index",
    sql: `
CREATE INDEX IF NOT EXISTS quotation_sends_quotation_idx
  ON quotation_sends (quotation_id, created_at)
`,
  },
  {
    id: "hardware-04-purchase-orders",
    sql: `
CREATE TABLE IF NOT EXISTS purchase_orders (
  id          TEXT        PRIMARY KEY,
  supplier_id TEXT        NOT NULL REFERENCES suppliers (id),
  status      TEXT        NOT NULL CHECK (status IN ('open', 'partial', 'received', 'cancelled')),
  ordered_on  DATE        NOT NULL,
  notes       TEXT,
  created_by  TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
)
`,
  },
  {
    id: "hardware-05-purchase-order-lines",
    sql: `
CREATE TABLE IF NOT EXISTS purchase_order_lines (
  id           TEXT          PRIMARY KEY,
  po_id        TEXT          NOT NULL REFERENCES purchase_orders (id),
  line_no      INTEGER       NOT NULL CHECK (line_no >= 1),
  item_id      TEXT          NOT NULL REFERENCES catalog_items (id),
  ordered_qty  INTEGER       NOT NULL CHECK (ordered_qty >= 1),
  received_qty INTEGER       NOT NULL DEFAULT 0 CHECK (received_qty >= 0 AND received_qty <= ordered_qty),
  unit_cost    NUMERIC(14,2) NOT NULL CHECK (unit_cost > 0),
  UNIQUE (po_id, line_no)
)
`,
  },
  {
    id: "hardware-06-goods-receipts",
    sql: `
CREATE TABLE IF NOT EXISTS goods_receipts (
  id          TEXT        PRIMARY KEY,
  po_id       TEXT        NOT NULL REFERENCES purchase_orders (id),
  received_on DATE        NOT NULL,
  reference   TEXT,
  received_by TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
)
`,
  },
  {
    id: "hardware-07-goods-receipt-items",
    sql: `
CREATE TABLE IF NOT EXISTS goods_receipt_items (
  id            TEXT          PRIMARY KEY,
  receipt_id    TEXT          NOT NULL REFERENCES goods_receipts (id),
  po_line_id    TEXT          NOT NULL REFERENCES purchase_order_lines (id),
  item_id       TEXT          NOT NULL REFERENCES catalog_items (id),
  qty           INTEGER       NOT NULL CHECK (qty >= 1),
  remaining_qty INTEGER       NOT NULL CHECK (remaining_qty >= 0 AND remaining_qty <= qty),
  unit_cost     NUMERIC(14,2) NOT NULL CHECK (unit_cost > 0),
  received_on   DATE          NOT NULL,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
)
`,
  },
  {
    id: "hardware-08-purchase-orders-supplier-idx",
    sql: `
CREATE INDEX IF NOT EXISTS purchase_orders_supplier_idx
  ON purchase_orders (supplier_id, ordered_on)
`,
  },
  {
    id: "hardware-09-goods-receipts-po-idx",
    sql: `
CREATE INDEX IF NOT EXISTS goods_receipts_po_idx
  ON goods_receipts (po_id, received_on)
`,
  },
  {
    id: "hardware-10-goods-receipt-items-fifo-idx",
    sql: `
CREATE INDEX IF NOT EXISTS goods_receipt_items_fifo_idx
  ON goods_receipt_items (item_id, received_on, created_at)
`,
  },
  {
    id: "hardware-11-stock-movements",
    sql: `
CREATE TABLE IF NOT EXISTS stock_movements (
  id             TEXT          PRIMARY KEY,
  item_id        TEXT          NOT NULL REFERENCES catalog_items (id),
  kind           TEXT          NOT NULL CHECK (kind IN ('receipt', 'sale', 'adjustment_out')),
  qty_delta      INTEGER       NOT NULL CHECK (qty_delta <> 0),
  unit_cost      NUMERIC(14,2) NOT NULL CHECK (unit_cost > 0),
  total_cost     NUMERIC(14,2) NOT NULL CHECK (total_cost > 0),
  batch_item_id  TEXT          REFERENCES goods_receipt_items (id),
  reference_type TEXT          NOT NULL,
  reference_id   TEXT,
  notes          TEXT,
  moved_on       DATE          NOT NULL,
  created_by     TEXT          NOT NULL,
  created_at     TIMESTAMPTZ   NOT NULL DEFAULT now()
)
`,
  },
  {
    id: "hardware-12-stock-movements-item-idx",
    sql: `
CREATE INDEX IF NOT EXISTS stock_movements_item_idx
  ON stock_movements (item_id, moved_on, created_at)
`,
  },
  {
    id: "hardware-13-stock-movements-receipt-backfill",
    sql: `
DO $$ BEGIN IF EXISTS (
  SELECT 1 FROM information_schema.tables
  WHERE table_schema = current_schema() AND table_name = 'stock_movements'
) THEN
  INSERT INTO stock_movements (id, item_id, kind, qty_delta, unit_cost, total_cost, batch_item_id, reference_type, reference_id, moved_on, created_by, created_at)
  SELECT gri.id, gri.item_id, 'receipt', gri.qty, gri.unit_cost, (gri.unit_cost * gri.qty)::numeric(14,2), gri.id, 'goods_receipt', gri.receipt_id, gri.received_on, 'migration', gri.created_at
  FROM goods_receipt_items gri
  WHERE NOT EXISTS (
    SELECT 1 FROM stock_movements sm WHERE sm.batch_item_id = gri.id AND sm.kind = 'receipt'
  );
END IF; END $$
`,
  },
  {
    id: "hardware-14-goods-receipt-items-seq",
    sql: `
ALTER TABLE goods_receipt_items ADD COLUMN IF NOT EXISTS seq BIGSERIAL
`,
  },
  {
    id: "sales-32-licenses-customer-phone",
    sql: `
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS customer_phone TEXT
`,
  },
  {
    id: "sales-33-licenses-customer-email",
    sql: `
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS customer_email TEXT
`,
  },
  {
    id: "sales-34-charge-reminders",
    sql: `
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
)
`,
  },
  {
    id: "sales-35-charge-reminders-idx",
    sql: `
CREATE INDEX IF NOT EXISTS charge_reminders_sent_at_idx
  ON charge_reminders (sent_at)
`,
  },
  {
    id: "sales-36-quotations-quote-number",
    sql: `
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS quote_number BIGSERIAL
`,
  },
  {
    id: "sales-37-quotations-business-type",
    sql: `
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS business_type TEXT
`,
  },
  {
    id: "sales-38-quotations-delivery-charge",
    sql: `
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS delivery_charge NUMERIC(14,2) NOT NULL DEFAULT 0
`,
  },
  {
    id: "sales-39-quotations-advance-amount",
    sql: `
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS advance_amount NUMERIC(14,2) NOT NULL DEFAULT 0
`,
  },
  {
    id: "sales-40-quotations-google-doc-id",
    sql: `
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS google_doc_id TEXT
`,
  },
  {
    id: "sales-41-quotation-lines-item-kind",
    sql: `
ALTER TABLE quotation_lines ADD COLUMN IF NOT EXISTS item_kind TEXT
`,
  },
  {
    id: "sales-42-invoices-customer-phone",
    sql: `
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS customer_phone TEXT
`,
  },
  {
    id: "sales-43-invoices-customer-email",
    sql: `
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS customer_email TEXT
`,
  },
  {
    id: "sales-44-invoices-business-type",
    sql: `
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS business_type TEXT
`,
  },
  {
    id: "sales-45-invoices-notes",
    sql: `
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS notes TEXT
`,
  },
  {
    id: "sales-46-invoices-discount-amount",
    sql: `
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0
`,
  },
  {
    id: "sales-47-invoices-quotation-id",
    sql: `
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS quotation_id TEXT REFERENCES quotations (id)
`,
  },
  {
    id: "sales-48-invoices-quotation-index",
    sql: `
CREATE INDEX IF NOT EXISTS invoices_quotation_idx ON invoices (quotation_id)
`,
  },
  {
    id: "sales-49-invoice-lines-item-kind",
    sql: `
ALTER TABLE invoice_lines ADD COLUMN IF NOT EXISTS item_kind TEXT
`,
  },
  {
    id: "sales-50-invoices-google-doc-id",
    sql: `
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS google_doc_id TEXT
`,
  },
  {
    id: "sales-51-invoices-google-doc-hash",
    sql: `
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS google_doc_hash TEXT
`,
  },
  {
    id: "sales-52-quotations-google-doc-hash",
    sql: `
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS google_doc_hash TEXT
`,
  },
  {
    id: "fleet-40-mobile-devices",
    sql: `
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
)
`,
  },
  {
    id: "fleet-41-mobile-daily-stats",
    sql: `
CREATE TABLE IF NOT EXISTS mobile_daily_stats (
  device_id   TEXT          NOT NULL,
  date        DATE          NOT NULL,
  sales_count INT           NOT NULL DEFAULT 0,
  revenue     NUMERIC(14,2) NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  PRIMARY KEY (device_id, date)
)
`,
  },
  {
    id: "catalog-08-item-features",
    sql: `
ALTER TABLE catalog_items ADD COLUMN IF NOT EXISTS features JSONB NOT NULL DEFAULT '[]'::jsonb
`,
  },
  {
    id: "fleet-30-licenses-key-plain",
    sql: `
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS key_plain TEXT
`,
  },
  {
    id: "fleet-42-installations-contact-number",
    sql: `
ALTER TABLE installations ADD COLUMN IF NOT EXISTS contact_number VARCHAR(30)
`,
  },
  {
    id: "fleet-43-installations-anydesk-id",
    sql: `
ALTER TABLE installations ADD COLUMN IF NOT EXISTS anydesk_id VARCHAR(50)
`,
  },
  {
    id: "whatsapp-01-schema",
    sql: `
CREATE SCHEMA IF NOT EXISTS whatsapp_agent
`,
  },
  {
    id: "whatsapp-02-settings",
    sql: `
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
)
`,
  },
  {
    id: "whatsapp-03-contacts",
    sql: `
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
)
`,
  },
  {
    id: "whatsapp-04-messages",
    sql: `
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
)
`,
  },
  {
    id: "whatsapp-05-jobs",
    sql: `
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
)
`,
  },
  {
    id: "whatsapp-06-alerts",
    sql: `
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
)
`,
  },
  {
    id: "whatsapp-07-outbox",
    sql: `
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
)
`,
  },
  {
    id: "whatsapp-08-ai-providers",
    sql: `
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
)
`,
  },
  {
    id: "whatsapp-09-ai-usage",
    sql: `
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
)
`,
  },
  {
    id: "whatsapp-10-worker-state",
    sql: `
CREATE TABLE IF NOT EXISTS whatsapp_agent.worker_state (
  id                   TEXT        PRIMARY KEY,
  instance_name        TEXT        NOT NULL DEFAULT '',
  version              TEXT        NOT NULL DEFAULT '',
  heartbeat_at               TIMESTAMPTZ,
  started_at                 TIMESTAMPTZ,
  evolution_connected        BOOLEAN,
  evolution_checked_at       TIMESTAMPTZ,
  last_inbound_at            TIMESTAMPTZ,
  last_reply_at              TIMESTAMPTZ,
  last_alert_at              TIMESTAMPTZ,
  consecutive_failures       INTEGER     NOT NULL DEFAULT 0,
  consecutive_send_failures  INTEGER     NOT NULL DEFAULT 0,
  last_error                 TEXT,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
)
`,
  },
  {
    id: "whatsapp-11-faq-entries",
    sql: `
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
)
`,
  },
  {
    id: "whatsapp-12-messages-contact-idx",
    sql: `
CREATE INDEX IF NOT EXISTS messages_contact_created_idx ON whatsapp_agent.messages (contact_id, created_at)
`,
  },
  {
    id: "whatsapp-13-jobs-pending-idx",
    sql: `
CREATE UNIQUE INDEX IF NOT EXISTS jobs_pending_ai_idx ON whatsapp_agent.jobs (contact_id) WHERE kind = 'ai_reply' AND status = 'pending'
`,
  },
  {
    id: "whatsapp-14-jobs-due-idx",
    sql: `
CREATE INDEX IF NOT EXISTS jobs_due_idx ON whatsapp_agent.jobs (status, run_after)
`,
  },
  {
    id: "whatsapp-15-outbox-due-idx",
    sql: `
CREATE INDEX IF NOT EXISTS outbox_due_idx ON whatsapp_agent.outbox (status, next_attempt_at)
`,
  },
  {
    id: "whatsapp-16-alerts-created-idx",
    sql: `
CREATE INDEX IF NOT EXISTS alerts_created_idx ON whatsapp_agent.alerts (created_at DESC)
`,
  },
  {
    id: "whatsapp-17-providers-order-idx",
    sql: `
CREATE INDEX IF NOT EXISTS providers_order_idx ON whatsapp_agent.ai_providers (enabled, position)
`,
  },
  {
    id: "whatsapp-18-usage-provider-idx",
    sql: `
CREATE INDEX IF NOT EXISTS usage_provider_created_idx ON whatsapp_agent.ai_usage (provider_id, created_at)
`,
  },
  {
    id: "whatsapp-19-contacts-last-message-idx",
    sql: `
CREATE INDEX IF NOT EXISTS contacts_last_message_idx ON whatsapp_agent.contacts (last_message_at DESC)
`,
  },
  {
    id: "whatsapp-20-contacts-phone-idx",
    sql: `
CREATE INDEX IF NOT EXISTS contacts_phone_idx ON whatsapp_agent.contacts (phone) WHERE phone IS NOT NULL
`,
  },
];
