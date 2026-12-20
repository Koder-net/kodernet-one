import { NextRequest } from 'next/server'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { mayConfigureAgent } from '@/lib/whatsapp-agent/access.ts'
import { agentSecretConfigured, encryptAgentSecret, keyHint } from '@/lib/whatsapp-agent/crypto.ts'
import { parseProviderInput, toPublicProvider } from '@/lib/whatsapp-agent/providers.ts'
import { deleteProvider, getProviderRow, updateProvider } from '@/lib/db/whatsapp-agent.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Changes a provider. Leave `api_key` empty to keep the stored key. */
export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  if (!mayConfigureAgent(actor)) return fail('Only owners and admins change AI providers', 403)

  const { id } = await ctx.params
  const existing = await getProviderRow(id)
  if (!existing) return fail('There is no such provider', 404)

  const parsed = parseProviderInput(await req.json().catch(() => null), { requireKey: false })
  if (!parsed.ok) return fail(parsed.reason)
  const input = parsed.provider

  let ciphertext = existing.api_key_ciphertext
  let hint = existing.api_key_hint
  const keyChanged = input.api_key !== null
  if (keyChanged) {
    if (!agentSecretConfigured()) {
      return fail('Set WHATSAPP_AGENT_SECRET (at least 32 characters) before changing keys', 500)
    }
    ciphertext = encryptAgentSecret(input.api_key as string)
    hint = keyHint(input.api_key as string)
  }

  const saved = await updateProvider(id, {
    name: input.name,
    preset: input.preset,
    base_url: input.base_url,
    model: input.model,
    api_key_ciphertext: ciphertext,
    api_key_hint: hint,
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
    'whatsapp_agent_provider_update',
    id,
    { name: input.name, enabled: input.enabled, position: input.position, key_changed: keyChanged },
    clientIp(req.headers)
  )
  return ok({ provider: toPublicProvider(saved.provider) })
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  if (!mayConfigureAgent(actor)) return fail('Only owners and admins remove AI providers', 403)

  const { id } = await ctx.params
  const deleted = await deleteProvider(id)
  if (!deleted.ok) return fail('There is no such provider', 404)

  await logAdminAction(
    actor.id,
    'whatsapp_agent_provider_delete',
    id,
    { name: deleted.name },
    clientIp(req.headers)
  )
  return ok({ success: true })
}
