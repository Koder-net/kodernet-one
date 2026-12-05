import { NextRequest } from 'next/server'
import { sql } from '@/lib/db.ts'
import { isAuthorized } from '@/lib/auth.ts'
import { ok, unauthorized, preflight } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/**
 * The stored catalog: items, price history and the last import run.
 * `?item=<id>` gives all history of one item, otherwise the latest changes.
 * Prices stay NUMERIC strings, as the database returns them.
 */
export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) return unauthorized()

  const itemId = req.nextUrl.searchParams.get('item')

  const history = itemId
    ? await sql`
        SELECT h.id, h.item_id, i.name, h.old_price, h.new_price, h.changed_at
        FROM catalog_price_history h
        JOIN catalog_items i ON i.id = h.item_id
        WHERE h.item_id = ${itemId}
        ORDER BY h.changed_at DESC
      `
    : await sql`
        SELECT h.id, h.item_id, i.name, h.old_price, h.new_price, h.changed_at
        FROM catalog_price_history h
        JOIN catalog_items i ON i.id = h.item_id
        ORDER BY h.changed_at DESC, i.name
        LIMIT 50
      `
  if (itemId) return ok({ history })

  const items = await sql`
    SELECT id, code, kind, name, item_condition, description, price, updated_at
    FROM catalog_items
    ORDER BY kind DESC, name
  `
  const [lastRun] = await sql`
    SELECT id, items_seen, items_added, prices_changed, issues, created_at
    FROM catalog_import_runs
    ORDER BY created_at DESC
    LIMIT 1
  `

  return ok({ items, history, lastRun: lastRun ?? null })
}
