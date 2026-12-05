import { NextRequest } from 'next/server'
import { sql } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { auditTargetForLicense, findLicenseByBody } from '@/lib/db/license-lookup.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Reverse a deactivation (e.g. a payment dispute that got resolved). */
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
  if (license.is_active) return fail('License is already active')

  await sql`UPDATE licenses SET is_active = TRUE WHERE id = ${license.id}`
  await logAdminAction(
    actor.id,
    'license_reactivate',
    auditTargetForLicense(license),
    { license_id: license.id },
    clientIp(req.headers)
  )

  return ok({ success: true, message: 'License reactivated' })
}
