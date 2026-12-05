import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor, isAuthorized } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parseNewPurchaseOrder } from '@/lib/hardware/purchase-order.ts'
import {
  createPurchaseOrder,
  getPurchaseOrderDetail,
  listHardwareStockSummary,
  listPurchaseOrders,
} from '@/lib/db/purchase-orders.ts'
import { clientIp, fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Lists recent purchase orders plus current FIFO hardware stock summary (HW2; D10). */
export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) return unauthorized()
  const pool = getPool()
  const [purchaseOrders, stockSummary] = await Promise.all([
    listPurchaseOrders(pool),
    listHardwareStockSummary(pool),
  ])
  return ok({ purchaseOrders, stockSummary })
}

/** Creates an open purchase order for hardware catalog items. */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const parsed = parseNewPurchaseOrder(await req.json().catch(() => null), new Date())
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const result = await createPurchaseOrder(client, parsed.value, actor.id)
    if (!result.ok) return fail(result.reason, result.status)

    await logAdminAction(
      actor.id,
      'purchase_order_create',
      result.id,
      { supplierId: parsed.value.supplierId, lineCount: parsed.value.lines.length, orderedOn: parsed.value.orderedOn },
      clientIp(req.headers)
    )
    const detail = await getPurchaseOrderDetail(client, result.id)
    return ok({ success: true, id: result.id, ...detail }, { status: 201 })
  } finally {
    client.release()
  }
}
