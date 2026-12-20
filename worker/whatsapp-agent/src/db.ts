// PostgreSQL pool and transaction helpers for the standalone worker.
import { Pool, type PoolClient, type QueryResultRow } from "pg";
import type { DatabaseConfig } from "./config.ts";

export type DbQuery = (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }>;

/** With a CA certificate: verified TLS. Without one: the owner's choice for the self-hosted VPS. */
export function sslFor(ca: string | undefined): false | { ca: string; rejectUnauthorized: true } {
  return ca ? { ca: ca.replace(/\\n/g, "\n"), rejectUnauthorized: true } : false;
}

export function createPool(config: DatabaseConfig): Pool {
  const pool = new Pool({
    connectionString: config.databaseUrl,
    ssl: sslFor(config.databaseCaCert),
    max: 5,
    application_name: "kodernet-whatsapp-agent",
  });
  // A dropped idle connection must not stop the process. The error is not logged
  // because its message can name the database host.
  pool.on("error", () => console.error("[whatsapp-agent] an idle database connection was lost"));
  return pool;
}

export async function withTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Rows from a pool or transaction client. */
export async function rows<T extends QueryResultRow>(
  source: Pool | PoolClient,
  text: string,
  values?: unknown[],
): Promise<T[]> {
  const result = await source.query<T>(text, values);
  return result.rows;
}

/** First row or null. */
export async function firstRow<T extends QueryResultRow>(
  source: Pool | PoolClient,
  text: string,
  values?: unknown[],
): Promise<T | null> {
  const list = await rows<T>(source, text, values);
  return list[0] ?? null;
}

/**
 * The pure agent modules take a `(text, values) => { rows }` function. This
 * adapts a pg pool, or one transaction client, to that shape.
 */
export function queryFn(source: Pool | PoolClient): DbQuery {
  return async (text: string, values?: unknown[]) => {
    const result = await source.query(text, values);
    return { rows: result.rows as unknown[] };
  };
}
