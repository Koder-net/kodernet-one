import { NextRequest } from 'next/server'
import { sql } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { auditTargetForLicense, type LicenseRecord } from '@/lib/db/license-lookup.ts'
import { issueOfflineUnlockToken } from '@/lib/licensing/issue.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

type Ctx = { params: Promise<{ id: string }> }

export async function OPTIONS() {
  return preflight()
}

/** Issues a short-lived Ed25519 offline unlock code bound to the licence's machine_id (D15). */
export async function POST(req: NextRequest, ctx: Ctx) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id: rawId } = await ctx.params
  const licenseId = Number(rawId)
  if (!Number.isInteger(licenseId) || licenseId <= 0) {
    return fail('License id must be a positive integer')
  }

  let validDays: unknown
  try {
    const body = (await req.json()) as { validDays?: unknown }
    validDays = body?.validDays
  } catch {
    validDays = undefined
  }

  const [license] = await sql<LicenseRecord>`
    SELECT id, key, key_hash, key_preview, machine_id, type, edition, is_active
    FROM licenses
    WHERE id = ${licenseId}
    LIMIT 1
  `
  if (!license) return fail('License not found', 404)
  if (!license.is_active) return fail('License is deactivated', 409)
  if (!license.machine_id) return fail('License is not bound to a machine yet', 409)

  const issued = issueOfflineUnlockToken({
    license,
    machineId: license.machine_id,
    validDays,
    now: new Date(),
    env: process.env,
  })

  if (!issued.ok) {
    return fail(issued.reason, issued.status)
  }

  await logAdminAction(
    actor.id,
    'license_offline_unlock',
    auditTargetForLicense(license),
    {
      license_id: license.id,
      machine_id: license.machine_id,
      jti: issued.jti,
      kid: issued.kid,
      expires_at: issued.expiresAt,
    },
    clientIp(req.headers)
  )

  return ok({
    success: true,
    token: issued.token,
    expires_at: issued.expiresAt,
    machine_id: issued.machineId,
    kid: issued.kid,
  })
}
