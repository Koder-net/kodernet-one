import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { MigrationError, runMigrations } from '@/lib/db/migrate.ts'
import { MIGRATIONS } from '@/lib/db/migrations.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Applies the migrations in lib/db/migrations.ts that have not run yet. */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  let applied: string[]
  try {
    const client = await getPool().connect()
    try {
      applied = await runMigrations(client, MIGRATIONS)
    } finally {
      client.release()
    }
  } catch (e) {
    // Only the id and code: error messages can hold SQL or the database host.
    const failed = e instanceof MigrationError ? e : null
    const code = failed?.code ?? (e as { code?: string }).code ?? 'unknown'
    console.error('[setup] migration failed:', failed?.migrationId ?? 'before any migration', code)
    return fail('Migration failed', 500)
  }

  if (applied.length > 0) {
    await logAdminAction(actor.id, 'schema_migrate', null, { applied }, clientIp(req.headers))
  }

  return ok({ success: true, message: 'Tables ready', applied })
}
