import { NextRequest } from 'next/server'
import { sql } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/**
 * Permanently remove a key. Only ever-unactivated keys can be deleted —
 * an activated key is a sales record, and deleting it would silently break
 * the customer's running install. Deactivate those instead.
 */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  let key: string
  try {
    ;({ key } = await req.json())
  } catch {
    return fail('Invalid request body')
  }

  if (!key) return fail('key is required')

  const [license] = await sql`SELECT * FROM licenses WHERE key = ${key} LIMIT 1`
  if (!license) return fail('License not found', 404)

  if (license.machine_id || license.activated_at) {
    return fail(
      'This key has been activated and cannot be deleted. Deactivate it instead to preserve the record.',
      409
    )
  }

  await sql`DELETE FROM licenses WHERE key = ${key}`
  await logAdminAction(actor.id, 'license_delete', key, { type: license.type }, clientIp(req.headers))

  return ok({ success: true, message: 'Unused key deleted' })
}
