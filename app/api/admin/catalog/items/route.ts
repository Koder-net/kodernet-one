import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parseCatalogItemInput } from '@/lib/catalog/items.ts'
import { createCatalogItem } from '@/lib/db/catalog-items.ts'
import { clientIp, fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Creates a manual software or hardware catalog item. */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const parsed = parseCatalogItemInput(await req.json().catch(() => null))
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const result = await createCatalogItem(client, parsed.value)
    if (!result.ok) return fail(result.reason, result.status)

    await logAdminAction(
      actor.id,
      'catalog_item_create',
      result.id,
      { code: result.code, kind: parsed.value.kind },
      clientIp(req.headers),
    )

    return ok({ success: true, id: result.id, code: result.code }, { status: 201 })
  } finally {
    client.release()
  }
}
