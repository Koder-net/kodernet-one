'use client'

import { useState } from 'react'
import { MessageCircle, RefreshCw, Save, Send } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorState,
  Field,
  Input,
  Select,
  adminFetch,
} from '@/components/ui'
import { fmtColombo } from '@/lib/format.ts'
import { defaultSettings } from '@/lib/whatsapp-agent/settings.ts'
import type { AgentSettings } from '@/lib/whatsapp-agent/types.ts'
import type { Overview } from './types.ts'

type TestAttempt = {
  provider_id: string
  provider_name: string
  model: string
  ok: boolean
  outcome: string
  error: string
  guardrail: string
  latency_ms: number
}

type TestResult =
  | {
      ok: true
      provider: { id: string; name: string; model: string }
      latency_ms: number
      reply: string
      language: string
      handoff: boolean
      handoff_reason: string
      hot_lead: boolean
      hot_reason: string
      lead: { business_type: string; shop_name: string; district: string; summary: string }
      attempts: TestAttempt[]
    }
  | { ok: false; reason: string; attempts: TestAttempt[] }

const DEFAULT_TEST_MESSAGE =
  'Hi, I run a small grocery shop in Kandy. How much is Kodernet POS and what do I need?'

function errorText(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback
}

export default function SettingsTab({
  overview,
  onChanged,
  say,
}: {
  overview: Overview
  onChanged: () => void
  say: (msg: string) => void
}) {
  const canConfigure = overview.can_configure
  const [form, setForm] = useState<AgentSettings>(() => ({
    ...(overview.settings.draft ?? overview.settings.published ?? defaultSettings()),
  }))
  const [busy, setBusy] = useState<'save' | 'publish' | 'test' | null>(null)
  const [formError, setFormError] = useState('')
  const [testMessage, setTestMessage] = useState(DEFAULT_TEST_MESSAGE)
  const [test, setTest] = useState<TestResult | null>(null)

  const serverDraft = overview.settings.draft
  const dirty = serverDraft !== null && JSON.stringify(form) !== JSON.stringify(serverDraft)

  const set = <K extends keyof AgentSettings>(key: K, value: AgentSettings[K]) =>
    setForm((f) => ({ ...f, [key]: value }))

  const setInt = (key: 'max_reply_chars' | 'history_messages' | 'max_ai_replies_per_day', value: string) => {
    const parsed = value.trim() === '' ? -1 : Math.trunc(Number(value))
    set(key, Number.isFinite(parsed) ? parsed : -1)
  }

  const intValue = (value: number): string | number => (value < 0 ? '' : value)

  const persistDraft = async (): Promise<void> => {
    const saved = await adminFetch<{ draft: AgentSettings }>('/api/admin/whatsapp-agent/settings', {
      method: 'PUT',
      body: JSON.stringify(form),
    })
    setForm({ ...saved.draft })
    onChanged()
  }

  const onSave = async () => {
    setBusy('save')
    setFormError('')
    try {
      await persistDraft()
      say('Draft saved')
    } catch (e) {
      setFormError(errorText(e, 'Could not save the draft'))
    } finally {
      setBusy(null)
    }
  }

  const onPublish = async () => {
    if (!confirm('Publish these settings? Customers will get the new behaviour on their next message.')) return
    setBusy('publish')
    setFormError('')
    try {
      await persistDraft()
      await adminFetch('/api/admin/whatsapp-agent/settings/publish', { method: 'POST', body: '{}' })
      say('Settings published')
      onChanged()
    } catch (e) {
      setFormError(errorText(e, 'Could not publish the settings'))
    } finally {
      setBusy(null)
    }
  }

  const onTest = async () => {
    const message = testMessage.trim()
    if (message === '') return
    setBusy('test')
    setFormError('')
    setTest(null)
    try {
      if (dirty) await persistDraft()
      const result = await adminFetch<TestResult>('/api/admin/whatsapp-agent/test', {
        method: 'POST',
        body: JSON.stringify({ message }),
      })
      setTest(result)
    } catch (e) {
      setFormError(errorText(e, 'Could not test the draft'))
    } finally {
      setBusy(null)
    }
  }

  const onDiscard = () => {
    setForm({ ...(overview.settings.draft ?? overview.settings.published ?? defaultSettings()) })
    setTest(null)
    setFormError('')
  }

  const locked = busy !== null || !canConfigure

  return (
    <div className="space-y-4">
      {/* Save / publish bar */}
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardHeader title="Bot settings" />
              {dirty && <Badge className="bg-warn/12 text-warn">Unsaved changes</Badge>}
              {overview.settings.draft_error && (
                <Badge className="bg-bad/12 text-bad">Stored draft is invalid</Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Published:{' '}
              {overview.settings.published_at
                ? `${fmtColombo(overview.settings.published_at)}${overview.settings.published_by ? ` by ${overview.settings.published_by}` : ''}`
                : 'not yet — the bot uses the published copy, so publish after adding an AI provider.'}
            </p>
            {overview.settings.draft_error && (
              <p className="text-xs text-bad">
                The stored draft could not be read ({overview.settings.draft_error}). Saving this form replaces it.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" icon={RefreshCw} disabled={busy !== null || !canConfigure} onClick={onDiscard}>
              Discard
            </Button>
            <Button variant="secondary" icon={Save} disabled={locked} onClick={() => void onSave()}>
              {busy === 'save' ? 'Saving…' : 'Save draft'}
            </Button>
            <Button icon={Send} disabled={locked} onClick={() => void onPublish()}>
              {busy === 'publish' ? 'Publishing…' : 'Publish'}
            </Button>
          </div>
        </div>
        {!canConfigure && (
          <p className="mt-3 rounded-2xl bg-field px-4 py-3 text-xs text-muted-foreground ring-1 ring-inset ring-border">
            Only owners and admins change and publish the bot settings.
          </p>
        )}
        {formError && (
          <div className="mt-3">
            <ErrorState message={formError} />
          </div>
        )}
      </Card>

      <fieldset disabled={!canConfigure} className="contents">
        <div className="grid gap-4 lg:grid-cols-12">
          <Card className="space-y-4 p-4 sm:p-5 lg:col-span-7">
            <CardHeader
              title="Who the bot is"
              sub="The name customers see, and the sales style the AI follows. Prices and facts always come from the approved catalog and FAQ, never from this text."
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Agent name">
                <Input value={form.agent_name} onChange={(v) => set('agent_name', v)} placeholder="Kodernet Assistant" />
              </Field>
              <Field label="Business name">
                <Input value={form.business_name} onChange={(v) => set('business_name', v)} placeholder="Kodernet" />
              </Field>
            </div>
            <Field
              label="Sales style"
              hint={`${form.persona.length} / 3000 characters. Describe the business, how to recommend editions and hardware, and what never to invent.`}
            >
              <textarea
                value={form.persona}
                onChange={(e) => set('persona', e.target.value)}
                rows={12}
                maxLength={3000}
                className="w-full resize-y rounded-xl bg-field px-3 py-2.5 text-sm leading-relaxed text-foreground outline-none ring-1 ring-inset ring-border focus:ring-2 focus:ring-ring disabled:opacity-60"
              />
            </Field>
          </Card>

          <div className="space-y-4 lg:col-span-5">
            <Card className="space-y-4 p-4 sm:p-5">
              <CardHeader title="Talking to customers" sub="How the bot replies, hands over and when it alerts the team." />
              <Field label="Handoff message" hint="Sent when the bot passes the chat to the team.">
                <textarea
                  value={form.handoff_message}
                  onChange={(e) => set('handoff_message', e.target.value)}
                  rows={3}
                  maxLength={500}
                  className="w-full resize-none rounded-xl bg-field px-3 py-2.5 text-sm leading-relaxed text-foreground outline-none ring-1 ring-inset ring-border focus:ring-2 focus:ring-ring disabled:opacity-60"
                />
              </Field>
              <Field label="Working hours">
                <Input value={form.working_hours} onChange={(v) => set('working_hours', v)} />
              </Field>
              <Field label="Outside-hours note">
                <textarea
                  value={form.outside_hours_note}
                  onChange={(e) => set('outside_hours_note', e.target.value)}
                  rows={3}
                  maxLength={400}
                  className="w-full resize-none rounded-xl bg-field px-3 py-2.5 text-sm leading-relaxed text-foreground outline-none ring-1 ring-inset ring-border focus:ring-2 focus:ring-ring disabled:opacity-60"
                />
              </Field>
              <Field label="Alert WhatsApp number" hint="Team number that receives hot-lead, handoff and failure alerts. Leave empty to alert only in Kodernet One. Sri Lankan 07… numbers are converted to 947…">
                <Input
                  value={form.alert_whatsapp_number}
                  onChange={(v) => set('alert_whatsapp_number', v)}
                  placeholder="94771234567"
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Auto reply">
                  <Select
                    value={form.auto_reply_enabled ? 'yes' : 'no'}
                    onChange={(v) => set('auto_reply_enabled', v === 'yes')}
                  >
                    <option value="yes">On — the bot replies to customers</option>
                    <option value="no">Off — chats wait for the team</option>
                  </Select>
                </Field>
                <Field label="Alert on hot leads">
                  <Select
                    value={form.alert_on_hot_leads ? 'yes' : 'no'}
                    onChange={(v) => set('alert_on_hot_leads', v === 'yes')}
                  >
                    <option value="yes">On</option>
                    <option value="no">Off</option>
                  </Select>
                </Field>
              </div>
            </Card>

            <Card className="space-y-4 p-4 sm:p-5">
              <CardHeader title="Limits" sub="Keeps replies short and usage inside the free provider tiers." />
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Max reply characters">
                  <Input
                    type="number"
                    min={200}
                    max={2000}
                    value={intValue(form.max_reply_chars)}
                    onChange={(v) => setInt('max_reply_chars', v)}
                  />
                </Field>
                <Field label="History messages">
                  <Input
                    type="number"
                    min={4}
                    max={30}
                    value={intValue(form.history_messages)}
                    onChange={(v) => setInt('history_messages', v)}
                  />
                </Field>
                <Field label="AI replies per day">
                  <Input
                    type="number"
                    min={5}
                    max={200}
                    value={intValue(form.max_ai_replies_per_day)}
                    onChange={(v) => setInt('max_ai_replies_per_day', v)}
                  />
                </Field>
              </div>
              <p className="text-xs text-muted-foreground">
                Each customer chat gets a daily AI reply budget enforced by the worker. Staff replies are not counted.
              </p>
            </Card>
          </div>
        </div>
      </fieldset>

      <Card className="space-y-4 p-4 sm:p-5">
        <CardHeader
          title="Test the draft"
          sub="Saves the draft, then asks the AI for a reply using the draft settings and the approved catalog and FAQ. Nothing is sent on WhatsApp and no contact is created."
        />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field label="Customer message" className="flex-1">
            <Input
              value={testMessage}
              onChange={setTestMessage}
              placeholder="Write a message a customer might send…"
            />
          </Field>
          <Button
            icon={MessageCircle}
            disabled={!canConfigure || busy !== null || testMessage.trim() === ''}
            onClick={() => void onTest()}
          >
            {busy === 'test' ? 'Asking the AI…' : dirty ? 'Save draft and test' : 'Test reply'}
          </Button>
        </div>

        {test && (
          <div
            className={`space-y-3 rounded-2xl p-4 text-sm ${
              test.ok ? 'bg-accent-soft text-foreground' : 'bg-bad/10 text-bad ring-1 ring-inset ring-bad/25'
            }`}
          >
            {test.ok ? (
              <>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge className="bg-card text-accent">{test.provider.name}</Badge>
                  <span className="font-mono">{test.provider.model}</span>
                  <span>· {test.latency_ms} ms</span>
                  <span>· {test.language}</span>
                  {test.handoff && <Badge className="bg-info/12 text-info">Would hand off</Badge>}
                  {test.hot_lead && <Badge className="bg-alert/12 text-alert">Hot lead</Badge>}
                  {test.attempts.length > 1 && (
                    <span>· {test.attempts.length - 1} provider(s) skipped or failed before this one</span>
                  )}
                </div>
                <p className="whitespace-pre-wrap break-words">{test.reply}</p>
                {(test.handoff_reason || test.hot_reason) && (
                  <p className="text-xs text-muted-foreground">
                    {test.handoff_reason && `Handoff: ${test.handoff_reason}`}
                    {test.handoff_reason && test.hot_reason && ' · '}
                    {test.hot_reason && `Hot: ${test.hot_reason}`}
                  </p>
                )}
                {(test.lead.shop_name || test.lead.business_type || test.lead.district || test.lead.summary) && (
                  <p className="text-xs text-muted-foreground">
                    Lead captured: {[test.lead.shop_name, test.lead.business_type, test.lead.district, test.lead.summary].filter(Boolean).join(' · ')}
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="font-medium">No AI provider answered ({test.reason}).</p>
                <p className="text-xs">Check that at least one provider is enabled with a key and that the draft is saved.</p>
              </>
            )}
            {test.attempts.length > 0 && (
              <ul className="space-y-1 text-xs text-muted-foreground">
                {test.attempts.map((attempt, index) => (
                  <li key={`${attempt.provider_id}-${index}`}>
                    {attempt.provider_name} ({attempt.model}): {attempt.ok ? 'ok' : attempt.outcome}
                    {attempt.error ? ` — ${attempt.error}` : ''}
                    {attempt.guardrail ? ` [${attempt.guardrail}]` : ''} · {attempt.latency_ms} ms
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Card>
    </div>
  )
}
