import { NextRequest } from 'next/server'
import { sql } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { NEW_LICENSE_TYPES, parseLicenseEdition } from '@/lib/keygen.ts'
import { auditTargetForLicense, findLicenseByBody } from '@/lib/db/license-lookup.ts'
import { normalizeWhatsAppNumber, validateEmailAddress } from '@/lib/comms/messaging.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  let body: {
    id?: unknown
    key?: unknown
    customer_name?: string
    customer_phone?: string
    customer_email?: string
    notes?: string
    type?: string
    edition?: string
  }
  try {
    body = await req.json()
  } catch {
    return fail('Invalid request body')
  }

  const found = await findLicenseByBody(body)
  if (!found.ok) return fail(found.reason)
  const existing = found.license
  if (!existing) return fail('License not found', 404)

  if (body.type !== undefined) {
    const allowed = existing.type === '6month' ? [...NEW_LICENSE_TYPES, '6month'] : [...NEW_LICENSE_TYPES]
    if (!allowed.includes(body.type)) {
      return fail(`type must be one of: ${allowed.join(', ')}`)
    }
  }

  let edition = existing.edition ?? 'pro_offline'
  if (body.edition !== undefined) {
    const parsedEdition = parseLicenseEdition(body.edition)
    if (!parsedEdition) return fail('edition must be basic, pro_offline, pro_online, or pro_max')
    edition = parsedEdition
  }

  const customer_name = body.customer_name !== undefined ? body.customer_name || null : existing.customer_name
  const notes = body.notes !== undefined ? body.notes || null : existing.notes
  const type = body.type ?? existing.type

  let customer_phone = existing.customer_phone
  if (body.customer_phone !== undefined) {
    const raw = typeof body.customer_phone === 'string' ? body.customer_phone.trim() : ''
    if (!raw) {
      customer_phone = null
    } else {
      const checked = normalizeWhatsAppNumber(raw)
      if (!checked.ok) return fail(checked.reason)
      customer_phone = raw
    }
  }

  let customer_email = existing.customer_email
  if (body.customer_email !== undefined) {
    const raw = typeof body.customer_email === 'string' ? body.customer_email.trim() : ''
    if (!raw) {
      customer_email = null
    } else {
      const checked = validateEmailAddress(raw)
      if (!checked.ok) return fail(checked.reason)
      customer_email = checked.value
    }
  }

  // Switching an activated key to lifetime clears its expiry; switching away
  // from lifetime without a new expiry would strand it, so recompute a window.
  let expires_at = existing.expires_at
  if (type !== existing.type) {
    if (type === 'lifetime') {
      expires_at = null
    } else if (type === '1year_free' && existing.activated_at) {
      // The free year runs from activation, not from the edit.
      expires_at = new Date(new Date(existing.activated_at).getTime() + 365 * 24 * 60 * 60 * 1000).toISOString()
    } else if (existing.activated_at) {
      expires_at = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
    }
  }

  await sql`
    UPDATE licenses
    SET customer_name = ${customer_name}, customer_phone = ${customer_phone}, customer_email = ${customer_email},
        notes = ${notes}, type = ${type}, edition = ${edition}, expires_at = ${expires_at}
    WHERE id = ${existing.id}
  `

  await logAdminAction(
    actor.id,
    'license_update',
    auditTargetForLicense(existing),
    { license_id: existing.id, customer_name, type, edition },
    clientIp(req.headers)
  )
  return ok({ success: true })
}
