import { NextRequest } from 'next/server'
import { getPool, sql } from '@/lib/db.ts'
import { getActor, isAuthorized } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { scheduleStateAt } from '@/lib/licensing/schedule.ts'
import { parseNewChargeRequest } from '@/lib/sales/license-charges.ts'
import { createLicenseCharges, listLicenseCharges } from '@/lib/db/license-charges.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null
  const n = Number(raw)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

/** List charges for a licence alongside its live L3 warn-then-lock schedule state. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAuthorized(req))) return unauthorized()
  const { id: rawId } = await ctx.params
  const licenseId = parseId(rawId)
  if (licenseId === null) return fail('Invalid license id')

  const [license] = await sql`
    SELECT id, key, type, activated_at, expires_at, customer_name, installments_paid
    FROM licenses WHERE id = ${licenseId} LIMIT 1
  `
  if (!license) return fail('License not found', 404)

  const client = await getPool().connect()
  try {
    const charges = await listLicenseCharges(client, licenseId)
    const schedule = scheduleStateAt(
      charges.map((c) => ({
        id: c.id,
        dueAt: new Date(c.due_at),
        paidAt: c.paid_at ? new Date(c.paid_at) : null,
      })),
      new Date(),
    )
    return ok({
      license,
      charges,
      schedule: {
        status: schedule.status,
        warningAt: schedule.warningAt?.toISOString() ?? null,
        lockAt: schedule.lockAt?.toISOString() ?? null,
        graceDaysRemaining: schedule.graceDaysRemaining,
      },
    })
  } finally {
    client.release()
  }
}

/** Create a 12-month instalment plan or a single yearly/one-time charge on a licence. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  const { id: rawId } = await ctx.params
  const licenseId = parseId(rawId)
  if (licenseId === null) return fail('Invalid license id')

  const parsed = parseNewChargeRequest(await req.json().catch(() => null), new Date())
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const result = await createLicenseCharges(client, licenseId, parsed.value, actor.id)
    if (!result.ok) return fail(result.reason, result.status)
    await logAdminAction(
      actor.id,
      'license_charge_create',
      String(licenseId),
      { mode: parsed.value.mode, created: result.created },
      clientIp(req.headers),
    )
    return ok({ success: true, created: result.created }, { status: 201 })
  } finally {
    client.release()
  }
}
