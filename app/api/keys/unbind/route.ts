import { NextRequest } from 'next/server'
import { sql } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { auditTargetForLicense, findLicenseByBody } from '@/lib/db/license-lookup.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/**
 * Release a key from its machine so the customer can activate it on a new
 * computer (hardware replacement, reinstall on a rebuilt PC, etc.).
 * The key keeps its type, expiry and installment progress.
 */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  let body: { id?: unknown; key?: unknown }
  try {
    body = await req.json()
  } catch {
    return fail('Invalid request body')
  }

  const found = await findLicenseByBody(body)
  if (!found.ok) return fail(found.reason)
  const license = found.license
  if (!license) return fail('License not found', 404)
  if (!license.machine_id) return fail('License is not bound to any machine')

  const previousMachine = license.machine_id

  await sql`UPDATE licenses SET machine_id = NULL WHERE id = ${license.id}`
  await sql`UPDATE installations SET license_key = NULL, license_key_hash = NULL WHERE machine_id = ${previousMachine}`

  await logAdminAction(
    actor.id,
    'license_unbind',
    auditTargetForLicense(license),
    { license_id: license.id, previous_machine_id: previousMachine },
    clientIp(req.headers)
  )

  return ok({
    success: true,
    message: 'License released. It can now be activated on a different machine.',
    previous_machine_id: previousMachine,
  })
}
