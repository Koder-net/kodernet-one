import { NextRequest } from 'next/server'
import { sql } from '@/lib/db.ts'
import { isAuthorized } from '@/lib/auth.ts'
import { displayKeyForLicense } from '@/lib/db/license-lookup.ts'
import { ok, unauthorized, preflight } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) return unauthorized()

  const rows = await sql<{
    id: number
    key: string
    key_preview: string | null
    key_plain: string | null
    machine_id: string | null
    type: string
    edition: string
    activated_at: string | null
    expires_at: string | null
    is_active: boolean
    customer_name: string | null
    customer_phone: string | null
    customer_email: string | null
    notes: string | null
    created_at: string
    installments_paid: number
    hostname: string | null
    nickname: string | null
    last_seen_at: string | null
  }>`
    SELECT l.id, l.key, l.key_preview, l.key_plain, l.machine_id, l.type, l.edition,
           l.activated_at, l.expires_at, l.is_active,
           l.customer_name, l.customer_phone, l.customer_email, l.notes, l.created_at, l.installments_paid,
           i.hostname, i.nickname, i.last_seen_at
    FROM licenses l
    LEFT JOIN installations i ON i.machine_id = l.machine_id
    ORDER BY l.created_at DESC
  `

  const licenses = rows.map(({ key_preview, key_plain, ...rest }) => ({
    ...rest,
    // Masked only for a key whose POS has not checked in since D36.
    key: key_plain ?? displayKeyForLicense({ key: rest.key, key_preview }),
  }))

  return ok({ licenses })
}
