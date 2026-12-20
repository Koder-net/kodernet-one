import { NextRequest } from 'next/server'
import { getActor } from '@/lib/auth.ts'
import { listAlerts } from '@/lib/db/whatsapp-agent.ts'
import { ok, unauthorized, preflight } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Unacknowledged alerts by default; `?all=1` includes acknowledged ones. */
export async function GET(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const params = req.nextUrl.searchParams
  const all = params.get('all') === '1' || params.get('all') === 'true'
  const rawLimit = Number(params.get('limit') ?? 60)
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 200) : 60

  const result = await listAlerts({ all, limit })
  return ok(result)
}
