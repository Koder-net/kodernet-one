// PostgreSQL access for the owner's Aiven database (AGENTS.md 5.2, D30).
import { Pool, type QueryResultRow } from "pg";

declare global {
  var kodernetPool: Pool | undefined;
}

export function getPool(): Pool {
  if (!globalThis.kodernetPool) {
    const url = process.env.DATABASE_URL;
    const ca = process.env.DATABASE_CA_CERT;
    if (!url) throw new Error("DATABASE_URL is not set");
    if (!ca) throw new Error("DATABASE_CA_CERT is not set");
    globalThis.kodernetPool = new Pool({
      connectionString: url,
      ssl: { ca: ca.replace(/\\n/g, "\n"), rejectUnauthorized: true },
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
