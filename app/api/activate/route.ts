import { NextRequest, NextResponse } from 'next/server'
import { sql } from '@/lib/db.ts'
import { hashLicenseKey, normalizeLicenseKey, storedKeyRef } from '@/lib/keygen.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-admin-secret',
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS })
}

const PLAN_TOTAL: Record<string, number> = { '6month': 6, '1year': 12 }

function computeExpiresAt(type: string): Date | null {
  // Installment plans: first 30-day window starts at activation
  if (type === '6month' || type === '1year') return new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
  return null // lifetime: never expires
}

export async function POST(req: NextRequest) {
  let key: string, machine_id: string, legacy_machine_id: string | undefined
  try {
    ;({ key, machine_id, legacy_machine_id } = await req.json())
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400, headers: CORS })
  }

  if (!key || !machine_id) {
    return NextResponse.json({ error: 'key and machine_id are required' }, { status: 400, headers: CORS })
  }

  const normalized = normalizeLicenseKey(key)
  const keyHash = hashLicenseKey(normalized)

  const rows = await sql`
    SELECT * FROM licenses
    WHERE key_hash = ${keyHash} OR key = ${normalized}
    LIMIT 1
  `

  if (rows.length === 0) {
    return NextResponse.json({ error: 'Invalid license key' }, { status: 404, headers: CORS })
  }

  const license = rows[0]

  if (!license.is_active) {
    return NextResponse.json({ error: 'This license key has been deactivated' }, { status: 403, headers: CORS })
  }

  // Reinstall on same machine — return existing expiry
  if (license.machine_id === machine_id) {
    return NextResponse.json({
      success: true,
      message: 'Already activated on this machine',
      type: license.type,
      expires_at: license.expires_at ?? null,
    }, { headers: CORS })
  }

  // Same machine, but it's still bound to the pre-migration MAC-based
  // fingerprint — rebind to the new stable ID instead of treating this as a
  // different computer.
  if (legacy_machine_id && license.machine_id === legacy_machine_id) {
    await sql`UPDATE licenses SET machine_id = ${machine_id} WHERE key = ${license.key} AND machine_id = ${legacy_machine_id}`
    return NextResponse.json({
      success: true,
      message: 'Already activated on this machine',
      type: license.type,
      expires_at: license.expires_at ?? null,
    }, { headers: CORS })
  }

  // Already bound to a different machine
  if (license.machine_id && license.machine_id !== machine_id) {
    return NextResponse.json(
      { error: 'This key is already activated on another computer. Please purchase a new license.' },
      { status: 409, headers: CORS }
    )
  }

  // First activation
  const expires_at = computeExpiresAt(license.type)
  const installments_paid = PLAN_TOTAL[license.type] ? 1 : 0

  await sql`
    UPDATE licenses
    SET machine_id = ${machine_id}, activated_at = NOW(),
        expires_at = ${expires_at}, installments_paid = ${installments_paid}
    WHERE key = ${license.key}
  `

  const storedRef = storedKeyRef(keyHash)
  const resolvedHash = (license.key_hash as string | null) ?? keyHash

  // Link this machine's installation record to the license without persisting plaintext keys.
  await sql`
    UPDATE installations
    SET license_key = ${storedRef}, license_key_hash = ${resolvedHash}
    WHERE machine_id = ${machine_id}
  `

  return NextResponse.json({
    success: true,
    message: 'License activated successfully',
    type: license.type,
    expires_at: expires_at?.toISOString() ?? null,
  }, { headers: CORS })
}
