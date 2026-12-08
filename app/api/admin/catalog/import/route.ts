import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { importRows, type CatalogItem, type ImportIssue } from '@/lib/catalog/price-import.ts'
import { fetchPriceRows, readSheetsConfig } from '@/lib/catalog/sheets.ts'
import { commitImport, previewImport } from '@/lib/db/catalog-import.ts'
import type { ImportPlan } from '@/lib/catalog/import-plan.ts'
import { toDbNumeric } from '@/lib/money.ts'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Money leaves as NUMERIC text: JSON has no exact number for it. */
function answer(items: CatalogItem[], issues: ImportIssue[], plan: ImportPlan, runId: string | null) {
  return ok({
    dryRun: runId === null,
    runId,
    items: items.map(({ priceCents, ...item }) => ({ ...item, price: toDbNumeric(priceCents) })),
    issues,
    changes: {
      added: plan.added.map((item) => item.code),
      priceChanged: plan.priceChanges.map(({ item, oldCents }) => ({
        code: item.code,
        from: toDbNumeric(oldCents),
        to: toDbNumeric(item.priceCents),
      })),
      detailsChanged: plan.detailChanges.map(({ item }) => item.code),
      unchanged: plan.unchanged,
      notInSheet: plan.notInSheet,
    },
  })
}

/**
 * Imports the price sheet. A dry run unless the body is `{ "commit": true }`.
 * A commit reads the sheet again, so it stores what the sheet says at that moment.
 */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const body = (await req.json().catch(() => null)) as { commit?: unknown } | null
  const commit = body?.commit === true

  const config = readSheetsConfig(process.env)
  if (!config.ok) return fail(config.reason, 500)
  const sheet = await fetchPriceRows(config.config, { fetch, now: new Date() })
  if (!sheet.ok) return fail(sheet.reason, 502)

  const parsed = importRows(sheet.rows, sheet.features)
  const issues = [...sheet.issues, ...parsed.issues]
  if (commit && parsed.items.length === 0) {
    return fail('The sheet gave no items, so nothing was imported. Run a dry run to see why.', 409)
  }

  try {
    const client = await getPool().connect()
    try {
      if (!commit) return answer(parsed.items, issues, await previewImport(client, parsed.items), null)

      const { runId, plan } = await commitImport(client, parsed.items, issues)
      await logAdminAction(
        actor.id,
        'catalog_import',
        runId,
        { added: plan.added.length, prices_changed: plan.priceChanges.length, issues: issues.length },
        clientIp(req.headers)
      )
      return answer(parsed.items, issues, plan, runId)
    } finally {
      client.release()
    }
  } catch (e) {
    // Only the code: a database message can hold SQL or the database host.
    console.error('[catalog] import failed:', (e as { code?: string }).code ?? 'unknown')
    return fail('Catalog import failed', 500)
  }
}
