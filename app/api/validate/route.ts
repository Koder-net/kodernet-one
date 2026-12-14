import { NextRequest, NextResponse } from 'next/server'
import { sql } from '@/lib/db.ts'
import { toScheduledCharges } from '@/lib/db/license-charges.ts'
import { alternateLicenseKeyHash, canonicalLicenseKey, hashLicenseKey, normalizeLicenseKey } from '@/lib/keygen.ts'
import { buildLicenceSummary } from '@/lib/licensing/issue.ts'
import { serverAddressField } from '@/lib/licensing/server-address.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-admin-secret',
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS })
}

export async function POST(req: NextRequest) {
  let key: string, machine_id: string, legacy_machine_id: string | undefined, include_token: unknown
  try {
    ;({ key, machine_id, legacy_machine_id, include_token } = await req.json())
  } catch {
    return NextResponse.json({ valid: false, error: 'Invalid request body' }, { status: 400, headers: CORS })
  }

  if (!key || !machine_id) {
    return NextResponse.json({ valid: false, error: 'key and machine_id are required' }, { status: 400, headers: CORS })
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

  // Every answer carries the address, so even a POS whose licence is expired or
  // refused still learns where to call next time (D33).
  const address = serverAddressField(process.env)

  if (rows.length === 0) {
    return NextResponse.json({ valid: false, error: 'Invalid license key', ...address }, { headers: CORS })
  }

  const license = rows[0]

  // D36: keys made before the full key was stored are filled in when their POS sends them.
  if (license.key_plain === null && license.key_hash === hashLicenseKey(canonicalKey)) {
    try {
      await sql`UPDATE licenses SET key_plain = ${canonicalKey} WHERE id = ${license.id}`
    } catch { /* display only: never fail the POS over it */ }
  }

  if (!license.is_active) {
    return NextResponse.json({ valid: false, error: 'License has been deactivated', ...address }, { headers: CORS })
  }

  if (license.machine_id !== machine_id) {
    // The client's machine fingerprint changed (e.g. it was upgraded from the
    // old MAC-address-based fingerprint to a stable OS-level ID). If the
    // license is still bound to the previous fingerprint this app instance
    // reports, it's the same physical machine — rebind transparently instead
    // of locking the user out.
    if (legacy_machine_id && license.machine_id === legacy_machine_id) {
      await sql`UPDATE licenses SET machine_id = ${machine_id} WHERE key = ${license.key} AND machine_id = ${legacy_machine_id}`
      license.machine_id = machine_id
    } else {
      return NextResponse.json({ valid: false, error: 'License is registered to a different machine', ...address }, { headers: CORS })
    }
  }

  const wantsExtended = license.edition !== undefined || include_token === true
  const chargeRows =
    wantsExtended && typeof license.id === 'number'
      ? await sql<{ id: string; due_at: string; paid_at: string | null }>`
          SELECT id, due_at, paid_at FROM license_charges WHERE license_id = ${license.id} ORDER BY due_at ASC
        `
      : []

  // Subscription expired
  if (license.expires_at && new Date(license.expires_at) < new Date()) {
    const expiredExtra = wantsExtended
      ? (() => {
          const summary = buildLicenceSummary({
            license: {
              id: typeof license.id === 'number' ? license.id : undefined,
              key: String(license.key ?? ''),
              key_hash: typeof license.key_hash === 'string' ? license.key_hash : null,
              type: license.type,
              edition: license.edition,
            },
            machineId: machine_id,
            plainKey: canonicalKey,
            charges: toScheduledCharges(chargeRows),
            installLocked: true,
            installLockReason: 'License expired',
            now: new Date(),
            env: process.env,
          })
          return {
            edition: summary.edition,
            features: summary.features,
            locked: true,
            locked_capabilities: summary.lockedCapabilities,
            schedule: summary.schedule,
          }
        })()
      : {}

    return NextResponse.json({
      valid: false,
      expired: true,
      type: license.type,
      expires_at: license.expires_at,
      ...expiredExtra,
      ...address,
    }, { headers: CORS })
  }

  // Remote kill-switch. Reported alongside a *valid* license so the client
  // keeps its key and simply shows the lock screen — unlocking restores the
  // app without the customer having to re-enter anything.
  const [inst] = await sql<{ is_locked: boolean; lock_reason: string | null }>`
    SELECT is_locked, lock_reason FROM installations WHERE machine_id = ${machine_id} LIMIT 1
  `

  if (!wantsExtended) {
    return NextResponse.json({
      valid: true,
      type: license.type,
      expires_at: license.expires_at ?? null,
      locked: inst?.is_locked ?? false,
      lock_reason: inst?.lock_reason ?? null,
      ...address,
    }, { headers: CORS })
  }

  const summary = buildLicenceSummary({
    license: {
      id: typeof license.id === 'number' ? license.id : undefined,
      key: String(license.key ?? ''),
      key_hash: typeof license.key_hash === 'string' ? license.key_hash : null,
      type: license.type,
      edition: license.edition,
    },
    machineId: machine_id,
    plainKey: canonicalKey,
    charges: toScheduledCharges(chargeRows),
    installLocked: inst?.is_locked ?? false,
    installLockReason: inst?.lock_reason ?? null,
    now: new Date(),
    env: process.env,
  })

  return NextResponse.json({
    valid: true,
    type: license.type,
    expires_at: license.expires_at ?? null,
    locked: summary.effectiveLocked,
    lock_reason: summary.effectiveLockReason,
    edition: summary.edition,
    features: summary.features,
    locked_capabilities: summary.lockedCapabilities,
    schedule: summary.schedule,
    token: summary.token,
    ...address,
  }, { headers: CORS })
}
