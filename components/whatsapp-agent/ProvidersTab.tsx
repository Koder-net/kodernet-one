'use client'

import { useState } from 'react'
import { usePolling } from '@/components/hooks'
import { KeyRound, Plus, Sparkles } from 'lucide-react'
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
  RowMenu,
  RowsLoading,
  Select,
  adminFetch,
  tableCls,
  type RowAction,
} from '@/components/ui'
import { fmtRelative } from '@/lib/format.ts'
import type { ProviderPresetView, ProvidersResponse } from './types.ts'
import type { PublicProvider } from '@/lib/whatsapp-agent/types.ts'

type FormState = {
  preset: string
  name: string
  base_url: string
  model: string
  api_key: string
  enabled: boolean
  position: string
  rpm_limit: string
  daily_limit: string
  timeout_ms: string
  temperature: string
}

type Editing = { mode: 'new' } | { mode: 'edit'; provider: PublicProvider }

function blankForm(presets: ProviderPresetView[], providers: PublicProvider[]): FormState {
  const preset = presets[0]
  const nextPosition = providers.reduce((max, p) => Math.max(max, p.position), 0) + 10
  return {
    preset: preset?.id ?? 'custom',
    name: preset?.label ?? 'Custom provider',
    base_url: preset?.base_url ?? '',
    model: preset?.suggested_models[0] ?? '',
    api_key: '',
    enabled: true,
    position: String(nextPosition),
    rpm_limit: '8',
    daily_limit: '200',
    timeout_ms: '30000',
    temperature: '0.3',
  }
}

function formFromProvider(p: PublicProvider): FormState {
  return {
    preset: p.preset,
    name: p.name,
    base_url: p.base_url,
    model: p.model,
    api_key: '',
    enabled: p.enabled,
    position: String(p.position),
    rpm_limit: String(p.rpm_limit),
    daily_limit: String(p.daily_limit),
    timeout_ms: String(p.timeout_ms),
    temperature: String(p.temperature),
  }
}

function wholeNumber(value: string): number | null {
  if (value.trim() === '') return null
  const parsed = Number(value)
  return Number.isInteger(parsed) ? parsed : null
}

export default function ProvidersTab({ say }: { say: (msg: string) => void }) {
  const { data, loading, error, reload } = usePolling<ProvidersResponse>('/api/admin/whatsapp-agent/providers', 0)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [form, setForm] = useState<FormState | null>(null)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)

  const providers = data?.providers ?? []
  const presets = data?.presets ?? []
  const canConfigure = data?.can_configure === true

  const openNew = () => {
    setForm(blankForm(presets, providers))
    setFormError('')
    setEditing({ mode: 'new' })
  }

  const openEdit = (provider: PublicProvider) => {
    setForm(formFromProvider(provider))
    setFormError('')
    setEditing({ mode: 'edit', provider })
  }

  const closeModal = () => {
    if (saving) return
    setEditing(null)
    setForm(null)
    setFormError('')
  }

  const changePreset = (id: string) => {
    const preset = presets.find((p) => p.id === id)
    if (!preset) return
    setForm((f) => {
      if (f === null) return f
      const nameWasPresetLabel = f.name === '' || presets.some((p) => p.label === f.name)
      const modelWasSuggested = f.model === '' || presets.some((p) => p.suggested_models.includes(f.model))
      return {
        ...f,
        preset: id,
        name: nameWasPresetLabel ? preset.label : f.name,
        base_url: preset.base_url !== '' ? preset.base_url : f.base_url,
        model: modelWasSuggested ? (preset.suggested_models[0] ?? f.model) : f.model,
      }
    })
  }

  const save = async () => {
    if (!editing || !form) return
    setFormError('')
    const position = wholeNumber(form.position)
    const rpmLimit = wholeNumber(form.rpm_limit)
    const dailyLimit = wholeNumber(form.daily_limit)
    const timeoutMs = wholeNumber(form.timeout_ms)
    const temperature = form.temperature.trim() === '' ? NaN : Number(form.temperature)
    if (position === null || rpmLimit === null || dailyLimit === null || timeoutMs === null || !Number.isFinite(temperature)) {
      setFormError('Position, rate limits, timeout and temperature must be numbers')
      return
    }
    const payload = {
      name: form.name,
      preset: form.preset,
      base_url: form.base_url,
      model: form.model,
      api_key: form.api_key.trim() === '' ? null : form.api_key.trim(),
      enabled: form.enabled,
      position,
      rpm_limit: rpmLimit,
      daily_limit: dailyLimit,
      timeout_ms: timeoutMs,
      temperature,
    }
    if (editing.mode === 'new' && payload.api_key === null) {
      setFormError('The API key is required for a new provider')
      return
    }

    setSaving(true)
    try {
      if (editing.mode === 'new') {
        await adminFetch('/api/admin/whatsapp-agent/providers', { method: 'POST', body: JSON.stringify(payload) })
        say('Provider added')
      } else {
        await adminFetch(`/api/admin/whatsapp-agent/providers/${editing.provider.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
        say('Provider saved')
      }
      setEditing(null)
      setForm(null)
      reload()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not save the provider')
    } finally {
      setSaving(false)
    }
  }

  const remove = async (provider: PublicProvider) => {
    if (!confirm(`Remove ${provider.name}? Its stored API key will be deleted too.`)) return
    try {
      await adminFetch(`/api/admin/whatsapp-agent/providers/${provider.id}`, { method: 'DELETE' })
      say(`${provider.name} removed`)
      reload()
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not remove the provider')
    }
  }

  const test = async (provider: PublicProvider) => {
    setTestingId(provider.id)
    try {
      const result = await adminFetch<{ ok: boolean; latency_ms: number; error: string | null }>(
        `/api/admin/whatsapp-agent/providers/${provider.id}/test`,
        { method: 'POST', body: '{}' },
      )
      say(
        result.ok
          ? `${provider.name} replied OK in ${result.latency_ms} ms`
          : `${provider.name} failed: ${result.error ?? 'request failed'}`,
      )
      reload()
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not test the provider')
    } finally {
      setTestingId(null)
    }
  }

  const preset = presets.find((p) => p.id === form?.preset)

  return (
    <div className="space-y-4">
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <CardHeader
            title="AI providers"
            sub="Tried in order of position. If one is rate limited or returns a bad answer, the next enabled provider answers. Keys are encrypted with WHATSAPP_AGENT_SECRET."
          />
          {canConfigure && (
            <Button icon={Plus} onClick={openNew} disabled={providers.length > 0 && presets.length === 0}>
              Add provider
            </Button>
          )}
        </div>
        {data && !data.secret_configured && (
          <p className="mt-3 rounded-2xl bg-alert/10 px-4 py-3 text-xs text-alert ring-1 ring-inset ring-alert/25">
            WHATSAPP_AGENT_SECRET is not set (or is shorter than 32 characters). New API keys cannot be saved and
            stored keys cannot be used until it is configured the same on Kodernet One and the worker.
          </p>
        )}
        {data && !data.can_configure && (
          <p className="mt-3 rounded-2xl bg-field px-4 py-3 text-xs text-muted-foreground ring-1 ring-inset ring-border">
            Only owners and admins change AI providers.
          </p>
        )}
      </Card>

      <Card className="overflow-hidden">
        {loading && !data ? (
          <div className="p-5">
            <RowsLoading rows={4} label="Loading providers…" />
          </div>
        ) : error && !data ? (
          <div className="p-5">
            <ErrorState message={error} onRetry={reload} />
          </div>
        ) : providers.length === 0 ? (
          <EmptyState icon={Sparkles}>
            No AI providers yet. Add a Groq, Gemini, NVIDIA NIM or OpenRouter key, test it, then publish the bot
            settings.
          </EmptyState>
        ) : (
          <div className={tableCls.wrap}>
            <table className={tableCls.table}>
              <thead className={tableCls.head}>
                <tr>
                  <th className={tableCls.th}>Order</th>
                  <th className={tableCls.th}>Provider</th>
                  <th className={tableCls.th}>Model</th>
                  <th className={tableCls.th}>Key</th>
                  <th className={tableCls.th}>Limits</th>
                  <th className={tableCls.th}>Status</th>
                  <th className={tableCls.th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {providers.map((provider) => {
                  const actions: RowAction[] = canConfigure
                    ? [
                        { label: 'Edit', onSelect: () => openEdit(provider) },
                        {
                          label: testingId === provider.id ? 'Testing…' : 'Test connection',
                          onSelect: () => void test(provider),
                          disabled: testingId !== null,
                        },
                        { label: 'Remove', onSelect: () => void remove(provider), tone: 'bad' },
                      ]
                    : [{ label: 'Test connection', onSelect: () => void test(provider), disabled: testingId !== null }]
                  return (
                    <tr key={provider.id} className={tableCls.row}>
                      <td className="px-5 py-3 tabular-nums text-muted-foreground">{provider.position}</td>
                      <td className="px-5 py-3">
                        <span className="block font-medium text-foreground">{provider.name}</span>
                        <span className="block max-w-[260px] truncate text-xs text-muted-foreground" title={provider.base_url}>
                          {provider.base_url}
                        </span>
                      </td>
                      <td className="px-5 py-3">
                        <span className="block max-w-[220px] truncate font-mono text-xs text-foreground" title={provider.model}>
                          {provider.model}
                        </span>
                        <span className="block text-xs text-muted-foreground">temp {provider.temperature}</span>
                      </td>
                      <td className="px-5 py-3">
                        {provider.has_key ? (
                          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />••••{provider.api_key_hint}
                          </span>
                        ) : (
                          <Badge className="bg-bad/12 text-bad">No key</Badge>
                        )}
                      </td>
                      <td className="px-5 py-3 text-xs text-muted-foreground whitespace-nowrap">
                        {provider.rpm_limit}/min · {provider.daily_limit}/day
                        <span className="block">timeout {Math.round(provider.timeout_ms / 1000)}s</span>
                      </td>
                      <td className="px-5 py-3">
                        <Badge className={provider.enabled ? 'bg-ok/12 text-ok' : 'bg-field text-muted-foreground'}>
                          {provider.enabled ? 'Enabled' : 'Disabled'}
                        </Badge>
                        <span className="mt-1 block text-xs text-muted-foreground">
                          {provider.last_error
                            ? `Last error ${fmtRelative(provider.last_error_at)}`
                            : provider.last_ok_at
                              ? `OK ${fmtRelative(provider.last_ok_at)}`
                              : 'Not tested yet'}
                        </span>
                        {provider.last_error && (
                          <span className="mt-0.5 block max-w-[200px] truncate text-xs text-bad" title={provider.last_error}>
                            {provider.last_error}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right">
                        <RowMenu label={`Actions for ${provider.name}`} actions={actions} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={editing !== null}
        onClose={closeModal}
        title={editing?.mode === 'edit' ? `Edit ${editing.provider.name}` : 'Add AI provider'}
        width="max-w-2xl"
      >
        {form && editing && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Provider type" hint={preset?.models_note}>
                <Select value={form.preset} onChange={changePreset}>
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Display name">
                <Input value={form.name} onChange={(v) => setForm((f) => (f ? { ...f, name: v } : f))} />
              </Field>
              <Field label="Base URL" hint="OpenAI-compatible endpoint, https only." className="sm:col-span-2">
                <Input
                  value={form.base_url}
                  onChange={(v) => setForm((f) => (f ? { ...f, base_url: v } : f))}
                  placeholder="https://api.example.com/v1"
                />
              </Field>
              <Field
                label="Model"
                hint={
                  preset && preset.suggested_models.length > 0
                    ? 'Suggestions below are a starting point; check the provider console for current models.'
                    : undefined
                }
                className="sm:col-span-2"
              >
                <Input
                  value={form.model}
                  onChange={(v) => setForm((f) => (f ? { ...f, model: v } : f))}
                  placeholder="model-name"
                />
              </Field>
            </div>

            {preset && preset.suggested_models.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">Suggested models:</span>
                {preset.suggested_models.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setForm((f) => (f ? { ...f, model: m } : f))}
                    className={`rounded-full px-2.5 py-1 font-mono text-[11px] transition-colors ${
                      form.model === m
                        ? 'bg-accent text-on-accent'
                        : 'bg-field text-muted-foreground ring-1 ring-inset ring-border hover:text-foreground'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}

            <Field
              label="API key"
              hint={
                editing.mode === 'edit'
                  ? `Currently stored: ••••${editing.provider.api_key_hint}. Leave empty to keep it.`
                  : 'The key is encrypted before it is stored and is never shown again.'
              }
            >
              <Input
                value={form.api_key}
                type="password"
                onChange={(v) => setForm((f) => (f ? { ...f, api_key: v } : f))}
                placeholder={editing.mode === 'edit' ? 'Leave empty to keep the stored key' : 'Paste the API key'}
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Position" hint="Lower numbers are tried first.">
                <Input
                  value={form.position}
                  type="number"
                  min={1}
                  max={9999}
                  onChange={(v) => setForm((f) => (f ? { ...f, position: v } : f))}
                />
              </Field>
              <Field label="Requests per minute">
                <Input
                  value={form.rpm_limit}
                  type="number"
                  min={1}
                  max={600}
                  onChange={(v) => setForm((f) => (f ? { ...f, rpm_limit: v } : f))}
                />
              </Field>
              <Field label="Requests per day">
                <Input
                  value={form.daily_limit}
                  type="number"
                  min={1}
                  max={100000}
                  onChange={(v) => setForm((f) => (f ? { ...f, daily_limit: v } : f))}
                />
              </Field>
              <Field label="Timeout (ms)">
                <Input
                  value={form.timeout_ms}
                  type="number"
                  min={1000}
                  max={120000}
                  onChange={(v) => setForm((f) => (f ? { ...f, timeout_ms: v } : f))}
                />
              </Field>
              <Field label="Temperature" hint="0 is strict, 0.3 is balanced.">
                <Input
                  value={form.temperature}
                  type="number"
                  min={0}
                  max={2}
                  onChange={(v) => setForm((f) => (f ? { ...f, temperature: v } : f))}
                />
              </Field>
              <Field label="Enabled">
                <Select
                  value={form.enabled ? 'yes' : 'no'}
                  onChange={(v) => setForm((f) => (f ? { ...f, enabled: v === 'yes' } : f))}
                >
                  <option value="yes">Enabled</option>
                  <option value="no">Disabled</option>
                </Select>
              </Field>
            </div>

            {preset && preset.key_url && (
              <p className="text-xs text-muted-foreground">
                Get a key from{' '}
                <a href={preset.key_url} target="_blank" rel="noreferrer" className="text-accent underline">
                  {preset.key_url}
                </a>
              </p>
            )}
            {formError && <p className="text-sm text-bad">{formError}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={closeModal} disabled={saving}>
                Cancel
              </Button>
              <Button onClick={() => void save()} disabled={saving}>
                {saving ? 'Saving…' : editing.mode === 'edit' ? 'Save provider' : 'Add provider'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
