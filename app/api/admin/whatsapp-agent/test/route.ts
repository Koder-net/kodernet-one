import { NextRequest } from 'next/server'
import { getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { getPool } from '@/lib/db.ts'
import { mayConfigureAgent } from '@/lib/whatsapp-agent/access.ts'
import { parseTestInput } from '@/lib/whatsapp-agent/admin-input.ts'
import { loadRouterProviders } from '@/lib/whatsapp-agent/providers-db.ts'
import { generateWithFallback } from '@/lib/whatsapp-agent/router.ts'
import { defaultSettings, readSettingsJson } from '@/lib/whatsapp-agent/settings.ts'
import type { CustomerProfile } from '@/lib/whatsapp-agent/types.ts'
import { loadAgentCatalog, readAgentSettingsRow, recordAgentUsage } from '@/lib/db/whatsapp-agent.ts'
import { ok, fail, unauthorized, preflight, clientIp } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

const TEST_PROFILE: CustomerProfile = {
  push_name: null,
  business_type: null,
  shop_name: null,
  district: null,
  lead_status: 'new',
  lead_summary: '',
  language: null,
}

/**
 * Tests a customer message against the draft settings and approved catalog
 * without sending anything on WhatsApp or creating a contact.
 */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()
  if (!mayConfigureAgent(actor)) return fail('Only owners and admins test the WhatsApp agent', 403)

  const parsed = parseTestInput(await req.json().catch(() => null))
  if (!parsed.ok) return fail(parsed.reason)

  const row = await readAgentSettingsRow()
  const draft = readSettingsJson(row?.draft)
  const published = readSettingsJson(row?.published)
  const settings = draft.ok ? draft.value : published.ok ? published.value : defaultSettings()

  const catalog = await loadAgentCatalog()
  if (catalog.items.length === 0 || catalog.approvedPriceKeys.length === 0) {
    return fail('The approved catalog is empty. Import the price sheet in Catalog first.', 409)
  }

  const query = async (text: string, values?: unknown[]): Promise<{ rows: unknown[] }> => {
    const res = await getPool().query(text, values)
    return { rows: res.rows }
  }
  let providers = await loadRouterProviders(query)
  if (parsed.value.providerId !== null) {
    providers = providers.filter((provider) => provider.id === parsed.value.providerId)
    if (providers.length === 0) return fail('No enabled AI provider with that id was found', 404)
  }
  if (providers.length === 0) {
    return fail('Add and enable at least one AI provider before testing', 409)
  }

  const result = await generateWithFallback(
    providers,
    {
      settings,
      catalog,
      profile: TEST_PROFILE,
      history: [],
      incoming: parsed.value.message,
    },
    {
      onResult: async (attempt) => {
        try {
          await recordAgentUsage({
            provider_id: attempt.provider_id,
            provider_name: attempt.provider_name,
            model: attempt.model,
            purpose: 'test',
            ok: attempt.ok,
            latency_ms: attempt.latency_ms,
            prompt_tokens: attempt.prompt_tokens,
            completion_tokens: attempt.completion_tokens,
            guardrail: attempt.guardrail || null,
            error: attempt.ok ? null : attempt.error || attempt.outcome,
          })
        } catch {
          // Recording must not break the test answer.
        }
      },
    }
  )

  await logAdminAction(
    actor.id,
    'whatsapp_agent_test_reply',
    result.ok ? result.provider.id : null,
    { ok: result.ok, attempts: result.attempts.length },
    clientIp(req.headers)
  )

  const attempts = result.attempts.map((attempt) => ({
    provider_id: attempt.provider_id,
    provider_name: attempt.provider_name,
    model: attempt.model,
    ok: attempt.ok,
    outcome: attempt.outcome,
    error: attempt.error,
    guardrail: attempt.guardrail,
    latency_ms: attempt.latency_ms,
  }))

  if (!result.ok) {
    return ok({
      ok: false as const,
      reason: result.reason,
      attempts,
    })
  }

  return ok({
    ok: true as const,
    provider: { id: result.provider.id, name: result.provider.name, model: result.provider.model },
    latency_ms: result.latency_ms,
    reply: result.output.reply,
    language: result.output.language,
    handoff: result.output.handoff,
    handoff_reason: result.output.handoff_reason,
    hot_lead: result.output.hot_lead,
    hot_reason: result.output.hot_reason,
    lead: result.output.lead,
    attempts,
  })
}
