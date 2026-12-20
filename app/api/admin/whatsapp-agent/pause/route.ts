import { NextRequest } from 'next/server'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { mayConfigureAgent } from '@/lib/whatsapp-agent/access.ts'
import { parsePauseInput } from '@/lib/whatsapp-agent/admin-input.ts'
import { setAgentPaused } from '@/lib/db/whatsapp-agent.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Pauses or resumes the bot. Pausing cancels queued bot replies; staff replies still send. */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  if (!mayConfigureAgent(actor)) return fail('Only owners and admins pause or resume the WhatsApp agent', 403)

  const parsed = parsePauseInput(await req.json().catch(() => null))
  if (!parsed.ok) return fail(parsed.reason)

  const result = await setAgentPaused(parsed.value.paused, parsed.value.reason)
  await logAdminAction(
    actor.id,
    parsed.value.paused ? 'whatsapp_agent_pause' : 'whatsapp_agent_resume',
    'default',
    { paused: parsed.value.paused },
    clientIp(req.headers)
  )
  return ok(result)
}
