// Moves the live pos-license-server fleet data into Kodernet One (L7).
//
// The old server is read only: nothing here writes to it. Everything written to
// Kodernet One happens in one transaction, which is rolled back for a dry run,
// so a run either lands whole or changes nothing. Licence keys are rewritten to
// hashes on the way in (L2, 5.4) by lib/licensing/legacy-import.ts.
import { Client, type QueryResultRow } from "pg";

import { inTransaction, type QueryClient } from "./transaction.ts";
import {
  mapLegacyInstallationKey,
  planLicenseImport,
  scrubAuditDetail,
  scrubAuditTarget,
  type ImportIssue,
  type LegacyLicenseRow,
} from "../licensing/legacy-import.ts";

export type LegacyConfig =
  | { ok: true; url: string; ca: string | null }
  | { ok: false; reason: string };

/**
 * Reads the old server's connection string. It is a separate variable from
 * `DATABASE_URL` on purpose: the move must never be able to read and write the
 * same database.
 */
export function readLegacyConfig(env: Readonly<Record<string, string | undefined>>): LegacyConfig {
  const url = env.LEGACY_DATABASE_URL?.trim() ?? "";
  if (!url) {
    return { ok: false, reason: "LEGACY_DATABASE_URL is not set" };
  }
  const target = env.DATABASE_URL?.trim() ?? "";
  if (target && stripQuery(url) === stripQuery(target)) {
    return { ok: false, reason: "LEGACY_DATABASE_URL and DATABASE_URL point at the same database" };
  }
  const ca = env.LEGACY_DATABASE_CA_CERT?.trim();
  return { ok: true, url, ca: ca ? ca.replace(/\\n/g, "\n") : null };
}

function stripQuery(url: string): string {
  const cut = url.indexOf("?");
  return cut === -1 ? url : url.slice(0, cut);
}

/**
 * Connects to the old server's database with TLS verified. Neon presents a
 * publicly trusted certificate, so no CA file is needed; one can still be
 * supplied. Certificate checks are never turned off (5.2).
 */
export async function connectLegacy(config: { url: string; ca: string | null }): Promise<Client> {
  // The driver sets TLS itself, so a sslmode in the string would only fight it.
  const url = config.url.replace(/([?&])sslmode=[^&]*&?/g, "$1").replace(/[?&]$/, "");
  const client = new Client({
    connectionString: url,
    ssl: config.ca ? { ca: config.ca, rejectUnauthorized: true } : { rejectUnauthorized: true },
    statement_timeout: 60_000,
  });
  await client.connect();
  return client;
}

export interface TableResult {
  table: string;
  read: number;
  written: number;
  skipped: number;
}

export interface MoveResult {
  dryRun: boolean;
  tables: TableResult[];
  issues: ImportIssue[];
  keysHashed: number;
  auditValuesMasked: number;
  pendingCommands: { id: number; type: string; created_at: string }[];
}

type Row = Record<string, unknown>;

interface CopySpec {
  table: string;
  columns: string[];
  conflict: string;
  update: string[];
  rows: Row[];
}

const CHUNK = 400;

/** Inserts rows in chunks, updating any row already carried over by an earlier run. */
async function copyRows(client: QueryClient, spec: CopySpec): Promise<number> {
  if (spec.rows.length === 0) return 0;

  const quoted = spec.columns.map((c) => `"${c}"`).join(", ");
  const setClause =
    spec.update.length > 0
      ? `DO UPDATE SET ${spec.update.map((c) => `"${c}" = EXCLUDED."${c}"`).join(", ")}`
      : "DO NOTHING";

  let written = 0;
  for (let start = 0; start < spec.rows.length; start += CHUNK) {
    const chunk = spec.rows.slice(start, start + CHUNK);
    const values: unknown[] = [];
    const tuples = chunk.map((row) => {
      const placeholders = spec.columns.map((column) => {
        values.push(row[column] ?? null);
        return `$${values.length}`;
      });
      return `(${placeholders.join(", ")})`;
    });

    const text = `INSERT INTO "${spec.table}" (${quoted}) VALUES ${tuples.join(", ")}
      ON CONFLICT (${spec.conflict}) ${setClause}`;
    await client.query(text, values);
    written += chunk.length;
  }
  return written;
}

/** Moves an id sequence past the rows just carried over, so new rows cannot collide. */
async function advanceSequence(client: QueryClient, table: string, column: string): Promise<void> {
  await client.query(
    `SELECT setval(pg_get_serial_sequence($1, $2), GREATEST((SELECT COALESCE(MAX("${column}"), 0) FROM "${table}"), 1))`,
    [table, column]
  );
}

async function read<T extends QueryResultRow>(legacy: Client, text: string): Promise<T[]> {
  const result = await legacy.query<T>(text);
  return result.rows;
}

/**
 * Copies the old server's fleet data into Kodernet One.
 *
 * `commit` false does the whole thing and rolls it back, so a dry run reports
 * exactly what a real run would write, conflicts included.
 */
export async function moveLegacyData(
  target: QueryClient,
  legacy: Client,
  options: { commit: boolean }
): Promise<MoveResult> {
  const tables: TableResult[] = [];
  const issues: ImportIssue[] = [];
  let keysHashed = 0;
  let auditValuesMasked = 0;

  const licenseRows = await read<LegacyLicenseRow & QueryResultRow>(
    legacy,
    `SELECT id, key, machine_id, type, activated_at, expires_at, is_active,
            customer_name, notes, created_at, installments_paid
       FROM licenses ORDER BY id`
  );
  const plan = planLicenseImport(licenseRows);
  issues.push(...plan.issues);
  keysHashed = plan.licenses.filter((l) => l.key_hash !== null).length;

  const installationRows = await read(
    legacy,
    `SELECT id, machine_id, hostname, cpu_model, platform, os_version, arch,
            total_ram_gb, app_version, ip_address, country, city, trial_started_at,
            last_seen_at, license_key, created_at, is_locked, lock_reason, nickname,
            last_heartbeat_at
       FROM installations ORDER BY id`
  );
  const installations = installationRows.map((row) => {
    const source = row as Row;
    const rewritten = mapLegacyInstallationKey(
      typeof source.license_key === "string" ? source.license_key : null
    );
    return { ...source, ...rewritten };
  });

  const statsRows = await read(
    legacy,
    `SELECT machine_id, db_size_mb, disk_free_gb, disk_total_gb, ram_used_gb,
            uptime_seconds, app_version, last_backup_at, sales_today, revenue_today,
            sales_total, revenue_total, pos_user_count, branch_count, product_count,
            customer_count, updated_at
       FROM installation_stats`
  );

  const posUserRows = await read(
    legacy,
    `SELECT id, machine_id, pos_user_id::text AS pos_user_id, username, name, role,
            active, last_login_at, synced_at
       FROM pos_users ORDER BY id`
  );

  const posBranchRows = await read(
    legacy,
    `SELECT id, machine_id, pos_branch_id::text AS pos_branch_id, name, address, phone,
            is_default, active, synced_at
       FROM pos_branches ORDER BY id`
  );

  const dailyRows = await read(
    legacy,
    `SELECT machine_id, date::text AS date, sales_count, revenue, updated_at
       FROM daily_stats`
  );

  const logRows = await read(
    legacy,
    `SELECT id, machine_id, level, category, message, meta, pos_created_at, created_at
       FROM remote_logs ORDER BY id`
  );

  const commandRows = await read<{
    id: number;
    type: string;
    status: string;
    created_at: string;
  } & QueryResultRow>(
    legacy,
    `SELECT id, machine_id, type, payload, status, result, created_by,
            created_at, delivered_at, acked_at
       FROM commands ORDER BY id`
  );

  const auditRows = await read<
    {
      action: string;
      target: string | null;
      detail: unknown;
      ip_address: string | null;
      created_at: Date | string;
    } & QueryResultRow
  >(
    legacy,
    `SELECT id, action, target, detail, ip_address, created_at
       FROM admin_audit ORDER BY id`
  );
  const audits = auditRows.map((row) => {
    const detail = scrubAuditDetail(row.detail);
    const target = scrubAuditTarget(typeof row.target === "string" ? row.target : null);
    auditValuesMasked += detail.masked + (target.masked ? 1 : 0);
    return {
      action: row.action,
      target: target.target,
      detail: detail.detail,
      ip_address: row.ip_address,
      created_at: row.created_at,
    };
  });

  const pendingCommands = commandRows
    .filter((row) => row.status === "pending")
    .map((row) => ({ id: row.id, type: row.type, created_at: String(row.created_at) }));

  const run = async (): Promise<void> => {
    tables.push({
      table: "licenses",
      read: licenseRows.length,
      written: await copyRows(target, {
        table: "licenses",
        columns: [
          "id", "key", "key_hash", "key_preview", "machine_id", "type", "edition",
          "activated_at", "expires_at", "is_active", "customer_name", "notes",
          "created_at", "installments_paid",
        ],
        conflict: "id",
        update: [
          "key", "key_hash", "key_preview", "machine_id", "type", "activated_at",
          "expires_at", "is_active", "customer_name", "notes", "installments_paid",
        ],
        rows: plan.licenses as unknown as Row[],
      }),
      skipped: plan.skipped,
    });

    tables.push({
      table: "installations",
      read: installationRows.length,
      written: await copyRows(target, {
        table: "installations",
        columns: [
          "id", "machine_id", "hostname", "cpu_model", "platform", "os_version", "arch",
          "total_ram_gb", "app_version", "ip_address", "country", "city",
          "trial_started_at", "last_seen_at", "license_key", "license_key_hash",
          "created_at", "is_locked", "lock_reason", "nickname", "last_heartbeat_at",
        ],
        conflict: "id",
        update: [
          "machine_id", "hostname", "cpu_model", "platform", "os_version", "arch",
          "total_ram_gb", "app_version", "ip_address", "country", "city",
          "trial_started_at", "last_seen_at", "license_key", "license_key_hash",
          "is_locked", "lock_reason", "nickname", "last_heartbeat_at",
        ],
        rows: installations,
      }),
      skipped: 0,
    });

    tables.push({
      table: "installation_stats",
      read: statsRows.length,
      written: await copyRows(target, {
        table: "installation_stats",
        columns: [
          "machine_id", "db_size_mb", "disk_free_gb", "disk_total_gb", "ram_used_gb",
          "uptime_seconds", "app_version", "last_backup_at", "sales_today",
          "revenue_today", "sales_total", "revenue_total", "pos_user_count",
          "branch_count", "product_count", "customer_count", "updated_at",
        ],
        conflict: "machine_id",
        update: [
          "db_size_mb", "disk_free_gb", "disk_total_gb", "ram_used_gb", "uptime_seconds",
          "app_version", "last_backup_at", "sales_today", "revenue_today", "sales_total",
          "revenue_total", "pos_user_count", "branch_count", "product_count",
          "customer_count", "updated_at",
        ],
        rows: statsRows as Row[],
      }),
      skipped: 0,
    });

    tables.push({
      table: "pos_users",
      read: posUserRows.length,
      written: await copyRows(target, {
        table: "pos_users",
        columns: [
          "id", "machine_id", "pos_user_id", "username", "name", "role", "active",
          "last_login_at", "synced_at",
        ],
        conflict: "id",
        update: ["machine_id", "pos_user_id", "username", "name", "role", "active", "last_login_at", "synced_at"],
        rows: posUserRows as Row[],
      }),
      skipped: 0,
    });

    tables.push({
      table: "pos_branches",
      read: posBranchRows.length,
      written: await copyRows(target, {
        table: "pos_branches",
        columns: [
          "id", "machine_id", "pos_branch_id", "name", "address", "phone", "is_default",
          "active", "synced_at",
        ],
        conflict: "id",
        update: ["machine_id", "pos_branch_id", "name", "address", "phone", "is_default", "active", "synced_at"],
        rows: posBranchRows as Row[],
      }),
      skipped: 0,
    });

    tables.push({
      table: "daily_stats",
      read: dailyRows.length,
      written: await copyRows(target, {
        table: "daily_stats",
        columns: ["machine_id", "date", "sales_count", "revenue", "updated_at"],
        conflict: "machine_id, date",
        update: ["sales_count", "revenue", "updated_at"],
        rows: dailyRows as Row[],
      }),
      skipped: 0,
    });

    tables.push({
      table: "remote_logs",
      read: logRows.length,
      written: await copyRows(target, {
        table: "remote_logs",
        columns: ["id", "machine_id", "level", "category", "message", "meta", "pos_created_at", "created_at"],
        conflict: "id",
        update: [],
        rows: logRows as Row[],
      }),
      skipped: 0,
    });

    tables.push({
      table: "commands",
      read: commandRows.length,
      written: await copyRows(target, {
        table: "commands",
        columns: [
          "id", "machine_id", "type", "payload", "status", "result", "created_by",
          "created_at", "delivered_at", "acked_at",
        ],
        conflict: "id",
        update: ["status", "result", "delivered_at", "acked_at"],
        rows: commandRows as unknown as Row[],
      }),
      skipped: 0,
    });

    // Kodernet One keeps its own admin_audit history, and its ids already run
    // from 1, so legacy rows are added as new rows rather than over the top of
    // them. `actor_id` says where they came from: the old server had no staff
    // accounts, so no row of its own names an actor (F10).
    let auditWritten = 0;
    for (const row of audits) {
      const result = await target.query(
        // Every parameter is cast: $1 and $5 are each used as both a value and a
        // comparison, and PostgreSQL will not deduce one type for both.
        `INSERT INTO admin_audit (action, target, detail, ip_address, created_at, actor_id)
         SELECT $1::text, $2::text, $3::jsonb, $4::text, $5::timestamptz, 'legacy-server'
         WHERE NOT EXISTS (
           SELECT 1 FROM admin_audit
           WHERE action = $1::text AND created_at = $5::timestamptz AND actor_id = 'legacy-server'
             AND COALESCE(target, '') = COALESCE($2::text, '')
         )`,
        [row.action, row.target, row.detail, row.ip_address, row.created_at]
      );
      auditWritten += (result as { rowCount?: number }).rowCount ?? 0;
    }
    tables.push({
      table: "admin_audit",
      read: auditRows.length,
      written: auditWritten,
      skipped: auditRows.length - auditWritten,
    });

    for (const [table, column] of [
      ["licenses", "id"],
      ["installations", "id"],
      ["pos_users", "id"],
      ["pos_branches", "id"],
      ["remote_logs", "id"],
      ["commands", "id"],
      ["admin_audit", "id"],
    ] as const) {
      await advanceSequence(target, table, column);
    }

    if (!options.commit) {
      // Everything above is thrown away: a dry run must leave no rows behind.
      throw new DryRunRollback();
    }
  };

  try {
    await inTransaction(target, "BEGIN", run);
  } catch (error) {
    if (!(error instanceof DryRunRollback)) throw error;
  }

  return {
    dryRun: !options.commit,
    tables,
    issues,
    keysHashed,
    auditValuesMasked,
    pendingCommands,
  };
}

class DryRunRollback extends Error {
  constructor() {
    super("dry run");
    this.name = "DryRunRollback";
  }
}
