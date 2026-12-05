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

-- Purchase orders and FIFO goods receipt cost layers (HW2; D10).
CREATE TABLE IF NOT EXISTS purchase_orders (
  id          TEXT        PRIMARY KEY,
  supplier_id TEXT        NOT NULL REFERENCES suppliers (id),
  status      TEXT        NOT NULL CHECK (status IN ('open', 'partial', 'received', 'cancelled')),
  ordered_on  DATE        NOT NULL,
  notes       TEXT,
  created_by  TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS purchase_order_lines (
  id           TEXT          PRIMARY KEY,
  po_id        TEXT          NOT NULL REFERENCES purchase_orders (id),
  line_no      INTEGER       NOT NULL CHECK (line_no >= 1),
  item_id      TEXT          NOT NULL REFERENCES catalog_items (id),
  ordered_qty  INTEGER       NOT NULL CHECK (ordered_qty >= 1),
  received_qty INTEGER       NOT NULL DEFAULT 0 CHECK (received_qty >= 0 AND received_qty <= ordered_qty),
  unit_cost    NUMERIC(14,2) NOT NULL CHECK (unit_cost > 0),
  UNIQUE (po_id, line_no)
);

CREATE TABLE IF NOT EXISTS goods_receipts (
  id          TEXT        PRIMARY KEY,
  po_id       TEXT        NOT NULL REFERENCES purchase_orders (id),
  received_on DATE        NOT NULL,
  reference   TEXT,
  received_by TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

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
);

CREATE INDEX IF NOT EXISTS purchase_orders_supplier_idx
  ON purchase_orders (supplier_id, ordered_on);

CREATE INDEX IF NOT EXISTS goods_receipts_po_idx
  ON goods_receipts (po_id, received_on);

CREATE INDEX IF NOT EXISTS goods_receipt_items_fifo_idx
  ON goods_receipt_items (item_id, received_on, created_at);

-- Append-only hardware stock movement ledger with FIFO batch cost tracking (HW3; D10).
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
);

CREATE INDEX IF NOT EXISTS stock_movements_item_idx
  ON stock_movements (item_id, moved_on, created_at);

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
END IF; END $$;

ALTER TABLE goods_receipt_items ADD COLUMN IF NOT EXISTS seq BIGSERIAL;
