import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const sql = readFileSync(new URL("../db/catalog.sql", import.meta.url), "utf8");
const statements = sql
  .replace(/--.*$/gm, "")
  .split(";")
  .map((statement) => statement.trim())
  .filter((statement) => statement !== "");

test("every statement creates something only if it is missing", () => {
  assert.equal(statements.length, 8);
  for (const statement of statements) {
    assert.match(statement, /^(CREATE (TABLE|INDEX) IF NOT EXISTS |ALTER TABLE \w+ ADD COLUMN IF NOT EXISTS )/);
  }
});

test("the catalog tables are created, referenced tables first", () => {
  const tables = statements.flatMap((statement) => /^CREATE TABLE IF NOT EXISTS (\w+)/.exec(statement)?.[1] ?? []);

  assert.deepEqual(tables, [
    "catalog_items",
    "catalog_import_runs",
    "catalog_price_history",
    "catalog_packages",
    "catalog_package_items",
  ]);
});

test("money columns are NUMERIC(14,2) and times are TIMESTAMPTZ", () => {
  const prices = sql.match(/^\s*\w*price\s+.*$/gm) ?? [];

  assert.equal(prices.length, 4);
  for (const line of prices) assert.match(line, /NUMERIC\(14,2\)/);
  for (const line of sql.match(/^\s*\w+_at\s+.*$/gm) ?? []) assert.match(line, /TIMESTAMPTZ/);
  assert.doesNotMatch(sql, /\b(REAL|FLOAT|DOUBLE PRECISION|MONEY)\b/i);
});
