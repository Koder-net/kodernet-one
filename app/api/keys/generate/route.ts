import { NextRequest } from 'next/server'
import { sql } from '@/lib/db.ts'
import {
  DEFAULT_LICENSE_EDITION,
  NEW_LICENSE_TYPES,
  generateLicenseKey,
  hashLicenseKey,
  keyHashPrefix,
  maskLicenseKey,
  parseLicenseEdition,
  storedKeyRef,
  type LicenseEdition,
} from '@/lib/keygen.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  let customer_name: string | undefined
  let notes: string | undefined
  let type = 'lifetime'
  let edition: LicenseEdition = DEFAULT_LICENSE_EDITION
  let count = 1

  try {
    const body = (await req.json()) as Record<string, unknown>
    customer_name = typeof body.customer_name === 'string' ? body.customer_name : undefined
    notes = typeof body.notes === 'string' ? body.notes : undefined
    if (body.type !== undefined) {
      if (typeof body.type !== 'string' || !(NEW_LICENSE_TYPES as readonly string[]).includes(body.type)) {
        return fail(`type must be one of: ${NEW_LICENSE_TYPES.join(', ')}`)
      }
      type = body.type
    }
    if (body.edition !== undefined) {
      const parsedEdition = parseLicenseEdition(body.edition)
      if (!parsedEdition) {
        return fail('edition must be basic, pro_offline, pro_online, or pro_max')
      }
      edition = parsedEdition
    }
    count = Math.min(Math.max(parseInt(String(body.count ?? '1'), 10) || 1, 1), 50)
  } catch { /* use defaults */ }

  const keys: string[] = []
  const keyIds: number[] = []
  const keyHashes: string[] = []

  for (let i = 0; i < count; i++) {
    let key = generateLicenseKey()
    let inserted = false
    for (let attempt = 0; attempt < 5; attempt++) {
      const keyHash = hashLicenseKey(key)
      const keyRef = storedKeyRef(keyHash)
      const keyPreview = maskLicenseKey(key)
      try {
        const rows = await sql<{ id: number }>`
          INSERT INTO licenses (key, key_hash, key_preview, key_plain, type, edition, customer_name, notes)
          VALUES (${keyRef}, ${keyHash}, ${keyPreview}, ${key}, ${type}, ${edition}, ${customer_name ?? null}, ${notes ?? null})
          RETURNING id
        `
        keys.push(key)
        if (rows[0]?.id !== undefined) keyIds.push(rows[0].id)
        keyHashes.push(keyHashPrefix(key))
        inserted = true
        break
      } catch {
        key = generateLicenseKey()
      }
    }
    if (!inserted) {
      return fail('Failed to generate unique key', 500)
    }
  }

  await logAdminAction(
    actor.id,
    'license_generate',
    customer_name ?? null,
    { count: keys.length, type, edition, key_ids: keyIds, key_hashes: keyHashes },
    clientIp(req.headers)
  )

  return ok({ success: true, keys, type, edition })
}
