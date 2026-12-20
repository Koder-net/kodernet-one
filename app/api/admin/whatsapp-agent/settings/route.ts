import { NextRequest } from 'next/server'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { mayConfigureAgent } from '@/lib/whatsapp-agent/access.ts'
import { parseSettings } from '@/lib/whatsapp-agent/settings.ts'
import { saveDraftSettings } from '@/lib/db/whatsapp-agent.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Saves the draft settings. Nothing changes for customers until the draft is published. */
export async function PUT(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  if (!mayConfigureAgent(actor)) return fail('Only owners and admins change the WhatsApp agent settings', 403)

  const parsed = parseSettings(await req.json().catch(() => null))
  if (!parsed.ok) return fail(parsed.reason)

  const saved = await saveDraftSettings(parsed.value)
  await logAdminAction(actor.id, 'whatsapp_agent_settings_draft', 'default', null, clientIp(req.headers))
  return ok({ draft: saved.draft, updated_at: saved.updated_at })
}
