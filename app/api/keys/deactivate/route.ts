import { NextRequest } from 'next/server'
import { sql } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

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

  const result = await sql`
    UPDATE licenses SET is_active = FALSE WHERE key = ${key}
    RETURNING id
  `

  if (result.length === 0) return fail('Key not found', 404)

  await logAdminAction(actor.id, 'license_deactivate', key, null, clientIp(req.headers))
  return ok({ success: true, message: 'License deactivated' })
}
