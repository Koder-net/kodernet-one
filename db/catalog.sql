-- Price catalog tables (PostgreSQL).
-- Readable copy of the catalog migrations in lib/db/migrations.ts (task F6).
-- One DDL statement per step, each safe to run again.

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
);

CREATE TABLE IF NOT EXISTS catalog_import_runs (
  id             TEXT        PRIMARY KEY,
  items_seen     INTEGER     NOT NULL,
  items_added    INTEGER     NOT NULL,
  prices_changed INTEGER     NOT NULL,
  issues         JSONB       NOT NULL DEFAULT '[]'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS catalog_price_history (
  id            TEXT          PRIMARY KEY,
  item_id       TEXT          NOT NULL REFERENCES catalog_items (id),
  import_run_id TEXT          NOT NULL REFERENCES catalog_import_runs (id),
  old_price     NUMERIC(14,2),
  new_price     NUMERIC(14,2) NOT NULL CHECK (new_price > 0),
  changed_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS catalog_price_history_item_idx
  ON catalog_price_history (item_id, changed_at);

-- Custom bundles built from catalog items, surfaced in catalog with kind = 'package' (F32).
CREATE TABLE IF NOT EXISTS catalog_packages (
  id          TEXT          PRIMARY KEY,
  code        TEXT          NOT NULL UNIQUE,
  name        TEXT          NOT NULL,
  description TEXT          NOT NULL DEFAULT '',
  price       NUMERIC(14,2) NOT NULL CHECK (price > 0),
  created_by  TEXT          NOT NULL,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS catalog_package_items (
  id         TEXT    PRIMARY KEY,
  package_id TEXT    NOT NULL REFERENCES catalog_packages (id),
  item_id    TEXT    NOT NULL REFERENCES catalog_items (id),
  quantity   INTEGER NOT NULL CHECK (quantity > 0),
  UNIQUE (package_id, item_id)
);

CREATE INDEX IF NOT EXISTS catalog_package_items_pkg_idx
  ON catalog_package_items (package_id);

-- Software package Feature / What it includes rows from the five feature tabs (F33).
ALTER TABLE catalog_items ADD COLUMN IF NOT EXISTS features JSONB NOT NULL DEFAULT '[]'::jsonb;
