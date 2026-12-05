import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor, isAuthorized } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parseStockIssue } from '@/lib/hardware/stock-ledger.ts'
import { listHardwareStockSummary } from '@/lib/db/purchase-orders.ts'
import { issueStockFifo, listStockMovements } from '@/lib/db/stock-ledger.ts'
import { clientIp, fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Lists hardware stock balances and append-only FIFO movement rows (HW3; D10). */
export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) return unauthorized()
  const itemId = req.nextUrl.searchParams.get('itemId')?.trim() || undefined
  const pool = getPool()
  const [movements, stockSummary] = await Promise.all([
    listStockMovements(pool, itemId),
    listHardwareStockSummary(pool),
  ])
  return ok({ movements, stockSummary })
}

/** Records an outbound hardware movement (`sale` or `adjustment_out`) using FIFO costing. */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const parsed = parseStockIssue(await req.json().catch(() => null), new Date())
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const result = await issueStockFifo(client, parsed.value, actor.id)
    if (!result.ok) return fail(result.reason, result.status)

    await logAdminAction(
      actor.id,
      'stock_movement_issue',
      parsed.value.itemId,
      {
        kind: parsed.value.kind,
        quantity: parsed.value.quantity,
        totalCost: result.totalCost,
        movementCount: result.movementIds.length,
        movedOn: parsed.value.movedOn,
      },
      clientIp(req.headers)
    )
    return ok({ success: true, ...result }, { status: 201 })
  } finally {
    client.release()
  }
}
