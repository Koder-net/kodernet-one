import { NextRequest } from 'next/server'
import { getActor } from '@/lib/auth.ts'
import { readSheetsConfig } from '@/lib/catalog/sheets.ts'
import { mayConfigureAgent } from '@/lib/whatsapp-agent/access.ts'
import { listFaqEntries } from '@/lib/db/whatsapp-agent.ts'
import { ok, unauthorized, preflight } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Approved FAQ / sales facts stored for the agent, plus sheet configuration state. */
export async function GET(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const entries = await listFaqEntries()
  return ok({
    entries,
    sheets_configured: readSheetsConfig(process.env).ok,
    can_configure: mayConfigureAgent(actor),
  })
}
