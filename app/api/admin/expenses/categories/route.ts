import { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'
import { sql } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { asRecord, readText } from '@/lib/input.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const name = readText(asRecord(await req.json().catch(() => null)).name, 'The name', 100)
  if (!name.ok) return fail(name.reason)

  const id = randomUUID()
  const rows = await sql`
    INSERT INTO expense_categories (id, name) VALUES (${id}, ${name.value})
    ON CONFLICT (name) DO NOTHING
    RETURNING id
  `
  if (rows.length === 0) return fail('That category already exists', 409)

  await logAdminAction(actor.id, 'expense_category_create', id, { name: name.value }, clientIp(req.headers))
  return ok({ success: true, id }, { status: 201 })
}
