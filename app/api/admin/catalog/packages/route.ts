import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parseNewPackage } from '@/lib/catalog/packages.ts'
import { createCatalogPackage } from '@/lib/db/catalog-packages.ts'
import { clientIp, fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Creates a custom package (`kind = 'package'`) from existing catalog items. */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const parsed = parseNewPackage(await req.json().catch(() => null))
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const result = await createCatalogPackage(client, parsed.value, actor.id)
    if (!result.ok) return fail(result.reason, result.status)

    await logAdminAction(
      actor.id,
      'catalog_package_create',
      result.id,
      { code: result.code, itemCount: parsed.value.items.length },
      clientIp(req.headers),
    )

    return ok({ success: true, id: result.id, code: result.code }, { status: 201 })
  } finally {
    client.release()
  }
}
