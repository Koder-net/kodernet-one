import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pool } from "pg";
import { getPool, sql, sslFor } from "../lib/db.ts";

type Query = { text: string; values: unknown[] };

/** Stands in for the pool, so no database is needed. */
function fakePool(rows: unknown[]): Query[] {
  const queries: Query[] = [];
  globalThis.kodernetPool = {
    query: async (text: string, values: unknown[]) => {
      queries.push({ text, values });
      return { rows };
    },
  } as unknown as Pool;
  return queries;
}

test("sql sends every value as a numbered parameter, never inside the text", async () => {
  const queries = fakePool([{ id: "1" }]);
  const hostile = "'; DROP TABLE licenses; --";

  const rows = await sql`SELECT id FROM licenses WHERE key = ${hostile} AND id = ANY(${[1, 2]}::int[]) LIMIT ${5}`;

  assert.deepEqual(rows, [{ id: "1" }]);
  assert.deepEqual(queries, [
    {
      text: "SELECT id FROM licenses WHERE key = $1 AND id = ANY($2::int[]) LIMIT $3",
      values: [hostile, [1, 2], 5],
    },
  ]);
});

test("sql passes a statement without values through unchanged", async () => {
  const queries = fakePool([]);

  await sql`SELECT machine_id FROM installations`;

  assert.deepEqual(queries, [{ text: "SELECT machine_id FROM installations", values: [] }]);
});

test("getPool refuses to connect without a URL", () => {
  const saved = { url: process.env.DATABASE_URL, ca: process.env.DATABASE_CA_CERT };
  globalThis.kodernetPool = undefined;
  try {
    delete process.env.DATABASE_URL;
    delete process.env.DATABASE_CA_CERT;
    assert.throws(() => getPool(), /DATABASE_URL is not set/);
  } finally {
    if (saved.url === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved.url;
    if (saved.ca === undefined) delete process.env.DATABASE_CA_CERT;
    else process.env.DATABASE_CA_CERT = saved.ca;
  }
});

test("sslFor checks the certificate when a CA is set, and uses no TLS without one", () => {
  assert.equal(sslFor(undefined), false);
  assert.equal(sslFor(""), false);
  assert.deepEqual(sslFor("line one\\nline two"), { ca: "line one\nline two", rejectUnauthorized: true });
});
