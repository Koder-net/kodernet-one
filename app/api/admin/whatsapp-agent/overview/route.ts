import { NextRequest } from 'next/server'
import { getActor } from '@/lib/auth.ts'
import { agentSecretConfigured } from '@/lib/whatsapp-agent/crypto.ts'
import { mayConfigureAgent } from '@/lib/whatsapp-agent/access.ts'
import { readSettingsJson } from '@/lib/whatsapp-agent/settings.ts'
import { loadAgentOverviewStats, loadWorkerState, readAgentSettingsRow } from '@/lib/db/whatsapp-agent.ts'
import { readSheetsConfig } from '@/lib/catalog/sheets.ts'
import { ok, unauthorized, preflight } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

const HEARTBEAT_FRESH_MS = 90_000

/** A worker that has not written a heartbeat for 90 seconds is shown as offline. */
function isHeartbeatFresh(heartbeatAt: string | null): boolean {
  if (heartbeatAt === null) return false
  const at = new Date(heartbeatAt).getTime()
  return Number.isFinite(at) && Date.now() - at <= HEARTBEAT_FRESH_MS
}

/** Everything the WhatsApp Agent page needs at the top: settings, worker health and counts. */
export async function GET(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const [row, worker, stats] = await Promise.all([
    readAgentSettingsRow(),
    loadWorkerState(),
    loadAgentOverviewStats(),
  ])

  const draft = readSettingsJson(row?.draft)
  const published = readSettingsJson(row?.published)

  return ok({
    settings: {
      draft: draft.ok ? draft.value : null,
      draft_error: draft.ok ? null : draft.reason,
      published: published.ok ? published.value : null,
      published_at: row?.published_at ?? null,
      published_by: row?.published_by ?? null,
      paused: row?.paused === true,
      paused_reason: row?.paused_reason ?? null,
      paused_at: row?.paused_at ?? null,
      updated_at: row?.updated_at ?? null,
    },
    worker,
    worker_online: worker !== null && isHeartbeatFresh(worker.heartbeat_at),
    stats,
    can_configure: mayConfigureAgent(actor),
    secret_configured: agentSecretConfigured(),
    sheets_configured: readSheetsConfig(process.env).ok,
  })
}
