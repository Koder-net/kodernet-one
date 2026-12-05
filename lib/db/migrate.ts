// Applies the migrations that the database has not recorded yet (AGENTS.md 5.2).
import type { Migration } from "./migrations.ts";

/** The part of a `pg` client that the runner needs. All calls must use one connection. */
export type MigrationClient = {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
};

export class MigrationError extends Error {
  /** The migration that was running, or null if the failure came before any of them. */
  readonly migrationId: string | null;
  /** The PostgreSQL or network error code. The original message is not kept. */
  readonly code: string | null;

  constructor(migrationId: string | null, code: string | null) {
    super("Migration failed");
    this.migrationId = migrationId;
    this.code = code;
  }
}

// Any fixed number: it stops two setup requests from migrating at the same time.
const LOCK_KEY = 730_001;

const CREATE_LOG = `CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`;

/** Runs in one transaction, so a failure leaves the database as it was. Returns the ids applied. */
export async function runMigrations(
  client: MigrationClient,
  migrations: readonly Migration[],
): Promise<string[]> {
  let current: string | null = null;
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [LOCK_KEY]);
    await client.query(CREATE_LOG);
    const { rows } = await client.query("SELECT id FROM schema_migrations");
    const done = new Set(rows.map((row) => (row as { id: string }).id));

    const applied: string[] = [];
    for (const migration of migrations) {
      if (done.has(migration.id)) continue;
      current = migration.id;
      await client.query(migration.sql);
      await client.query("INSERT INTO schema_migrations (id) VALUES ($1)", [migration.id]);
      applied.push(migration.id);
    }

    await client.query("COMMIT");
    return applied;
  } catch (error) {
    // A broken connection cannot roll back, and PostgreSQL then does it itself.
    await client.query("ROLLBACK").catch(() => undefined);
    const code = (error as { code?: unknown }).code;
    throw new MigrationError(current, typeof code === "string" ? code : null);
  }
}
