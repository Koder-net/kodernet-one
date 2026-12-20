import { NextRequest } from 'next/server'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { ackAlert } from '@/lib/db/whatsapp-agent.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Acknowledges an alert so it leaves the open list. Safe to call twice. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const result = await ackAlert(id, actor.id)
  if (!result.ok) return fail(result.reason, result.status)

  await logAdminAction(actor.id, 'whatsapp_agent_ack_alert', id, null, clientIp(req.headers))
  return ok({ success: true })
}
