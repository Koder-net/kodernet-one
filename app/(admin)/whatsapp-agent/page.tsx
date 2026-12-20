'use client'

import { useState } from 'react'
import { usePolling } from '@/components/hooks'
import { Pause, Play } from 'lucide-react'
import {
  Badge,
  Button,
  ErrorState,
  Field,
  Input,
  Modal,
  Page,
  PageHeader,
  Segmented,
  Spinner,
  Toast,
  adminFetch,
  useToast,
} from '@/components/ui'
import AlertsTab from '@/components/whatsapp-agent/AlertsTab'
import ChatsTab from '@/components/whatsapp-agent/ChatsTab'
import FaqTab from '@/components/whatsapp-agent/FaqTab'
import ProvidersTab from '@/components/whatsapp-agent/ProvidersTab'
import SettingsTab from '@/components/whatsapp-agent/SettingsTab'
import type { Overview } from '@/components/whatsapp-agent/types.ts'
import { fmtColombo } from '@/lib/format.ts'

type Tab = 'chats' | 'alerts' | 'providers' | 'settings' | 'faq'

export default function WhatsAppAgentPage() {
  const { data: overview, loading, error, reload } = usePolling<Overview>(
    '/api/admin/whatsapp-agent/overview',
    15000,
  )
  const [tab, setTab] = useState<Tab>('chats')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [toast, say] = useToast()
  const [pauseOpen, setPauseOpen] = useState(false)
  const [pauseReason, setPauseReason] = useState('')
  const [pauseBusy, setPauseBusy] = useState(false)

  const setPaused = async (paused: boolean, reason?: string) => {
    setPauseBusy(true)
    try {
      await adminFetch('/api/admin/whatsapp-agent/pause', {
        method: 'POST',
        body: JSON.stringify(paused ? { paused: true, reason } : { paused: false }),
      })
      say(paused ? 'The bot is paused' : 'The bot is running again')
      setPauseOpen(false)
      setPauseReason('')
      reload()
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not change the pause state')
    } finally {
      setPauseBusy(false)
    }
  }

  const resume = () => {
    if (!confirm('Resume the bot? Customers will get automatic replies again.')) return
    void setPaused(false)
  }

  if (loading && !overview) return <Spinner />
  if (error && !overview) return <ErrorState message={error} onRetry={reload} />
  if (!overview) return null

  const stats = overview.stats
  const paused = overview.settings.paused
  const canConfigure = overview.can_configure
  const published = overview.settings.published_at !== null

  const tabs: { id: Tab; label: string }[] = [
    { id: 'chats', label: 'Chats' },
    { id: 'alerts', label: `Alerts ${stats.open_alerts}` },
    { id: 'providers', label: 'AI providers' },
    { id: 'settings', label: 'Settings' },
    { id: 'faq', label: 'FAQ' },
  ]

  return (
    <Page>
      <PageHeader
        title="WhatsApp Agent"
        sub={`${stats.awaiting_reply} awaiting reply · ${stats.hot_leads} hot leads · ${stats.contacts} conversations · ${stats.inbound_24h} inbound in 24h`}
      >
        {paused ? (
          <Badge className="bg-bad/12 text-bad">Paused</Badge>
        ) : published ? (
          <Badge className="bg-ok/12 text-ok">Live</Badge>
        ) : (
          <Badge className="bg-warn/12 text-warn">Not published yet</Badge>
        )}
        {canConfigure &&
          (paused ? (
            <Button icon={Play} disabled={pauseBusy} onClick={resume}>
              Resume
            </Button>
          ) : (
            <Button
              variant="secondary"
              icon={Pause}
              disabled={pauseBusy}
              onClick={() => {
                setPauseReason('')
                setPauseOpen(true)
              }}
            >
              Pause bot
            </Button>
          ))}
      </PageHeader>

      {paused && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-alert/10 px-4 py-3 text-sm text-alert ring-1 ring-inset ring-alert/25">
          <span>
            The bot is paused{overview.settings.paused_reason ? `: ${overview.settings.paused_reason}` : ''}
            {overview.settings.paused_at ? ` (since ${fmtColombo(overview.settings.paused_at)})` : ''}. New messages are
            stored and the team can still reply; the bot will not answer automatically.
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented id="wa-tabs" label="WhatsApp Agent sections" value={tab} onChange={setTab} options={tabs} />
      </div>

      {error && <ErrorState message={error} onRetry={reload} />}

      {tab === 'chats' && (
        <ChatsTab
          overview={overview}
          selectedId={selectedId}
          onSelect={setSelectedId}
          canConfigure={canConfigure}
          say={say}
        />
      )}
      {tab === 'alerts' && (
        <AlertsTab
          onOpenChat={(contactId) => {
            setSelectedId(contactId)
            setTab('chats')
          }}
          say={say}
        />
      )}
      {tab === 'providers' && <ProvidersTab say={say} />}
      {tab === 'settings' && <SettingsTab overview={overview} onChanged={reload} say={say} />}
      {tab === 'faq' && <FaqTab say={say} />}

      <Modal
        open={pauseOpen}
        onClose={() => {
          if (!pauseBusy) setPauseOpen(false)
        }}
        title="Pause the WhatsApp bot"
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Pausing stops automatic replies and cancels queued bot messages. Customer messages are still stored,
            hot-lead and handoff alerts still arrive, and the team can still reply from Chats.
          </p>
          <Field label="Reason (optional)" hint="Shown on the page and recorded in the audit log.">
            <Input
              value={pauseReason}
              onChange={setPauseReason}
              placeholder="For example: checking a new AI provider"
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" disabled={pauseBusy} onClick={() => setPauseOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              icon={Pause}
              disabled={pauseBusy}
              onClick={() => void setPaused(true, pauseReason)}
            >
              {pauseBusy ? 'Pausing…' : 'Pause bot'}
            </Button>
          </div>
        </div>
      </Modal>

      <Toast toast={toast} />
    </Page>
  )
}
