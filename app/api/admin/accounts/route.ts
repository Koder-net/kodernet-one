import { NextRequest } from 'next/server'
import { randomUUID } from 'node:crypto'
import { getPool, sql } from '@/lib/db.ts'
import { getActor, isAuthorized } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { accountsWithBalances } from '@/lib/db/accounts.ts'
import { asRecord, readText } from '@/lib/input.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Every account with its balance, a NUMERIC string. */
export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) return unauthorized()

  const client = await getPool().connect()
  try {
    return ok({ accounts: await accountsWithBalances(client) })
  } finally {
    client.release()
  }
}

export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const name = readText(asRecord(await req.json().catch(() => null)).name, 'The name', 100)
  if (!name.ok) return fail(name.reason)

  const id = randomUUID()
  const rows = await sql`
    INSERT INTO accounts (id, name) VALUES (${id}, ${name.value})
    ON CONFLICT (name) DO NOTHING
    RETURNING id
  `
  if (rows.length === 0) return fail('That account already exists', 409)

  await logAdminAction(actor.id, 'account_create', id, null, clientIp(req.headers))
  return ok({ success: true, id }, { status: 201 })
}
