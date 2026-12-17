import { NextRequest, NextResponse } from 'next/server'
import { sql } from '@/lib/db.ts'
import { toScheduledCharges } from '@/lib/db/license-charges.ts'
import {
  alternateLicenseKeyHash,
  canonicalLicenseKey,
  hashLicenseKey,
  normalizeLicenseKey,
  storedKeyRef,
} from '@/lib/keygen.ts'
import { buildLicenceSummary } from '@/lib/licensing/issue.ts'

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
  if (type === '1year_free') return new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
  return null // lifetime: never expires
}

async function buildAdditiveFields(
  license: Record<string, unknown>,
  machineId: string,
  plainKey: string,
  wantsExtended: boolean,
): Promise<Record<string, unknown>> {
  if (!wantsExtended) return {}
  const chargeRows =
    typeof license.id === 'number'
      ? await sql<{ id: string; due_at: string; paid_at: string | null }>`
          SELECT id, due_at, paid_at FROM license_charges WHERE license_id = ${license.id} ORDER BY due_at ASC
        `
      : []
  const [inst] = await sql<{ is_locked: boolean; lock_reason: string | null }>`
    SELECT is_locked, lock_reason FROM installations WHERE machine_id = ${machineId} LIMIT 1
  `
  const summary = buildLicenceSummary({
    license: {
      id: typeof license.id === 'number' ? license.id : undefined,
      key: String(license.key ?? ''),
      key_hash: typeof license.key_hash === 'string' ? license.key_hash : null,
      type: license.type,
      edition: license.edition,
    },
    machineId,
    plainKey,
    charges: toScheduledCharges(chargeRows),
    installLocked: inst?.is_locked ?? false,
    installLockReason: inst?.lock_reason ?? null,
    now: new Date(),
    env: process.env,
  })
  return {
    edition: summary.edition,
    features: summary.features,
    locked: summary.effectiveLocked,
    lock_reason: summary.effectiveLockReason,
    locked_capabilities: summary.lockedCapabilities,
    schedule: summary.schedule,
    token: summary.token,
  }
}

export async function POST(req: NextRequest) {
  let key: string, machine_id: string, legacy_machine_id: string | undefined, include_token: unknown
  try {
    ;({ key, machine_id, legacy_machine_id, include_token } = await req.json())
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400, headers: CORS })
  }

  if (!key || !machine_id) {
    return NextResponse.json({ error: 'key and machine_id are required' }, { status: 400, headers: CORS })
  }

  const normalized = normalizeLicenseKey(key)
  const keyHash = hashLicenseKey(normalized)
  const altKeyHash = alternateLicenseKeyHash(normalized)
  const canonicalKey = canonicalLicenseKey(normalized)

  const rows = await sql`
    SELECT * FROM licenses
    WHERE key_hash = ${keyHash}
       OR key_hash = ${altKeyHash}
       OR key = ${normalized}
    LIMIT 1
  `

  if (rows.length === 0) {
    return NextResponse.json({ error: 'Invalid license key' }, { status: 404, headers: CORS })
  }

  const license = rows[0]

  // D36: keys made before the full key was stored are filled in when their POS sends them.
  if (license.key_plain === null && license.key_hash === hashLicenseKey(canonicalKey)) {
    try {
      await sql`UPDATE licenses SET key_plain = ${canonicalKey} WHERE id = ${license.id}`
    } catch { /* display only: never fail the POS over it */ }
  }

  if (!license.is_active) {
    return NextResponse.json({ error: 'This license key has been deactivated' }, { status: 403, headers: CORS })
  }

  const wantsExtended = license.edition !== undefined || include_token === true

  // Reinstall on same machine — return existing expiry
  if (license.machine_id === machine_id) {
    const extra = await buildAdditiveFields(license, machine_id, canonicalKey, wantsExtended)
    return NextResponse.json({
      success: true,
      message: 'Already activated on this machine',
      type: license.type,
      expires_at: license.expires_at ?? null,
      ...extra,
    }, { headers: CORS })
  }

  // Same machine, but it's still bound to the pre-migration MAC-based
  // fingerprint — rebind to the new stable ID instead of treating this as a
  // different computer.
  if (legacy_machine_id && license.machine_id === legacy_machine_id) {
    await sql`UPDATE licenses SET machine_id = ${machine_id} WHERE key = ${license.key} AND machine_id = ${legacy_machine_id}`
    const extra = await buildAdditiveFields(license, machine_id, canonicalKey, wantsExtended)
    return NextResponse.json({
      success: true,
      message: 'Already activated on this machine',
      type: license.type,
      expires_at: license.expires_at ?? null,
      ...extra,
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

  const resolvedHash = (license.key_hash as string | null) ?? (altKeyHash ?? keyHash)
  const storedRef = storedKeyRef(resolvedHash)

  // Link this machine's installation record to the license without persisting plaintext keys.
  await sql`
    UPDATE installations
    SET license_key = ${storedRef}, license_key_hash = ${resolvedHash}
    WHERE machine_id = ${machine_id}
  `

  const extra = await buildAdditiveFields(license, machine_id, canonicalKey, wantsExtended)

  return NextResponse.json({
    success: true,
    message: 'License activated successfully',
    type: license.type,
    expires_at: expires_at?.toISOString() ?? null,
    ...extra,
  }, { headers: CORS })
}
