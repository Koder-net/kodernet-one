import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor, isAuthorized } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parseQuotationDraft } from '@/lib/sales/quotation.ts'
import { createQuotation, getQuotationDetail, listQuotations } from '@/lib/db/quotations.ts'
import { clientIp, fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Recent quotations with QT1-computed totals. Amounts are NUMERIC strings. */
export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) return unauthorized()

  const quotations = await listQuotations(getPool())
  return ok({ quotations })
}

/** Creates a draft quotation or issues one immediately (snapshots catalog prices). */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const parsed = parseQuotationDraft(await req.json().catch(() => null))
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const result = await createQuotation(client, parsed.value, actor.id)
    if (!result.ok) return fail(result.reason, result.status)

    const action = parsed.value.issueNow ? 'quotation_issue' : 'quotation_draft_create'
    await logAdminAction(
      actor.id,
      action,
      result.id,
      { status: parsed.value.issueNow ? 'issued' : 'draft', lineCount: parsed.value.lines.length },
      clientIp(req.headers)
    )

    const quotation = await getQuotationDetail(client, result.id)
    return ok({ success: true, id: result.id, quotation }, { status: 201 })
  } finally {
    client.release()
  }
}
