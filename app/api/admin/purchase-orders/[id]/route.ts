import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor, isAuthorized } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { asRecord } from '@/lib/input.ts'
import { cancelPurchaseOrder, getPurchaseOrderDetail } from '@/lib/db/purchase-orders.ts'
import { clientIp, fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Fetches one purchase order with lines and FIFO receipt batches. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAuthorized(req))) return unauthorized()
  const { id } = await ctx.params
  const detail = await getPurchaseOrderDetail(getPool(), id)
  if (!detail) return fail('Purchase order not found', 404)
  return ok(detail)
}

/** Cancels an open purchase order before any receipt is recorded. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const body = asRecord(await req.json().catch(() => null))
  if (body.action !== 'cancel') {
    return fail('Unsupported action; only "cancel" is valid', 400)
  }

  const client = await getPool().connect()
  try {
    const res = await cancelPurchaseOrder(client, id)
    if (!res.ok) return fail(res.reason, res.status)

    await logAdminAction(actor.id, 'purchase_order_cancel', id, { action: 'cancel' }, clientIp(req.headers))
    const detail = await getPurchaseOrderDetail(client, id)
    return ok({ success: true, ...detail })
  } finally {
    client.release()
  }
}
