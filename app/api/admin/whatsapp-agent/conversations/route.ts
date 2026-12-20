import { NextRequest } from 'next/server'
import { getActor } from '@/lib/auth.ts'
import {
  CONVERSATION_FILTERS,
  listConversations,
  type ConversationListFilter,
} from '@/lib/db/whatsapp-agent.ts'
import { ok, unauthorized, preflight } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Conversations list with the last message preview and awaiting-reply state. */
export async function GET(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const params = req.nextUrl.searchParams
  const rawFilter = params.get('filter') ?? 'all'
  const filter: ConversationListFilter = (CONVERSATION_FILTERS as readonly string[]).includes(rawFilter)
    ? (rawFilter as ConversationListFilter)
    : 'all'
  const query = (params.get('q') ?? '').trim().slice(0, 100)
  const rawLimit = Number(params.get('limit') ?? 50)
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 50
  const rawOffset = Number(params.get('offset') ?? 0)
  const offset = Number.isInteger(rawOffset) && rawOffset > 0 ? rawOffset : 0

  const conversations = await listConversations({ filter, query, limit, offset })
  return ok({ conversations, filter, query })
}
