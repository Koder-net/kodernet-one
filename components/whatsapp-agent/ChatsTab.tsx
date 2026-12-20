'use client'

import { useEffect, useState } from 'react'
import { usePolling } from '@/components/hooks'
import {
  ArrowLeft,
  BellOff,
  Bot,
  MessageCircle,
  Pencil,
  Send,
  UserCheck,
} from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Modal,
  OnlineDot,
  RowsLoading,
  SearchInput,
  Segmented,
  Select,
  adminFetch,
} from '@/components/ui'
import { fmtColombo, fmtRelative } from '@/lib/format.ts'
import { LEAD_STATUSES } from '@/lib/whatsapp-agent/types.ts'
import type {
  Conversation,
  ConversationDetail,
  ConversationMessage,
  Overview,
} from './types.ts'

type Filter = 'all' | 'awaiting' | 'hot' | 'human' | 'bot' | 'muted'

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'awaiting', label: 'Awaiting reply' },
  { id: 'hot', label: 'Hot leads' },
  { id: 'human', label: 'With team' },
  { id: 'bot', label: 'With bot' },
  { id: 'muted', label: 'Muted' },
]

export const LEAD_STYLE: Record<string, string> = {
  new: 'bg-info/12 text-info',
  engaged: 'bg-sky/12 text-sky',
  warm: 'bg-warn/12 text-warn',
  hot: 'bg-alert/12 text-alert',
  customer: 'bg-ok/12 text-ok',
  not_interested: 'bg-field text-muted-foreground',
}

export const MODE_STYLE: Record<string, string> = {
  bot: 'bg-accent-soft text-accent',
  human: 'bg-violet/12 text-violet',
  muted: 'bg-field text-muted-foreground',
}

export const MODE_LABEL: Record<string, string> = {
  bot: 'Bot',
  human: 'Team',
  muted: 'Muted',
}

function leadLabel(status: string): string {
  return status.replace(/_/g, ' ')
}

function displayName(c: Pick<Conversation, 'shop_name' | 'push_name' | 'phone' | 'remote_jid'>): string {
  return c.shop_name || c.push_name || c.phone || c.remote_jid
}

function initialsFor(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean).slice(0, 2)
  if (words.length === 0) return '?'
  return words.map((w) => w[0]?.toUpperCase() ?? '').join('')
}

function WorkerStrip({ overview }: { overview: Overview }) {
  const w = overview.worker
  const stats = overview.stats
  return (
    <Card className="p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-sm font-medium">Worker</span>
            {w === null ? (
              <Badge className="bg-field text-muted-foreground">Not connected yet</Badge>
            ) : (
              <OnlineDot online={overview.worker_online} />
            )}
            {w && (
              <span className="text-xs text-muted-foreground">
                heartbeat {fmtRelative(w.heartbeat_at)} · {w.instance_name || 'instance'} · v{w.version}
              </span>
            )}
          </div>
          {w === null ? (
            <p className="max-w-3xl text-xs text-muted-foreground">
              The worker has not checked in. Deploy the worker service with the same database and Evolution API
              settings, then inbound WhatsApp messages will appear here.
            </p>
          ) : (
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
              <span>
                Evolution:{' '}
                <span className={w.evolution_connected === true ? 'text-ok' : w.evolution_connected === false ? 'text-bad' : ''}>
                  {w.evolution_connected === true
                    ? 'Connected'
                    : w.evolution_connected === false
                      ? 'Disconnected'
                      : 'Not checked yet'}
                </span>
              </span>
              <span>
                Last inbound: <span className="text-foreground">{w.last_inbound_at ? fmtRelative(w.last_inbound_at) : 'never'}</span>
              </span>
              <span>
                Last reply: <span className="text-foreground">{w.last_reply_at ? fmtRelative(w.last_reply_at) : 'never'}</span>
              </span>
              {overview.settings.paused && <span className="text-alert">Bot paused</span>}
            </div>
          )}
          {w?.last_error && (
            <p className="max-w-3xl truncate text-xs text-bad" title={w.last_error}>
              Last error: {w.last_error}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs">
          <div>
            <p className="text-muted-foreground">Awaiting reply</p>
            <p className="text-lg font-semibold tabular-nums">{stats.awaiting_reply}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Hot leads</p>
            <p className="text-lg font-semibold tabular-nums text-alert">{stats.hot_leads}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Inbound 24h</p>
            <p className="text-lg font-semibold tabular-nums">{stats.inbound_24h}</p>
          </div>
          <div>
            <p className="text-muted-foreground">Queued sends</p>
            <p className="text-lg font-semibold tabular-nums">{stats.outbox_pending}</p>
          </div>
        </div>
      </div>
    </Card>
  )
}

function MessageBubble({ message }: { message: ConversationMessage }) {
  const out = message.direction === 'out'
  const staff = message.sender === 'staff'
  const bubble = !out
    ? 'bg-card text-foreground shadow-card'
    : staff
      ? 'bg-accent text-on-accent'
      : 'bg-accent-soft text-foreground'
  const who = !out ? 'Customer' : staff ? 'Kodernet team' : message.sender === 'bot' ? 'Bot' : message.sender
  const noteTone = staff ? 'text-on-accent/80' : 'text-warn'
  const metaTone = staff ? 'text-on-accent/75' : 'text-muted-foreground'
  return (
    <div className={`flex ${out ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm sm:max-w-[78%] ${bubble}`}>
        <div className={`mb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] ${metaTone}`}>
          <span className="font-semibold">{who}</span>
          <span>{fmtColombo(message.created_at)}</span>
          {out && message.status !== 'sent' && (
            <span className={message.status === 'failed' ? 'font-semibold text-bad' : 'font-medium'}>
              {message.status}
            </span>
          )}
          {message.kind !== 'text' && <span>· {message.kind}</span>}
        </div>
        <p className="whitespace-pre-wrap break-words">{message.body || `(${message.kind})`}</p>
        {out && message.sender === 'bot' && message.model && (
          <p className={`mt-1 text-[11px] ${metaTone}`}>
            {message.model}
            {message.latency_ms !== null ? ` · ${message.latency_ms} ms` : ''}
          </p>
        )}
        {out && (message.guardrail || message.error) && (
          <p className={`mt-1 text-[11px] ${noteTone}`}>
            {message.guardrail ? `Guardrail: ${message.guardrail}` : ''}
            {message.guardrail && message.error ? ' · ' : ''}
            {message.error ?? ''}
          </p>
        )}
      </div>
    </div>
  )
}

const EMPTY_LEAD = { business_type: '', shop_name: '', district: '', lead_summary: '', notes: '' }

function ConversationPanel({
  contactId,
  onBack,
  onChanged,
  say,
}: {
  contactId: string
  onBack: () => void
  onChanged: () => void
  say: (msg: string) => void
}) {
  const { data, loading, error, reload } = usePolling<ConversationDetail>(
    `/api/admin/whatsapp-agent/conversations/${contactId}`,
    5000,
  )
  const [composer, setComposer] = useState('')
  const [acting, setActing] = useState(false)
  const [leadOpen, setLeadOpen] = useState(false)
  const [lead, setLead] = useState(EMPTY_LEAD)
  const [leadError, setLeadError] = useState('')

  const detail = data && data.contact.id === contactId ? data : null
  const contact = detail?.contact ?? null

  const act = async (body: Record<string, unknown>, okMessage: string): Promise<boolean> => {
    setActing(true)
    try {
      await adminFetch(`/api/admin/whatsapp-agent/conversations/${contactId}/actions`, {
        method: 'POST',
        body: JSON.stringify(body),
      })
      say(okMessage)
      reload()
      onChanged()
      return true
    } catch (e) {
      say(e instanceof Error ? e.message : 'Action failed')
      return false
    } finally {
      setActing(false)
    }
  }

  const send = async () => {
    const ok = await act({ action: 'send', body: composer }, 'Message queued for WhatsApp')
    if (ok) setComposer('')
  }

  const openLead = () => {
    if (!contact) return
    setLead({
      business_type: contact.business_type ?? '',
      shop_name: contact.shop_name ?? '',
      district: contact.district ?? '',
      lead_summary: contact.lead_summary ?? '',
      notes: contact.notes ?? '',
    })
    setLeadError('')
    setLeadOpen(true)
  }

  const saveLead = async () => {
    setLeadError('')
    const ok = await act({ action: 'save_lead', fields: lead }, 'Lead details saved')
    if (ok) setLeadOpen(false)
    else setLeadError('Could not save the lead details')
  }

  if (!detail && loading) {
    return (
      <Card className="p-5">
        <RowsLoading rows={5} label="Loading conversation…" />
      </Card>
    )
  }
  if (!detail && error) {
    return <ErrorState message={error} onRetry={reload} />
  }
  if (!detail || !contact) {
    return (
      <Card className="p-5">
        <EmptyState icon={MessageCircle}>Pick a conversation on the left to read the chat.</EmptyState>
      </Card>
    )
  }

  const name = displayName(contact)
  const locked = acting
  const openAlerts = detail.alerts.filter((a) => a.acknowledged_at === null)

  return (
    <Card className="flex min-w-0 flex-col overflow-hidden">
      <div className="space-y-3 border-b border-border p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to conversations"
            className="grid h-9 w-9 flex-none place-items-center rounded-full text-muted-foreground hover:bg-accent-soft hover:text-foreground xl:hidden"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <span
            aria-hidden="true"
            className="grid h-10 w-10 flex-none place-items-center rounded-full bg-accent-soft text-sm font-semibold text-accent"
          >
            {initialsFor(name)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium text-foreground">{name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[contact.phone ?? contact.remote_jid, contact.business_type, contact.district]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge className={LEAD_STYLE[contact.lead_status] ?? 'bg-field text-muted-foreground'}>
            {leadLabel(contact.lead_status)}
          </Badge>
          <Badge className={MODE_STYLE[contact.bot_mode] ?? 'bg-field text-muted-foreground'}>
            {MODE_LABEL[contact.bot_mode] ?? contact.bot_mode}
          </Badge>
          {contact.language && (
            <Badge className="bg-field text-muted-foreground">{contact.language}</Badge>
          )}
          {contact.assigned_name && (
            <span className="text-xs text-muted-foreground">Assigned to {contact.assigned_name}</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {contact.bot_mode !== 'human' && (
            <Button
              size="sm"
              variant="secondary"
              icon={UserCheck}
              disabled={locked}
              onClick={() => void act({ action: 'takeover' }, 'You have taken over this chat')}
            >
              Take over
            </Button>
          )}
          {contact.bot_mode !== 'bot' && (
            <Button
              size="sm"
              variant="secondary"
              icon={Bot}
              disabled={locked}
              onClick={() => {
                if (contact.bot_mode === 'muted' && !confirm('Return this chat to the bot? The customer will get automatic replies again.')) return
                void act({ action: 'return_to_bot' }, 'The bot is handling this chat again')
              }}
            >
              Return to bot
            </Button>
          )}
          {contact.bot_mode !== 'muted' && (
            <Button
              size="sm"
              variant="ghost"
              icon={BellOff}
              disabled={locked}
              onClick={() => {
                if (!confirm('Mute this chat? The bot will stop replying until the customer sends START or the team returns it to the bot.')) return
                void act({ action: 'mute' }, 'Chat muted')
              }}
            >
              Mute
            </Button>
          )}
          <Button size="sm" variant="ghost" icon={Pencil} disabled={locked} onClick={openLead}>
            Edit lead
          </Button>
          <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
            Status
            <Select
              value={contact.lead_status}
              ariaLabel="Lead status"
              className="h-8 text-xs"
              onChange={(v) => void act({ action: 'set_status', status: v }, 'Lead status updated')}
            >
              {LEAD_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {leadLabel(status)}
                </option>
              ))}
            </Select>
          </label>
        </div>

        {openAlerts.length > 0 && (
          <div className="space-y-1.5 rounded-2xl bg-alert/10 px-3.5 py-2.5 text-xs text-alert ring-1 ring-inset ring-alert/25">
            {openAlerts.slice(0, 3).map((alert) => (
              <p key={alert.id}>
                <span className="font-semibold">{alert.title}</span>
                {alert.detail ? ` — ${alert.detail}` : ''}
              </p>
            ))}
          </div>
        )}

        {(contact.lead_summary || contact.notes) && (
          <div className="space-y-1 rounded-2xl bg-surface px-3.5 py-2.5 text-xs text-muted-foreground">
            {contact.lead_summary && (
              <p>
                <span className="font-medium text-foreground">Summary:</span> {contact.lead_summary}
              </p>
            )}
            {contact.notes && (
              <p className="whitespace-pre-wrap">
                <span className="font-medium text-foreground">Notes:</span> {contact.notes}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="scroll-thin min-h-[240px] max-h-[56vh] flex-1 space-y-2.5 overflow-y-auto bg-surface p-4">
        {detail.messages.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">No messages stored for this chat yet.</p>
        ) : (
          detail.messages.map((message) => <MessageBubble key={message.id} message={message} />)
        )}
      </div>

      <div className="space-y-2 border-t border-border p-4">
        {contact.bot_mode === 'bot' && (
          <p className="text-xs text-muted-foreground">
            Sending a reply takes this chat over from the bot so it does not answer over you.
          </p>
        )}
        <div className="flex items-end gap-2">
          <textarea
            value={composer}
            onChange={(e) => setComposer(e.target.value)}
            rows={2}
            maxLength={4000}
            aria-label="Reply to the customer on WhatsApp"
            placeholder="Reply as the Kodernet team on WhatsApp…"
            className="min-h-[44px] w-full flex-1 resize-y rounded-xl bg-field px-3 py-2.5 text-sm leading-relaxed text-foreground outline-none ring-1 ring-inset ring-border placeholder:text-faint focus:ring-2 focus:ring-ring"
          />
          <Button icon={Send} disabled={locked || composer.trim() === ''} onClick={() => void send()}>
            Send
          </Button>
        </div>
      </div>

      <Modal open={leadOpen} onClose={() => setLeadOpen(false)} title="Lead details">
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            These details help the team follow up. They are stored with this chat only.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Shop or business name">
              <Input value={lead.shop_name} onChange={(v) => setLead((f) => ({ ...f, shop_name: v }))} />
            </Field>
            <Field label="Business type">
              <Input
                value={lead.business_type}
                onChange={(v) => setLead((f) => ({ ...f, business_type: v }))}
                placeholder="Grocery, restaurant, salon…"
              />
            </Field>
            <Field label="District">
              <Input value={lead.district} onChange={(v) => setLead((f) => ({ ...f, district: v }))} />
            </Field>
          </div>
          <Field label="Lead summary">
            <textarea
              value={lead.lead_summary}
              onChange={(e) => setLead((f) => ({ ...f, lead_summary: e.target.value }))}
              rows={2}
              maxLength={800}
              className="w-full resize-none rounded-xl bg-field px-3 py-2.5 text-sm leading-relaxed text-foreground outline-none ring-1 ring-inset ring-border focus:ring-2 focus:ring-ring"
            />
          </Field>
          <Field label="Internal notes" hint="Only the team sees this; the bot does not read it.">
            <textarea
              value={lead.notes}
              onChange={(e) => setLead((f) => ({ ...f, notes: e.target.value }))}
              rows={4}
              maxLength={2000}
              className="w-full resize-none rounded-xl bg-field px-3 py-2.5 text-sm leading-relaxed text-foreground outline-none ring-1 ring-inset ring-border focus:ring-2 focus:ring-ring"
            />
          </Field>
          {leadError && <p className="text-sm text-bad">{leadError}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setLeadOpen(false)} disabled={acting}>
              Cancel
            </Button>
            <Button onClick={() => void saveLead()} disabled={acting}>
              {acting ? 'Saving…' : 'Save lead'}
            </Button>
          </div>
        </div>
      </Modal>
    </Card>
  )
}

export default function ChatsTab({
  overview,
  selectedId,
  onSelect,
  canConfigure,
  say,
}: {
  overview: Overview
  selectedId: string | null
  onSelect: (id: string | null) => void
  canConfigure: boolean
  say: (msg: string) => void
}) {
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')

  useEffect(() => {
    const timer = window.setTimeout(() => setAppliedQuery(query.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [query])

  const url = `/api/admin/whatsapp-agent/conversations?filter=${filter}&q=${encodeURIComponent(appliedQuery)}&limit=60`
  const { data, loading, error, reload } = usePolling<{ conversations: Conversation[] }>(url, 8000)
  const conversations = data?.conversations ?? []

  return (
    <div className="space-y-4">
      <WorkerStrip overview={overview} />

      {!canConfigure && (
        <p className="rounded-2xl bg-field px-4 py-3 text-xs text-muted-foreground ring-1 ring-inset ring-border">
          You can read chats, reply to customers and update leads. Only owners and admins change the bot settings.
        </p>
      )}

      <div className="grid gap-4 xl:grid-cols-12">
        <Card className={`overflow-hidden xl:col-span-4 ${selectedId ? 'hidden xl:block' : ''}`}>
          <div className="space-y-3 p-4 pb-3">
            <CardHeader title="Conversations" sub={`${conversations.length} shown`} />
            <SearchInput value={query} onChange={setQuery} placeholder="Search name, shop, phone, district…" />
            <Segmented id="wa-filter" label="Filter conversations" value={filter} onChange={setFilter} options={FILTERS} />
          </div>
          {loading && !data ? (
            <div className="px-4 pb-4">
              <RowsLoading rows={5} label="Loading conversations…" />
            </div>
          ) : error && !data ? (
            <div className="px-4 pb-4">
              <ErrorState message={error} onRetry={reload} />
            </div>
          ) : conversations.length === 0 ? (
            <EmptyState icon={MessageCircle}>
              {appliedQuery !== ''
                ? `No conversations match “${appliedQuery}”.`
                : filter === 'all'
                  ? 'No WhatsApp conversations yet. Messages will appear here once the worker is connected and a customer writes in.'
                  : 'No conversations in this view.'}
            </EmptyState>
          ) : (
            <ul className="scroll-thin max-h-[70vh] divide-y divide-border overflow-y-auto">
              {conversations.map((c) => {
                const active = c.id === selectedId
                const awaiting = c.last_direction === 'in'
                const name = displayName(c)
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => onSelect(c.id)}
                      aria-pressed={active}
                      className={`w-full px-4 py-3 text-left transition-colors ${active ? 'bg-accent-soft' : 'hover:bg-accent-soft/60'}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="min-w-0 truncate text-sm font-medium text-foreground">{name}</span>
                        <span className="flex-none text-[11px] text-muted-foreground">
                          {fmtRelative(c.last_message_created_at ?? c.last_message_at ?? c.created_at)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted-foreground">
                        <span className="truncate">{c.phone ?? c.remote_jid}</span>
                        {c.district && <span>· {c.district}</span>}
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                        {c.last_body ? (
                          <>
                            <span className="font-medium text-foreground/80">
                              {c.last_direction === 'out' ? (c.last_sender === 'staff' ? 'Team: ' : c.last_sender === 'bot' ? 'Bot: ' : '') : ''}
                            </span>
                            {c.last_body}
                          </>
                        ) : (
                          'No messages yet'
                        )}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <Badge className={LEAD_STYLE[c.lead_status] ?? 'bg-field text-muted-foreground'}>
                          {leadLabel(c.lead_status)}
                        </Badge>
                        <Badge className={MODE_STYLE[c.bot_mode] ?? 'bg-field text-muted-foreground'}>
                          {MODE_LABEL[c.bot_mode] ?? c.bot_mode}
                        </Badge>
                        {awaiting && <Badge className="bg-info/12 text-info">Awaiting reply</Badge>}
                        {c.language && <Badge className="bg-field text-muted-foreground">{c.language}</Badge>}
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        <div className={`min-w-0 xl:col-span-8 ${selectedId ? '' : 'hidden xl:block'}`}>
          {selectedId ? (
            <ConversationPanel
              key={selectedId}
              contactId={selectedId}
              onBack={() => onSelect(null)}
              onChanged={reload}
              say={say}
            />
          ) : (
            <Card className="p-5">
              <EmptyState icon={MessageCircle}>
                Pick a conversation on the left to read the chat, reply, or take over from the bot.
              </EmptyState>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
