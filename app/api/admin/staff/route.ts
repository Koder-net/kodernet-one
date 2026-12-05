import { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'
import { sql } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { hashPassword } from '@/lib/password.ts'
import { newTotpSecret, otpauthUri } from '@/lib/totp.ts'
import { mayManage, parseNewStaff } from '@/lib/staff.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Accounts without their password hashes. */
export async function GET(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  if (!mayManage(actor, 'staff')) return fail('Only owners and admins manage staff', 403)

  const staff = await sql`
    SELECT id, username, name, role, disabled_at, created_at
    FROM staff_users
    ORDER BY created_at
  `
  return ok({ staff })
}

export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const parsed = parseNewStaff(await req.json().catch(() => null))
  if (!parsed.ok) return fail(parsed.reason)
  const { username, name, role, password } = parsed.staff
  if (!mayManage(actor, role)) return fail('Your role cannot create this account', 403)

  const id = randomUUID()
  const totpSecret = newTotpSecret()
  const rows = await sql`
    INSERT INTO staff_users (id, username, name, role, password_hash, totp_secret)
    VALUES (${id}, ${username}, ${name}, ${role}, ${await hashPassword(password)}, ${totpSecret})
    ON CONFLICT (username) DO NOTHING
    RETURNING id
  `
  if (rows.length === 0) return fail('That username is taken', 409)

  // The id only: names are personal data (5.8).
  await logAdminAction(actor.id, 'staff_create', id, { role }, clientIp(req.headers))
  // The secret is shown this once, for the person's authenticator app.
  return ok({ success: true, id, totpSecret, otpauthUri: otpauthUri(username, totpSecret) }, { status: 201 })
}
