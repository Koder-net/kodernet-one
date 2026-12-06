import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { connectLegacy, moveLegacyData, readLegacyConfig } from '@/lib/db/legacy-import.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/**
 * Moves the old pos-license-server fleet data into Kodernet One (L7).
 *
 * A dry run unless the body is `{ "commit": true }`. The old database is only
 * read. Re-running it is safe: rows already carried over are updated in place,
 * so it can be run again at cutover to pick up whatever arrived meanwhile.
 */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const body = (await req.json().catch(() => null)) as { commit?: unknown } | null
  const commit = body?.commit === true

  const config = readLegacyConfig(process.env)
  if (!config.ok) return fail(config.reason, 500)

  let legacy
  try {
    legacy = await connectLegacy(config)
  } catch (e) {
    // Only the code: a driver message can hold the database host.
    console.error('[legacy-import] could not reach the old database:', (e as { code?: string }).code ?? 'unknown')
    return fail('Could not reach the old licence server database', 502)
  }

  try {
    const client = await getPool().connect()
    try {
      const result = await moveLegacyData(client, legacy, { commit })

      if (commit) {
        await logAdminAction(
          actor.id,
          'legacy_import',
          'pos-license-server',
          {
            tables: result.tables.map((t) => ({ table: t.table, written: t.written })),
            keys_hashed: result.keysHashed,
            audit_values_masked: result.auditValuesMasked,
            issues: result.issues.length,
          },
          clientIp(req.headers)
        )
      }

      return ok(result)
    } finally {
      client.release()
    }
  } catch (e) {
    console.error('[legacy-import] failed:', (e as { code?: string }).code ?? 'unknown')
    return fail('The data move failed and nothing was written', 500)
  } finally {
    await legacy.end().catch(() => undefined)
  }
}
