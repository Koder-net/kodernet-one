import { NextRequest } from 'next/server'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { parseConversationAction } from '@/lib/whatsapp-agent/admin-input.ts'
import {
  muteConversation,
  returnConversationToBot,
  saveLeadFields,
  sendStaffMessage,
  setLeadStatus,
  takeoverConversation,
  type ContactActionResult,
} from '@/lib/db/whatsapp-agent.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Staff actions on one conversation: reply, takeover, return to bot, mute, lead edits. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const parsed = parseConversationAction(await req.json().catch(() => null))
  if (!parsed.ok) return fail(parsed.reason)
  const input = parsed.value

  // Break-glass is not a staff row, so it is not stored as the assignee.
  const assignee = actor.id === 'break-glass' ? null : actor.id
  let messageId: string | null = null
  let result: ContactActionResult

  if (input.action === 'send') {
    const sent = await sendStaffMessage(id, input.body, assignee)
    if (!sent.ok) return fail(sent.reason, sent.status)
    messageId = sent.messageId
    result = { ok: true }
  } else if (input.action === 'takeover') {
    result = await takeoverConversation(id, assignee)
  } else if (input.action === 'return_to_bot') {
    result = await returnConversationToBot(id)
  } else if (input.action === 'mute') {
    result = await muteConversation(id)
  } else if (input.action === 'set_status') {
    result = await setLeadStatus(id, input.status)
  } else {
    result = await saveLeadFields(id, input.fields)
  }

  if (!result.ok) return fail(result.reason, result.status)

  const auditAction = `whatsapp_agent_${input.action}`
  const detail =
    input.action === 'send'
      ? { chars: input.body.length }
      : input.action === 'set_status'
        ? { status: input.status }
        : input.action === 'save_lead'
          ? { fields: Object.keys(input.fields).filter((key) => input.fields[key as keyof typeof input.fields] !== '') }
          : null
  await logAdminAction(actor.id, auditAction, id, detail, clientIp(req.headers))

  return ok(messageId === null ? { success: true } : { success: true, messageId })
}
