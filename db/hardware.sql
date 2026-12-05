-- Supplier and supplier price tables (PostgreSQL).
-- Readable copy of the hardware migrations in lib/db/migrations.ts (task HW1).
-- One DDL statement per step, each safe to run again.

CREATE TABLE IF NOT EXISTS suppliers (
  id         TEXT        PRIMARY KEY,
  name       TEXT        NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- What a supplier charged from a given date. Rows are only ever added.
CREATE TABLE IF NOT EXISTS supplier_prices (
  id          TEXT          PRIMARY KEY,
  supplier_id TEXT          NOT NULL REFERENCES suppliers (id),
  item_id     TEXT          NOT NULL REFERENCES catalog_items (id),
  price       NUMERIC(14,2) NOT NULL CHECK (price > 0),
  priced_on   DATE          NOT NULL,
  recorded_by TEXT          NOT NULL,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS supplier_prices_item_idx
  ON supplier_prices (item_id, supplier_id, priced_on);
