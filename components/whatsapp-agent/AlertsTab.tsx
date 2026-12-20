'use client'

import { useState } from 'react'
import { usePolling } from '@/components/hooks'
import { Bell, Check, MessageCircle } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  RowsLoading,
  Segmented,
  adminFetch,
} from '@/components/ui'
import { fmtColombo } from '@/lib/format.ts'
import type { AlertListItem } from './types.ts'

const KIND_STYLE: Record<string, string> = {
  hot_lead: 'bg-alert/12 text-alert',
  handoff: 'bg-info/12 text-info',
  failure: 'bg-bad/12 text-bad',
}

const KIND_LABEL: Record<string, string> = {
  hot_lead: 'Hot lead',
  handoff: 'Needs a person',
  failure: 'Failure',
}

const NOTIFY_LABEL: Record<string, string> = {
  sent: 'Sent on WhatsApp',
  pending: 'WhatsApp alert queued',
  not_configured: 'No alert number set',
  no_number: 'No alert number set',
  failed: 'WhatsApp alert failed',
  skipped: 'No WhatsApp alert',
}

function notifyLabel(status: string): string {
  return NOTIFY_LABEL[status] ?? status
}

export default function AlertsTab({
  onOpenChat,
  say,
}: {
  onOpenChat: (contactId: string) => void
  say: (msg: string) => void
}) {
  const [scope, setScope] = useState<'open' | 'all'>('open')
  const [acking, setAcking] = useState<string | null>(null)
  const url = `/api/admin/whatsapp-agent/alerts?${scope === 'all' ? 'all=1' : 'all=0'}&limit=100`
  const { data, loading, error, reload } = usePolling<{ alerts: AlertListItem[]; open_count: number }>(url, 10000)

  const acknowledge = async (alert: AlertListItem) => {
    setAcking(alert.id)
    try {
      await adminFetch(`/api/admin/whatsapp-agent/alerts/${alert.id}/ack`, { method: 'POST', body: '{}' })
      say('Alert acknowledged')
      reload()
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not acknowledge the alert')
    } finally {
      setAcking(null)
    }
  }

  const alerts = data?.alerts ?? []
  const openCount = data?.open_count ?? 0

  return (
    <div className="space-y-4">
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardHeader
            title="Alerts"
            sub={`${openCount} open. Hot leads, handoffs and failures are raised here and sent to the alert WhatsApp number when configured.`}
          />
          <Segmented
            id="wa-alert-scope"
            label="Alert list"
            value={scope}
            onChange={setScope}
            options={[
              { id: 'open', label: `Open ${openCount}` },
              { id: 'all', label: 'All' },
            ]}
          />
        </div>
      </Card>

      {loading && !data ? (
        <Card className="p-5">
          <RowsLoading rows={4} label="Loading alerts…" />
        </Card>
      ) : error && !data ? (
        <ErrorState message={error} onRetry={reload} />
      ) : alerts.length === 0 ? (
        <Card>
          <EmptyState icon={Bell}>
            {scope === 'open' ? 'No open alerts. Everything is under control.' : 'No alerts have been raised yet.'}
          </EmptyState>
        </Card>
      ) : (
        <ul className="space-y-3">
          {alerts.map((alert) => {
            const name = alert.shop_name || alert.push_name || alert.phone || 'WhatsApp customer'
            const open = alert.acknowledged_at === null
            return (
              <li key={alert.id}>
                <Card className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge className={KIND_STYLE[alert.kind] ?? 'bg-field text-muted-foreground'}>
                          {KIND_LABEL[alert.kind] ?? alert.kind.replace(/_/g, ' ')}
                        </Badge>
                        <span className="font-medium text-foreground">{alert.title}</span>
                        {!open && <Badge className="bg-ok/12 text-ok">Acknowledged</Badge>}
                      </div>
                      {alert.detail && (
                        <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{alert.detail}</p>
                      )}
                      <p className="text-xs text-muted-foreground">
                        {alert.contact_id && (
                          <>
                            <span className="font-medium text-foreground">{name}</span>
                            {[alert.business_type, alert.district, alert.phone].filter(Boolean).length > 0 &&
                              ` · ${[alert.business_type, alert.district, alert.phone].filter(Boolean).join(' · ')}`}
                            {' · '}
                          </>
                        )}
                        {fmtColombo(alert.created_at)} · {notifyLabel(alert.notify_status)}
                        {alert.acknowledged_at && ` · acknowledged ${fmtColombo(alert.acknowledged_at)}`}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {alert.contact_id && (
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={MessageCircle}
                          onClick={() => onOpenChat(alert.contact_id as string)}
                        >
                          Open chat
                        </Button>
                      )}
                      {open && (
                        <Button
                          size="sm"
                          icon={Check}
                          disabled={acking === alert.id}
                          onClick={() => void acknowledge(alert)}
                        >
                          {acking === alert.id ? 'Saving…' : 'Acknowledge'}
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
