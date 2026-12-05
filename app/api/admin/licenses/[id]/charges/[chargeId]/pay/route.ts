import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parsePayCharge } from '@/lib/sales/license-charges.ts'
import { payLicenseCharge } from '@/lib/db/license-charges.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null
  const n = Number(raw)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

/** Record payment on a licence charge (sets `paid_at` and posts to the selected account per Q15). */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string; chargeId: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  const { id: rawId, chargeId } = await ctx.params
  const licenseId = parseId(rawId)
  if (licenseId === null) return fail('Invalid license id')

  const parsed = parsePayCharge(await req.json().catch(() => null), new Date())
  if (!parsed.ok) return fail(parsed.reason)
  if (!parsed.value.accountId) return fail('Select an account to deposit this payment into')

  const client = await getPool().connect()
  try {
    const result = await payLicenseCharge(client, licenseId, chargeId, parsed.value, actor.id)
    if (!result.ok) return fail(result.reason, result.status)
    await logAdminAction(
      actor.id,
      'license_charge_pay',
      String(licenseId),
      { charge_id: chargeId, paid_at: result.paidAt, account_id: parsed.value.accountId },
      clientIp(req.headers),
    )
    return ok({ success: true, paidAt: result.paidAt })
  } finally {
    client.release()
  }
}
