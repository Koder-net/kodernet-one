import { NextRequest } from 'next/server'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { mayConfigureAgent } from '@/lib/whatsapp-agent/access.ts'
import { parseSettings, readSettingsJson } from '@/lib/whatsapp-agent/settings.ts'
import { publishSettings, readAgentSettingsRow } from '@/lib/db/whatsapp-agent.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Publishes the current draft settings, making them live for the worker. */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  if (!mayConfigureAgent(actor)) return fail('Only owners and admins publish the WhatsApp agent settings', 403)

  const row = await readAgentSettingsRow()
  const draft = readSettingsJson(row?.draft)
  if (!draft.ok) return fail(`The draft settings are not valid: ${draft.reason}`, 409)
  const checked = parseSettings(draft.value)
  if (!checked.ok) return fail(`The draft settings are not valid: ${checked.reason}`, 409)

  const published = await publishSettings(checked.value, actor.id)
  await logAdminAction(actor.id, 'whatsapp_agent_settings_publish', 'default', null, clientIp(req.headers))
  return ok(published)
}
