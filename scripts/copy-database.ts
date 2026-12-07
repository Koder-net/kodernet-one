// Copies SOURCE_DATABASE_URL into DATABASE_URL (F30).
//
//   node --env-file=.env.local scripts/copy-database.ts                      count rows, write nothing
//   node --env-file=.env.local scripts/copy-database.ts --commit             copy into an empty database
//   node --env-file=.env.local scripts/copy-database.ts --commit --replace   copy again, overwriting
//
// --replace refuses when the target was changed after the last copy, such as by
// an app already running on it. --force overrides that and loses those changes.
import { Client } from "pg";

import { sslFor } from "../lib/db.ts";
import { copyDatabase } from "../lib/db/copy.ts";
import { runMigrations } from "../lib/db/migrate.ts";
import { MIGRATIONS } from "../lib/db/migrations.ts";

function connectionTo(url: string, ca: string | undefined): Client {
  return new Client({
    connectionString: url,
    ssl: sslFor(ca),
    connectionTimeoutMillis: 15_000,
    statement_timeout: 120_000,
    // Every value stays the text PostgreSQL sent.
    types: { getTypeParser: () => (value: string) => value },
  });
}

function place(url: string): string {
  const parsed = new URL(url);
  return `${parsed.hostname}:${parsed.port || "5432"}${parsed.pathname}`;
}

async function main(): Promise<number> {
  const { SOURCE_DATABASE_URL, SOURCE_DATABASE_CA_CERT, DATABASE_URL, DATABASE_CA_CERT } = process.env;
  if (!SOURCE_DATABASE_URL || !DATABASE_URL) {
    console.error("Set SOURCE_DATABASE_URL and DATABASE_URL.");
    return 1;
  }
  if (place(SOURCE_DATABASE_URL) === place(DATABASE_URL)) {
    console.error("SOURCE_DATABASE_URL and DATABASE_URL point at the same database.");
    return 1;
  }
  const options = {
    commit: process.argv.includes("--commit"),
    replace: process.argv.includes("--replace"),
    force: process.argv.includes("--force"),
  };

  const source = connectionTo(SOURCE_DATABASE_URL, SOURCE_DATABASE_CA_CERT);
  const target = connectionTo(DATABASE_URL, DATABASE_CA_CERT);
  try {
    await source.connect();
    await target.connect();
    if (options.commit) {
      const applied = await runMigrations(target, MIGRATIONS);
      console.log(`Schema: ${applied.length} migration(s) applied to the target.`);
    }
    const result = await copyDatabase(source, target, options);
    if (!result.ok) {
      console.error(`Nothing was copied. ${result.reason}.`);
      for (const line of result.details) console.error(`  ${line}`);
      return 1;
    }
    console.table(result.tables);
    const total = result.tables.reduce((sum, table) => sum + table.source, 0);
    console.log(
      result.committed
        ? `Copied and verified ${total} rows in ${result.tables.length} tables, and set ${result.sequences} sequences.`
        : `Dry run: ${total} rows in ${result.tables.length} tables. Nothing was written.`,
    );
    return 0;
  } finally {
    await source.end().catch(() => undefined);
    await target.end().catch(() => undefined);
  }
}

main().then(
  (code) => process.exit(code),
  (error: { code?: string; table?: string; constraint?: string }) => {
    // The message is left out: it can name a host or quote a row.
    console.error("Copy failed:", error.code ?? "unknown error", error.table ?? "", error.constraint ?? "");
    process.exit(1);
  },
);
