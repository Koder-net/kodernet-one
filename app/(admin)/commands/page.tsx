'use client'

import { useState } from 'react'
import Link from 'next/link'
import { usePolling } from '@/components/hooks'
import { Megaphone, TerminalSquare } from 'lucide-react'
import {
  Card,
  Badge,
  Button,
  Input,
  Select,
  Modal,
  RowsLoading,
  EmptyState,
  adminFetch,
  Page,
  PageHeader,
  ErrorState,
  Segmented,
  Field,
  Toast,
  useToast,
  tableCls,
} from '@/components/ui'
import { fmtRelative } from '@/lib/format.ts'

interface CommandRow {
  id: number
  machine_id: string
  type: string
  payload: Record<string, unknown> | null
  status: string
  result: string | null
  created_at: string
  delivered_at: string | null
  acked_at: string | null
  hostname: string | null
  nickname: string | null
}

const STATUS_STYLE: Record<string, string> = {
  pending: 'text-warn bg-warn/12 ring-1 ring-warn/25',
  delivered: 'text-info bg-info/12 ring-1 ring-info/25',
  acked: 'text-ok bg-ok/12 ring-1 ring-ok/25',
  failed: 'text-bad bg-bad/12 ring-1 ring-bad/25',
}

type StatusFilter = 'all' | 'pending' | 'delivered' | 'acked' | 'failed'

export default function CommandsPage() {
  const [status, setStatus] = useState<StatusFilter>('all')
  const [toast, say] = useToast()
  const { data, loading, error, reload } = usePolling<{ commands: CommandRow[] }>(
    `/api/admin/commands${status === 'all' ? '' : `?status=${status}`}`,
    15_000,
  )

  const [broadcastOpen, setBroadcastOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [severity, setSeverity] = useState('info')
  const [busy, setBusy] = useState(false)

  const broadcast = async () => {
    if (!confirm('Send this message to EVERY installation in the fleet?')) return
    setBusy(true)
    try {
      await adminFetch('/api/admin/commands', {
        method: 'POST',
        body: JSON.stringify({
          machine_ids: 'all',
          type: 'message',
          payload: { title, body, severity },
        }),
      })
      setBroadcastOpen(false)
      setTitle('')
      setBody('')
      say('Message queued for every installation')
      reload()
    } catch (e) {
      say(e instanceof Error ? e.message : 'Broadcast failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page>
      <PageHeader title="Commands" sub="Remote actions queued across the fleet. Refreshes every 15 seconds.">
        <Button icon={Megaphone} onClick={() => setBroadcastOpen(true)}>
          Broadcast message
        </Button>
      </PageHeader>

      <Segmented
        id="cmd-status"
        label="Filter by status"
        value={status}
        onChange={setStatus}
        options={[
          { id: 'all', label: 'All' },
          { id: 'pending', label: 'Pending' },
          { id: 'delivered', label: 'Delivered' },
          { id: 'acked', label: 'Acknowledged' },
          { id: 'failed', label: 'Failed' },
        ]}
      />

      {error && <ErrorState message={error} onRetry={reload} />}

      <Card className="overflow-hidden">
        {loading && !data ? (
          <div className="p-5">
            <RowsLoading rows={6} />
          </div>
        ) : (
          <>
            <div className={tableCls.wrap}>
              <table className={tableCls.table}>
                <thead className={tableCls.head}>
                  <tr>
                    <th className={tableCls.th}>Type</th>
                    <th className={tableCls.th}>Device</th>
                    <th className={tableCls.th}>Status</th>
                    <th className={tableCls.th}>Payload</th>
                    <th className={tableCls.th}>Created</th>
                    <th className={tableCls.th}>Acked</th>
                    <th className={tableCls.th}>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.commands ?? []).map((c) => (
                    <tr key={c.id} className={tableCls.row}>
                      <td className="px-5 py-3.5">
                        <span className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-xs text-foreground">
                          {c.type}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-xs">
                        <Link href={`/installations/${c.machine_id}`} className="text-foreground hover:text-accent">
                          {c.nickname ?? c.hostname ?? `${c.machine_id.slice(0, 10)}…`}
                        </Link>
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge className={STATUS_STYLE[c.status] ?? ''}>{c.status}</Badge>
                      </td>
                      <td
                        className="px-5 py-3.5 text-muted-foreground text-xs font-mono max-w-48 truncate"
                        title={c.payload ? JSON.stringify(c.payload) : undefined}
                      >
                        {c.payload ? JSON.stringify(c.payload) : '-'}
                      </td>
                      <td className="px-5 py-3.5 text-muted-foreground text-xs whitespace-nowrap">
                        {fmtRelative(c.created_at)}
                      </td>
                      <td className="px-5 py-3.5 text-muted-foreground text-xs whitespace-nowrap">
                        {fmtRelative(c.acked_at)}
                      </td>
                      <td
                        className="px-5 py-3.5 text-muted-foreground text-xs max-w-48 truncate"
                        title={c.result ?? undefined}
                      >
                        {c.result ?? '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {(data?.commands.length ?? 0) === 0 && (
              <EmptyState icon={TerminalSquare}>
                No commands yet. Send one from a device page, or broadcast a message.
              </EmptyState>
            )}
          </>
        )}
      </Card>

      <Modal open={broadcastOpen} onClose={() => setBroadcastOpen(false)} title="Broadcast to all installations">
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            This queues a popup message for every registered device. Each shows it on its next heartbeat.
          </p>
          <Field label="Title">
            <Input value={title} onChange={setTitle} placeholder="Notice from Kodernet" />
          </Field>
          <Field label="Message">
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={4}
              className="w-full resize-none rounded-xl bg-field px-3 py-2.5 text-sm leading-relaxed text-foreground outline-none ring-1 ring-inset ring-border focus:ring-2 focus:ring-ring"
            />
          </Field>
          <Field label="Severity">
            <Select value={severity} onChange={setSeverity}>
              <option value="info">Info</option>
              <option value="warning">Warning</option>
              <option value="critical">Critical</option>
            </Select>
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setBroadcastOpen(false)}>
              Cancel
            </Button>
            <Button onClick={broadcast} disabled={busy || !body.trim()}>
              Send to everyone
            </Button>
          </div>
        </div>
      </Modal>

      <Toast toast={toast} />
    </Page>
  )
}
