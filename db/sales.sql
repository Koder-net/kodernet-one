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
