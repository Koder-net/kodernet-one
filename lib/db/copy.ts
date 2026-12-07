// Copies the whole `public` schema's data from one PostgreSQL database to another (F30).
//
// The source is only read, from one snapshot. The target is written in one
// transaction that commits only when every table matches the source, so a run
// either lands whole or changes nothing. Both clients must return every value as
// the text PostgreSQL sent (see scripts/copy-database.ts), so that timestamps,
// NUMERIC and DATE values arrive exactly as they were.
import type { QueryClient } from "./transaction.ts";

export interface CopyOptions {
  /** False reports what would be copied and writes nothing. */
  commit: boolean;
  /** Overwrite a target that already holds rows. */
  replace: boolean;
  /** Overwrite even when the target was changed after the last copy. */
  force?: boolean;
}

export interface TableCopy {
  table: string;
  source: number;
  /** Rows in the target before this run. */
  before: number;
}

export type CopyResult =
  | { ok: true; committed: boolean; tables: TableCopy[]; sequences: number }
  | { ok: false; reason: string; details: string[] };

/** Parents before children. Null when the foreign keys form a loop. */
export function orderByDependencies(
  tables: readonly string[],
  references: readonly { child: string; parent: string }[],
): string[] | null {
  const waiting = new Map(tables.map((table) => [table, new Set<string>()]));
  for (const { child, parent } of references) {
    // A table that points at itself is filled by one statement per batch.
    if (child !== parent) waiting.get(child)?.add(parent);
  }
  const ordered: string[] = [];
  while (waiting.size > 0) {
    const ready = [...waiting].filter(([, parents]) => parents.size === 0).map(([table]) => table);
    if (ready.length === 0) return null;
    for (const table of ready.sort()) {
      ordered.push(table);
      waiting.delete(table);
      for (const parents of waiting.values()) parents.delete(table);
    }
  }
  return ordered;
}

const quote = (name: string): string => `"${name.replace(/"/g, '""')}"`;

const MIGRATION_LOG = "schema_migrations";

async function rows<T>(client: QueryClient, text: string, values?: unknown[]): Promise<T[]> {
  return (await client.query(text, values)).rows as T[];
}

/** Every column, constraint, index and sequence, one line each. */
async function describeSchema(client: QueryClient): Promise<string[]> {
  const found = await rows<{ line: string }>(
    client,
    `SELECT format('column %s.%s %s notnull=%s default=%s identity=%s generated=%s', c.relname, a.attname,
              format_type(a.atttypid, a.atttypmod), a.attnotnull, pg_get_expr(d.adbin, d.adrelid),
              a.attidentity, a.attgenerated) AS line
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
     UNION ALL
     SELECT format('constraint %s %s', c.relname, pg_get_constraintdef(o.oid))
       FROM pg_constraint o JOIN pg_class c ON c.oid = o.conrelid
      WHERE c.relnamespace = 'public'::regnamespace
     UNION ALL
     SELECT 'index ' || indexdef FROM pg_indexes WHERE schemaname = 'public'
     UNION ALL
     SELECT format('%s %s', c.relkind, c.relname) FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'S', 'v', 'm', 'p', 'f')`,
  );
  return found.map((row) => row.line).sort();
}

async function tableNames(client: QueryClient): Promise<string[]> {
  const found = await rows<{ name: string }>(
    client,
    `SELECT relname AS name FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY relname`,
  );
  return found.map((row) => row.name);
}

async function countRows(client: QueryClient, table: string): Promise<number> {
  const [row] = await rows<{ n: string }>(client, `SELECT count(*) AS n FROM ${quote(table)}`);
  return Number(row.n);
}

/** Columns that can be written, in name order so both databases are read alike. */
async function writableColumns(client: QueryClient, table: string): Promise<{ name: string; identity: string }[]> {
  return rows(
    client,
    `SELECT attname AS name, attidentity AS identity FROM pg_attribute
      WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped AND attgenerated = ''
      ORDER BY attname`,
    [`public.${quote(table)}`],
  );
}

async function fingerprint(client: QueryClient, table: string, columns: readonly string[]): Promise<string> {
  const [row] = await rows<{ f: string }>(
    client,
    `SELECT count(*) || ':' || coalesce(md5(string_agg(h, '' ORDER BY h)), '') AS f
       FROM (SELECT md5(ROW(${columns.map(quote).join(", ")})::text) AS h FROM ${quote(table)}) AS hashed`,
  );
  return row.f;
}

// What the last copy wrote, kept in the target outside "public" so that it is
// neither compared nor copied. A table that no longer matches was written to
// since, and replacing it would destroy those writes.
async function changedSinceLastCopy(target: QueryClient, tables: string[]): Promise<string[]> {
  const [found] = await rows<{ name: string | null }>(target, "SELECT to_regclass('copy_meta.state') AS name");
  if (!found?.name) return ["no record of an earlier copy"];
  const saved = new Map(
    (await rows<{ table_name: string; fingerprint: string }>(target, "SELECT table_name, fingerprint FROM copy_meta.state")).map(
      (row) => [row.table_name, row.fingerprint],
    ),
  );
  const changed: string[] = [];
  for (const table of tables) {
    const columns = (await writableColumns(target, table)).map((column) => column.name);
    if (saved.get(table) !== (await fingerprint(target, table, columns))) changed.push(table);
  }
  return changed;
}

async function recordCopy(target: QueryClient, written: Map<string, string>): Promise<void> {
  await target.query("CREATE SCHEMA IF NOT EXISTS copy_meta");
  await target.query("CREATE TABLE IF NOT EXISTS copy_meta.state (table_name text PRIMARY KEY, fingerprint text NOT NULL)");
  await target.query("DELETE FROM copy_meta.state");
  for (const [table, value] of written) {
    await target.query("INSERT INTO copy_meta.state (table_name, fingerprint) VALUES ($1, $2)", [table, value]);
  }
}

async function copyTable(source: QueryClient, target: QueryClient, table: string): Promise<void> {
  const columns = await writableColumns(source, table);
  const names = columns.map((column) => quote(column.name)).join(", ");
  const overriding = columns.some((column) => column.identity === "a") ? " OVERRIDING SYSTEM VALUE" : "";
  const data = await rows<Record<string, string | null>>(source, `SELECT ${names} FROM ${quote(table)}`);
  for (let start = 0; start < data.length; start += 200) {
    const values: (string | null)[] = [];
    const tuples = data.slice(start, start + 200).map(
      (row) => `(${columns.map((column) => `$${values.push(row[column.name])}`).join(", ")})`,
    );
    await target.query(`INSERT INTO ${quote(table)} (${names})${overriding} VALUES ${tuples.join(", ")}`, values);
  }
}

async function copySequences(source: QueryClient, target: QueryClient): Promise<number> {
  const sequences = await rows<{ name: string }>(
    source,
    `SELECT relname AS name FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind = 'S' ORDER BY relname`,
  );
  for (const { name } of sequences) {
    const [state] = await rows<{ last_value: string; is_called: string }>(
      source,
      `SELECT last_value, is_called FROM ${quote(name)}`,
    );
    await target.query("SELECT setval($1::regclass, $2::bigint, $3::boolean)", [
      `public.${quote(name)}`,
      state.last_value,
      state.is_called,
    ]);
  }
  return sequences.length;
}

/** The target must already have the schema (run the migrations first). */
export async function copyDatabase(
  source: QueryClient,
  target: QueryClient,
  options: CopyOptions,
): Promise<CopyResult> {
  // Text output depends on these, and the fingerprints compare text.
  for (const client of [source, target]) {
    await client.query("SET TIME ZONE 'UTC'");
    await client.query("SET DateStyle = 'ISO, YMD'");
  }
  await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    await target.query("BEGIN");
    let committed = false;
    try {
      const names = await tableNames(source);
      const targetNames = new Set(await tableNames(target));

      const tables: TableCopy[] = [];
      for (const table of names) {
        tables.push({
          table,
          source: await countRows(source, table),
          before: targetNames.has(table) ? await countRows(target, table) : 0,
        });
      }
      if (!options.commit) return { ok: true, committed: false, tables, sequences: 0 };

      const wanted = await describeSchema(source);
      const got = await describeSchema(target);
      const differences = [
        ...wanted.filter((line) => !got.includes(line)).map((line) => `only in source: ${line}`),
        ...got.filter((line) => !wanted.includes(line)).map((line) => `only in target: ${line}`),
      ];
      if (differences.length > 0) {
        return { ok: false, reason: "The two schemas differ", details: differences };
      }

      const holdsData = tables.some((t) => t.table !== MIGRATION_LOG && t.before > 0);
      if (holdsData && !options.replace) {
        return { ok: false, reason: "The target already holds rows. Use --replace to overwrite them", details: [] };
      }
      if (holdsData && !options.force) {
        const changed = await changedSinceLastCopy(target, names);
        if (changed.length > 0) {
          return { ok: false, reason: "The target was changed after the last copy, so nothing was replaced", details: changed };
        }
      }

      const references = await rows<{ child: string; parent: string }>(
        source,
        `SELECT c.relname AS child, p.relname AS parent FROM pg_constraint o
           JOIN pg_class c ON c.oid = o.conrelid
           JOIN pg_class p ON p.oid = o.confrelid
          WHERE o.contype = 'f' AND c.relnamespace = 'public'::regnamespace`,
      );
      const ordered = orderByDependencies(names, references);
      if (!ordered) return { ok: false, reason: "The foreign keys form a loop", details: [] };

      await target.query(`TRUNCATE TABLE ${ordered.map(quote).join(", ")}`);
      for (const table of ordered) await copyTable(source, target, table);

      const mismatched: string[] = [];
      const written = new Map<string, string>();
      for (const table of ordered) {
        const columns = (await writableColumns(source, table)).map((column) => column.name);
        const copied = await fingerprint(target, table, columns);
        if ((await fingerprint(source, table, columns)) !== copied) mismatched.push(table);
        written.set(table, copied);
      }
      if (mismatched.length > 0) {
        return { ok: false, reason: "The copy does not match the source", details: mismatched };
      }
      await recordCopy(target, written);

      const sequences = await copySequences(source, target);
      await target.query("COMMIT");
      committed = true;
      return { ok: true, committed: true, tables, sequences };
    } finally {
      if (!committed) await target.query("ROLLBACK").catch(() => undefined);
    }
  } finally {
    await source.query("ROLLBACK").catch(() => undefined);
  }
}
