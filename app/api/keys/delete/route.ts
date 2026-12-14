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
 * Permanently remove a key, activated or not, with its unpaid charges and their
 * reminders. A key with a paid charge is a money record and stays: deactivate it.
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

  const paid = await sql`
    SELECT 1 FROM license_charges WHERE license_id = ${license.id} AND paid_at IS NOT NULL LIMIT 1
  `
  if (paid.length > 0) {
    return fail('This key has recorded payments and cannot be deleted. Deactivate it instead.', 409)
  }

  // One statement, so it all happens or none of it. A charge paid since the check
  // above is not deleted, and its foreign key then stops the whole delete.
  await sql`
    WITH reminders AS (
      DELETE FROM charge_reminders
      WHERE charge_id IN (SELECT id FROM license_charges WHERE license_id = ${license.id} AND paid_at IS NULL)
    ), charges AS (
      DELETE FROM license_charges WHERE license_id = ${license.id} AND paid_at IS NULL
    ), unlinked AS (
      UPDATE installations SET license_key = NULL, license_key_hash = NULL
      WHERE license_key_hash = ${license.key_hash}
    )
    DELETE FROM licenses WHERE id = ${license.id}
  `
  await logAdminAction(
    actor.id,
    'license_delete',
    auditTargetForLicense(license),
    { license_id: license.id, type: license.type, edition: license.edition },
    clientIp(req.headers)
  )

  return ok({ success: true, message: 'Key deleted' })
}
