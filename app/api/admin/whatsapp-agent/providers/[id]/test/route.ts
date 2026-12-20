import { NextRequest } from 'next/server'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { mayConfigureAgent } from '@/lib/whatsapp-agent/access.ts'
import { decryptAgentSecret } from '@/lib/whatsapp-agent/crypto.ts'
import { chatCompletion } from '@/lib/whatsapp-agent/llm.ts'
import { getProviderRow, recordAgentUsage } from '@/lib/db/whatsapp-agent.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Sends one tiny request to the provider to check its key, endpoint and model. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  if (!mayConfigureAgent(actor)) return fail('Only owners and admins test AI providers', 403)

  const { id } = await ctx.params
  const row = await getProviderRow(id)
  if (!row) return fail('There is no such provider', 404)
  if (!row.api_key_ciphertext) {
    return fail('Add an API key for this provider before testing it', 409)
  }

  let apiKey = ''
  try {
    apiKey = decryptAgentSecret(row.api_key_ciphertext)
  } catch {
    return fail('Could not decrypt the stored API key. Check WHATSAPP_AGENT_SECRET.', 409)
  }

  const result = await chatCompletion({
    baseUrl: row.base_url,
    apiKey,
    model: row.model,
    messages: [
      { role: 'system', content: 'You are a connectivity check. Reply with the single word OK.' },
      { role: 'user', content: 'ping' },
    ],
    temperature: 0,
    timeoutMs: Number(row.timeout_ms),
    maxTokens: 16,
  })

  await recordAgentUsage({
    provider_id: row.id,
    provider_name: row.name,
    model: row.model,
    purpose: 'provider_test',
    ok: result.ok,
    latency_ms: result.latencyMs,
    prompt_tokens: result.ok ? result.promptTokens : null,
    completion_tokens: result.ok ? result.completionTokens : null,
    guardrail: result.ok
      ? null
      : result.httpStatus === 429
        ? 'provider_rate_limited'
        : result.code === 'timeout'
          ? 'timeout'
          : result.httpStatus === 401 || result.httpStatus === 403
            ? 'auth_error'
            : null,
    error: result.ok ? null : result.error.slice(0, 300),
  })

  await logAdminAction(
    actor.id,
    'whatsapp_agent_provider_test',
    id,
    { ok: result.ok, latency_ms: result.latencyMs },
    clientIp(req.headers)
  )

  return ok({
    ok: result.ok,
    latency_ms: result.latencyMs,
    model: row.model,
    preview: result.ok ? result.content.slice(0, 200) : null,
    error: result.ok ? null : result.error.slice(0, 300),
  })
}
