import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parseCatalogItemInput } from '@/lib/catalog/items.ts'
import { deleteCatalogItem, updateCatalogItem } from '@/lib/db/catalog-items.ts'
import { clientIp, fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Updates an existing software or hardware catalog item. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const parsed = parseCatalogItemInput(await req.json().catch(() => null))
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const result = await updateCatalogItem(client, id, parsed.value)
    if (!result.ok) return fail(result.reason, result.status)

    await logAdminAction(
      actor.id,
      'catalog_item_update',
      id,
      { code: result.code, priceChanged: Boolean(result.priceChanged) },
      clientIp(req.headers),
    )

    return ok({ success: true, id: result.id, code: result.code })
  } finally {
    client.release()
  }
}

/** Deletes an unused catalog item and its price history. */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const client = await getPool().connect()
  try {
    const result = await deleteCatalogItem(client, id)
    if (!result.ok) return fail(result.reason, result.status)

    await logAdminAction(actor.id, 'catalog_item_delete', id, {}, clientIp(req.headers))
    return ok({ success: true })
  } finally {
    client.release()
  }
}
