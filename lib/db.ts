// PostgreSQL access for the owner's self-hosted database (AGENTS.md 5.2, D30, D35).
import { Pool, type QueryResultRow } from "pg";

declare global {
  var kodernetPool: Pool | undefined;
}

/**
 * With a CA certificate: TLS, always verified. Without one: no TLS, which the
 * owner chose for the self-hosted server (D35).
 */
export function sslFor(ca: string | undefined): false | { ca: string; rejectUnauthorized: true } {
  return ca ? { ca: ca.replace(/\\n/g, "\n"), rejectUnauthorized: true } : false;
}

export function getPool(): Pool {
  if (!globalThis.kodernetPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    globalThis.kodernetPool = new Pool({
      connectionString: url,
      ssl: sslFor(process.env.DATABASE_CA_CERT),
      max: 5,
    });
    // Without a listener, a dropped idle connection stops the Node process.
    // The error itself is not logged: its message can name the database host.
    globalThis.kodernetPool.on("error", () => console.error("[db] an idle connection was lost"));
  }
  return globalThis.kodernetPool;
}

// Tagged template: every interpolated value becomes a $n parameter.
export async function sql<T extends QueryResultRow = QueryResultRow>(
  strings: TemplateStringsArray,
  ...values: unknown[]
): Promise<T[]> {
  const text = strings.reduce((acc, part, i) => (i === 0 ? part : `${acc}$${i}${part}`), "");
  const result = await getPool().query<T>(text, values);
  return result.rows;
}
