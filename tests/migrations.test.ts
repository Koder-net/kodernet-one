import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { MIGRATIONS } from "../lib/db/migrations.ts";

/** Statements without comments, with runs of white space made into one space. */
function statements(text: string): string[] {
  const found = [""];
  let inDollarBlock = false;
  for (const part of text.replace(/--.*$/gm, "").split(/(\$\$|;)/)) {
    if (part === "$$") inDollarBlock = !inDollarBlock;
    // A semicolon inside $$ ... $$ does not end the statement.
    if (part === ";" && !inDollarBlock) found.push("");
    else found[found.length - 1] += part;
  }
  return found.map((statement) => statement.replace(/\s+/g, " ").trim()).filter((s) => s !== "");
}

function copyOf(prefix: string): string[] {
  return statements(readFileSync(new URL(`../db/${prefix}.sql`, import.meta.url), "utf8"));
}

for (const prefix of ["fleet", "catalog", "staff", "hardware", "sales", "finance", "whatsapp"]) {
  test(`the ${prefix} migrations match db/${prefix}.sql, statement for statement`, () => {
    const listed = MIGRATIONS.filter((m) => m.id.startsWith(`${prefix}-`)).flatMap((m) => statements(m.sql));

    assert.deepEqual(listed, copyOf(prefix));
  });
}

test("every db/*.sql file has migrations", () => {
  const files = readdirSync(new URL("../db/", import.meta.url)).filter((name) => name.endsWith(".sql"));

  assert.deepEqual(files.sort(), [
    "catalog.sql",
    "finance.sql",
    "fleet.sql",
    "hardware.sql",
    "sales.sql",
    "staff.sql",
    "whatsapp.sql",
  ]);
});

test("each migration has a unique id and exactly one statement", () => {
  assert.equal(new Set(MIGRATIONS.map((m) => m.id)).size, MIGRATIONS.length);
  for (const migration of MIGRATIONS) {
    assert.equal(statements(migration.sql).length, 1, migration.id);
  }
});

test("every migration is safe to run again and removes nothing", () => {
  for (const { id, sql } of MIGRATIONS) {
    const [statement] = statements(sql);
    assert.match(
      statement,
      /^(CREATE (SCHEMA|TABLE|INDEX|UNIQUE INDEX) IF NOT EXISTS |ALTER TABLE \w+ ADD COLUMN IF NOT EXISTS |DO \$\$ BEGIN IF EXISTS )/,
      id,
    );
    assert.doesNotMatch(statement, /\b(DROP|TRUNCATE|DELETE|RENAME)\b/i, id);
  }
});
