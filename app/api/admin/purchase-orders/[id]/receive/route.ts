import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parseGoodsReceipt } from '@/lib/hardware/purchase-order.ts'
import { getPurchaseOrderDetail, receivePurchaseOrder } from '@/lib/db/purchase-orders.ts'
import { clientIp, fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Records a goods receipt for a purchase order, creating FIFO batch layers. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const parsed = parseGoodsReceipt(await req.json().catch(() => null), new Date())
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const result = await receivePurchaseOrder(client, id, parsed.value, actor.id)
    if (!result.ok) return fail(result.reason, result.status)

    await logAdminAction(
      actor.id,
      'goods_receipt_create',
      result.receiptId,
      { poId: id, status: result.status, itemCount: parsed.value.items.length, receivedOn: parsed.value.receivedOn },
      clientIp(req.headers)
    )
    const detail = await getPurchaseOrderDetail(client, id)
    return ok({ success: true, receiptId: result.receiptId, status: result.status, ...detail }, { status: 201 })
  } finally {
    client.release()
  }
}
