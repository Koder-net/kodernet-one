import { NextRequest } from 'next/server'
import { sql } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { auditTargetForLicense, findLicenseByBody } from '@/lib/db/license-lookup.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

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
  if (!license) return fail('Key not found', 404)

  await sql`UPDATE licenses SET is_active = FALSE WHERE id = ${license.id}`

  await logAdminAction(
    actor.id,
    'license_deactivate',
    auditTargetForLicense(license),
    { license_id: license.id },
    clientIp(req.headers)
  )
  return ok({ success: true, message: 'License deactivated' })
}
