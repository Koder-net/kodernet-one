import assert from "node:assert/strict";
import { test } from "node:test";
import { MigrationError, runMigrations, type MigrationClient } from "../lib/db/migrate.ts";

const MIGRATIONS = [
  { id: "a", sql: "CREATE TABLE IF NOT EXISTS a (id TEXT)" },
  { id: "b", sql: "CREATE TABLE IF NOT EXISTS b (id TEXT)" },
];

/** Stands in for a database connection: remembers committed ids and every statement. */
function fakeDatabase(failOn?: string): { client: MigrationClient; committed: string[]; log: string[] } {
  const committed: string[] = [];
  const log: string[] = [];
  let pending: string[] = [];

  const client: MigrationClient = {
    query: async (text, values) => {
      log.push(text);
      if (text === failOn) throw Object.assign(new Error("boom"), { code: "42601" });
      if (text === "BEGIN" || text === "ROLLBACK") pending = [];
      if (text === "COMMIT") committed.push(...pending);
      if (text.startsWith("INSERT INTO schema_migrations")) pending.push(String(values?.[0]));
      if (text.startsWith("SELECT id FROM schema_migrations")) return { rows: committed.map((id) => ({ id })) };
      return { rows: [] };
    },
  };
  return { client, committed, log };
}

test("the first run applies every migration in order, and the second applies nothing", async () => {
  const { client, committed, log } = fakeDatabase();

  assert.deepEqual(await runMigrations(client, MIGRATIONS), ["a", "b"]);
  assert.deepEqual(committed, ["a", "b"]);
  assert.ok(log.indexOf(MIGRATIONS[0].sql) < log.indexOf(MIGRATIONS[1].sql));

  log.length = 0;
  assert.deepEqual(await runMigrations(client, MIGRATIONS), []);
  assert.ok(!log.includes(MIGRATIONS[0].sql));
});

test("it locks and creates schema_migrations inside a transaction", async () => {
  const { client, log } = fakeDatabase();

  await runMigrations(client, []);

  assert.equal(log[0], "BEGIN");
  assert.match(log[1], /pg_advisory_xact_lock/);
  assert.match(log[2], /^CREATE TABLE IF NOT EXISTS schema_migrations /);
  assert.equal(log.at(-1), "COMMIT");
});

test("a failing migration rolls everything back and names itself", async () => {
  const { client, committed, log } = fakeDatabase(MIGRATIONS[1].sql);

  await assert.rejects(runMigrations(client, MIGRATIONS), (error: unknown) => {
    assert.ok(error instanceof MigrationError);
    assert.equal(error.migrationId, "b");
    assert.equal(error.code, "42601");
    return true;
  });
  assert.deepEqual(committed, []);
  assert.equal(log.at(-1), "ROLLBACK");
});
