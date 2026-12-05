import { NextRequest } from 'next/server'
import { sql } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { hashPassword } from '@/lib/password.ts'
import { mayManage, passwordProblem, type Role } from '@/lib/staff.ts'
import { newTotpSecret, otpauthUri } from '@/lib/totp.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/**
 * `{ "disabled": true }` disables or enables an account. Accounts are never deleted.
 * `{ "newPassword": "…" }` resets the sign in: a new password and a new one-time
 * code secret, shown once. It also ends the person's open sessions.
 */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const body = (await req.json().catch(() => null)) as { disabled?: unknown; newPassword?: unknown } | null
  const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : null
  if (newPassword === null && typeof body?.disabled !== 'boolean') return fail('disabled must be true or false')
  const problem = newPassword === null ? null : passwordProblem(newPassword)
  if (problem) return fail(problem)

  const [target] = await sql<{ role: Role; username: string }>`SELECT role, username FROM staff_users WHERE id = ${id}`
  if (!target) return fail('No such account', 404)
  if (!mayManage(actor, target.role)) return fail('Your role cannot change this account', 403)

  if (newPassword !== null) {
    const totpSecret = newTotpSecret()
    await sql`
      UPDATE staff_users
      SET password_hash = ${await hashPassword(newPassword)}, totp_secret = ${totpSecret},
          totp_last_step = NULL, failed_logins = 0, locked_until = NULL, sessions_valid_after = ${new Date()}
      WHERE id = ${id}
    `
    await logAdminAction(actor.id, 'staff_reset_sign_in', id, null, clientIp(req.headers))
    return ok({ success: true, totpSecret, otpauthUri: otpauthUri(target.username, totpSecret) })
  }
  if (body?.disabled && actor.id === id) return fail('You cannot disable your own account', 409)

  await sql`
    UPDATE staff_users
    SET disabled_at = CASE WHEN ${body?.disabled === true}::boolean THEN COALESCE(disabled_at, now()) END
    WHERE id = ${id}
  `

  await logAdminAction(actor.id, body?.disabled ? 'staff_disable' : 'staff_enable', id, null, clientIp(req.headers))
  return ok({ success: true })
}
