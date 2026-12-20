import { NextRequest } from 'next/server'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { readSheetsConfig } from '@/lib/catalog/sheets.ts'
import { mayConfigureAgent } from '@/lib/whatsapp-agent/access.ts'
import { fetchFaqSheet } from '@/lib/whatsapp-agent/faq-sheet.ts'
import { commitFaqImport } from '@/lib/db/whatsapp-agent.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/**
 * Imports the FAQ / sales facts tab from the approved Google Sheet.
 * A dry run unless the body is `{ "commit": true }`.
 */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  if (!mayConfigureAgent(actor)) return fail('Only owners and admins import the FAQ', 403)

  const body = (await req.json().catch(() => null)) as { commit?: unknown } | null
  const commit = body?.commit === true

  const config = readSheetsConfig(process.env)
  if (!config.ok) return fail(config.reason, 500)
  const sheet = await fetchFaqSheet(config.config, { fetch, now: new Date() })
  if (!sheet.ok) return fail(sheet.reason, 502)

  if (!commit) {
    return ok({
      dryRun: true,
      tab: sheet.tab,
      rows: sheet.rows,
      issues: sheet.issues,
    })
  }
  if (sheet.rows.length === 0) {
    return fail('The FAQ tab gave no rows, so nothing was imported. Run a dry run to see why.', 409)
  }

  const result = await commitFaqImport(sheet.rows)
  if (!result.ok) return fail(result.reason, 409)

  await logAdminAction(
    actor.id,
    'whatsapp_agent_faq_import',
    sheet.tab,
    { rows: sheet.rows.length, issues: sheet.issues.length, hidden: result.hidden },
    clientIp(req.headers)
  )
  return ok({
    dryRun: false,
    tab: sheet.tab,
    rows: sheet.rows,
    issues: sheet.issues,
    imported: result.imported,
    hidden: result.hidden,
  })
}
