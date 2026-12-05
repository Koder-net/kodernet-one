import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor, isAuthorized } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { asRecord } from '@/lib/input.ts'
import { isQuotationStatus, parseQuotationDraft } from '@/lib/sales/quotation.ts'
import {
  changeQuotationStatus,
  getQuotationDetail,
  updateDraftQuotation,
} from '@/lib/db/quotations.ts'
import { clientIp, fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Loads a quotation and its snapshotted lines. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAuthorized(req))) return unauthorized()
  const { id } = await ctx.params
  const quotation = await getQuotationDetail(getPool(), id)
  if (!quotation) return fail('Quotation not found', 404)
  return ok({ quotation })
}

/** Updates a draft quotation (non-drafts return 409) or transitions quotation status. */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const rawBody = await req.json().catch(() => null)
  const record = asRecord(rawBody)

  const client = await getPool().connect()
  try {
    if ('status' in record && !('lines' in record)) {
      if (!isQuotationStatus(record.status)) {
        return fail('Invalid quotation status', 400)
      }
      const nextStatus = record.status
      const changed = await changeQuotationStatus(client, id, nextStatus)
      if (!changed.ok) return fail(changed.reason, changed.status)

      await logAdminAction(
        actor.id,
        'quotation_status_change',
        id,
        { status: nextStatus },
        clientIp(req.headers)
      )
      const quotation = await getQuotationDetail(client, id)
      return ok({ success: true, quotation })
    }

    const parsed = parseQuotationDraft(rawBody)
    if (!parsed.ok) return fail(parsed.reason)

    const updated = await updateDraftQuotation(client, id, parsed.value)
    if (!updated.ok) return fail(updated.reason, updated.status)

    const action = parsed.value.issueNow ? 'quotation_issue' : 'quotation_draft_update'
    await logAdminAction(
      actor.id,
      action,
      id,
      { status: parsed.value.issueNow ? 'issued' : 'draft', lineCount: parsed.value.lines.length },
      clientIp(req.headers)
    )
    const quotation = await getQuotationDetail(client, id)
    return ok({ success: true, quotation })
  } finally {
    client.release()
  }
}
