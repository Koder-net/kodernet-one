import { NextRequest } from 'next/server'
import { sql } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { mayManage, type Role } from '@/lib/staff.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Disables or enables an account: `{ "disabled": true }`. Accounts are never deleted. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const body = (await req.json().catch(() => null)) as { disabled?: unknown } | null
  if (typeof body?.disabled !== 'boolean') return fail('disabled must be true or false')

  const [target] = await sql<{ role: Role }>`SELECT role FROM staff_users WHERE id = ${id}`
  if (!target) return fail('No such account', 404)
  if (!mayManage(actor, target.role)) return fail('Your role cannot change this account', 403)
  if (body.disabled && actor.id === id) return fail('You cannot disable your own account', 409)

  await sql`
    UPDATE staff_users
    SET disabled_at = CASE WHEN ${body.disabled}::boolean THEN COALESCE(disabled_at, now()) END
    WHERE id = ${id}
  `

  await logAdminAction(body.disabled ? 'staff_disable' : 'staff_enable', id, null, clientIp(req.headers))
  return ok({ success: true })
}
