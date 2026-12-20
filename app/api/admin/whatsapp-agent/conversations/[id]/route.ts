import { NextRequest } from 'next/server'
import { getActor } from '@/lib/auth.ts'
import { getConversationDetail } from '@/lib/db/whatsapp-agent.ts'
import { ok, fail, unauthorized, preflight } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** One conversation: contact, recent messages and alerts for that chat. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const detail = await getConversationDetail(id)
  if (!detail.contact) return fail('There is no such conversation', 404)
  return ok(detail)
}
