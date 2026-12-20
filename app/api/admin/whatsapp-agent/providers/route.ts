import { NextRequest } from 'next/server'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { mayConfigureAgent } from '@/lib/whatsapp-agent/access.ts'
import { agentSecretConfigured, encryptAgentSecret, keyHint } from '@/lib/whatsapp-agent/crypto.ts'
import { parseProviderInput, PROVIDER_PRESETS, toPublicProvider } from '@/lib/whatsapp-agent/providers.ts'
import { insertProvider, listProviderRows } from '@/lib/db/whatsapp-agent.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Provider settings without the encrypted or plain API keys. */
export async function GET(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const rows = await listProviderRows()
  return ok({
    providers: rows.map((row) => toPublicProvider(row)),
    presets: PROVIDER_PRESETS,
    secret_configured: agentSecretConfigured(),
    can_configure: mayConfigureAgent(actor),
  })
}

/** Adds an AI provider. The API key is encrypted with WHATSAPP_AGENT_SECRET before storage. */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  if (!mayConfigureAgent(actor)) return fail('Only owners and admins add AI providers', 403)
  if (!agentSecretConfigured()) {
    return fail('Set WHATSAPP_AGENT_SECRET (at least 32 characters) before adding providers', 500)
  }

  const parsed = parseProviderInput(await req.json().catch(() => null), { requireKey: true })
  if (!parsed.ok) return fail(parsed.reason)
  const input = parsed.provider
  if (input.api_key === null) return fail('The API key is required')

  const saved = await insertProvider({
    name: input.name,
    preset: input.preset,
    base_url: input.base_url,
    model: input.model,
    api_key_ciphertext: encryptAgentSecret(input.api_key),
    api_key_hint: keyHint(input.api_key),
    enabled: input.enabled,
    position: input.position,
    rpm_limit: input.rpm_limit,
    daily_limit: input.daily_limit,
    timeout_ms: input.timeout_ms,
    temperature: input.temperature,
  })
  if (!saved.ok) return fail(saved.reason, saved.status)

  await logAdminAction(
    actor.id,
    'whatsapp_agent_provider_add',
    saved.provider.id,
    { name: input.name, preset: input.preset, model: input.model },
    clientIp(req.headers)
  )
  return ok({ provider: toPublicProvider(saved.provider) }, { status: 201 })
}
