import { NextRequest } from 'next/server'
import { getPool, sql } from '@/lib/db.ts'
import { getActor, isAuthorized } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parseSupplierPrice } from '@/lib/hardware/supplier-price.ts'
import { recordSupplierPrice } from '@/lib/db/supplier-prices.ts'
import { toDbNumeric } from '@/lib/money.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Price history of one item (`?item=<id>`), oldest date first, for every supplier. */
export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) return unauthorized()

  const itemId = req.nextUrl.searchParams.get('item')
  if (!itemId) return fail('Name the item: ?item=<id>')

  // The date as text: the driver would shift a DATE into the server's time zone.
  const history = await sql`
    SELECT p.id, p.supplier_id, s.name AS supplier, p.price, p.priced_on::text AS priced_on, p.created_at
    FROM supplier_prices p
    JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.item_id = ${itemId}
    ORDER BY p.priced_on, p.created_at
  `
  return ok({ history })
}

export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const parsed = parseSupplierPrice(await req.json().catch(() => null), new Date())
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const result = await recordSupplierPrice(client, parsed.value, actor.id)
    if (!result.ok) return fail(result.reason, 404)
    if (result.added) {
      const { supplierId, itemId, priceCents, pricedOn } = parsed.value
      await logAdminAction(
        actor.id,
        'supplier_price_add',
        itemId,
        { supplier_id: supplierId, price: toDbNumeric(priceCents), priced_on: pricedOn },
        clientIp(req.headers)
      )
    }
    return ok({ success: true, added: result.added }, { status: result.added ? 201 : 200 })
  } finally {
    client.release()
  }
}
