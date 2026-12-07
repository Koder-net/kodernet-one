import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parseNewPackage } from '@/lib/catalog/packages.ts'
import { deleteCatalogPackage, updateCatalogPackage } from '@/lib/db/catalog-packages.ts'
import { clientIp, fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Updates a catalog package bundle and its included items. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const parsed = parseNewPackage(await req.json().catch(() => null))
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const result = await updateCatalogPackage(client, id, parsed.value)
    if (!result.ok) return fail(result.reason, result.status)

    await logAdminAction(
      actor.id,
      'catalog_package_update',
      id,
      { code: result.code, itemCount: parsed.value.items.length },
      clientIp(req.headers),
    )

    return ok({ success: true, id: result.id, code: result.code })
  } finally {
    client.release()
  }
}

/** Deletes a catalog package bundle. */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const client = await getPool().connect()
  try {
    const result = await deleteCatalogPackage(client, id)
    if (!result.ok) return fail(result.reason, result.status)

    await logAdminAction(actor.id, 'catalog_package_delete', id, {}, clientIp(req.headers))
    return ok({ success: true })
  } finally {
    client.release()
  }
}
