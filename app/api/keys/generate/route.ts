import { NextRequest } from 'next/server'
import { sql } from '@/lib/db.ts'
import { generateLicenseKey, keyHashPrefix } from '@/lib/keygen.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

const VALID_TYPES = ['lifetime', '1year', '6month']

export async function OPTIONS() {
  return preflight()
}

export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  let customer_name: string | undefined, notes: string | undefined,
    type = 'lifetime', count = 1

  try {
    const body = await req.json()
    customer_name = body.customer_name
    notes = body.notes
    type = VALID_TYPES.includes(body.type) ? body.type : 'lifetime'
    count = Math.min(Math.max(parseInt(body.count ?? '1', 10), 1), 50)
  } catch { /* use defaults */ }

  const keys: string[] = []
  const keyIds: number[] = []
  const keyHashes: string[] = []

  for (let i = 0; i < count; i++) {
    let key = generateLicenseKey()
    let inserted = false
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const rows = await sql<{ id: number }>`
          INSERT INTO licenses (key, type, customer_name, notes)
          VALUES (${key}, ${type}, ${customer_name ?? null}, ${notes ?? null})
          RETURNING id
        `
        keys.push(key)
        if (rows[0]?.id !== undefined) keyIds.push(rows[0].id)
        keyHashes.push(keyHashPrefix(key))
        inserted = true
        break
      } catch { key = generateLicenseKey() }
    }
    if (!inserted) {
      return fail('Failed to generate unique key', 500)
    }
  }

  await logAdminAction(
    actor.id,
    'license_generate',
    customer_name ?? null,
    { count: keys.length, type, key_ids: keyIds, key_hashes: keyHashes },
    clientIp(req.headers)
  )

  return ok({ success: true, keys })
}
