'use client'

import { useState, use, Suspense, type ReactNode } from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  CalendarPlus,
  FileDown,
  KeyRound,
  Lock,
  LockOpen,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Store,
  TerminalSquare,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { usePolling } from '@/components/hooks'
import {
  Card,
  Badge,
  Button,
  Input,
  Select,
  Modal,
  Spinner,
  OnlineDot,
  EmptyState,
  Meter,
  StatCard,
  adminFetch,
  Page,
  ErrorState,
  Segmented,
  Field,
  Toast,
  useToast,
  copyText,
  riseV,
  tableCls,
} from '@/components/ui'
import { motion } from 'motion/react'
import { MoneyTrend, MoneyPoint } from '@/components/Chart'
import { fromDbNumeric } from '@/lib/money.ts'
import {
  fmtDateTime,
  fmtRelative,
  fmtDate,
  fmtShortDay,
  fmtMoney,
  fmtNumber,
  fmtBytes,
  fmtUptime,
  isExpired,
  EDITION_LABEL,
  EDITION_STYLE,
  TYPE_LABEL,
  TYPE_STYLE,
  LEVEL_STYLE,
} from '@/lib/format.ts'

interface Installation {
  machine_id: string
  hostname: string | null
  nickname: string | null
  contact_number: string | null
  anydesk_id: string | null
  platform: string | null
  os_version: string | null
  arch: string | null
  cpu_model: string | null
  total_ram_gb: number | null
  app_version: string | null
  ip_address: string | null
  country: string | null
  city: string | null
  created_at: string
  last_seen_at: string
  trial_started_at: string | null
  is_online: boolean
  is_locked: boolean
  lock_reason: string | null
  license_key: string | null
  license_type: string | null
  license_edition: string | null
  license_active: boolean | null
  license_expires_at: string | null
  license_activated_at: string | null
  customer_name: string | null
  installments_paid: number | null
}

interface Stats {
  db_size_mb: number | null
  disk_free_gb: number | null
  disk_total_gb: number | null
  uptime_seconds: number | null
  last_backup_at: string | null
  sales_today: number | null
  revenue_today: string | null
  sales_total: number | null
  revenue_total: string | null
  product_count: number | null
  customer_count: number | null
}

interface PosUser {
  pos_user_id: string
  username: string | null
  name: string | null
  role: string
  active: boolean
  last_login_at: string | null
}

interface PosBranch {
  pos_branch_id: string
  name: string | null
  address: string | null
  phone: string | null
  is_default: boolean
}

interface LogRow {
  id: number
  level: string
  category: string | null
  message: string
  created_at: string
  pos_created_at: string | null
}

interface CommandRow {
  id: number
  type: string
  status: string
  result: string | null
  created_at: string
  acked_at: string | null
}

interface Detail {
  installation: Installation
  stats: Stats | null
  users: PosUser[]
  branches: PosBranch[]
  dailyStats: { date: string; sales_count: number; revenue: string }[]
  logs: LogRow[]
  commands: CommandRow[]
}

const TABS = ['Overview', 'POS Users', 'Branches', 'Sales', 'Logs', 'Control'] as const
type Tab = (typeof TABS)[number]

const ROLE_STYLE: Record<string, string> = {
  admin: 'text-violet bg-violet/12 ring-1 ring-violet/25',
  manager: 'text-info bg-info/12 ring-1 ring-info/25',
  cashier: 'text-foreground bg-faint/15 ring-1 ring-faint/30',
}

type PageProps = { params: Promise<{ machineId: string }> }

/** The URL parameter is only known at request time, so it is read inside Suspense. */
export default function InstallationDetailPage({ params }: PageProps) {
  return (
    <Suspense fallback={<Spinner />}>
      <InstallationDetail params={params} />
    </Suspense>
  )
}

function InstallationDetail({ params }: PageProps) {
  const { machineId } = use(params)
  const [tab, setTab] = useState<Tab>('Overview')
  // Logs tab polls fast for a live feel; the rest of the page is slower.
  const { data, loading, error, reload } = usePolling<Detail>(
    `/api/admin/installations/${machineId}`,
    tab === 'Logs' ? 10_000 : 30_000,
  )

  const [busy, setBusy] = useState(false)
  const [msgOpen, setMsgOpen] = useState(false)
  const [lockOpen, setLockOpen] = useState(false)
  const [msgTitle, setMsgTitle] = useState('')
  const [msgBody, setMsgBody] = useState('')
  const [msgSeverity, setMsgSeverity] = useState('info')
  const [lockReason, setLockReason] = useState('')
  const [draft, setDraft] = useState<Partial<Record<'nickname' | 'contact_number' | 'anydesk_id', string>>>({})
  const [logLevel, setLogLevel] = useState<'all' | 'critical' | 'error' | 'warn' | 'info'>('all')
  const [extendOpen, setExtendOpen] = useState(false)
  const [extendDays, setExtendDays] = useState('7')
  const [toast, say] = useToast()

  if (loading && !data) return <Spinner />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  const inst = data.installation
  const stats = data.stats
  const name = inst.nickname ?? inst.hostname ?? machineId.slice(0, 12)

  const sendCommand = async (type: string, payload?: Record<string, unknown>) => {
    setBusy(true)
    try {
      await adminFetch('/api/admin/commands', {
        method: 'POST',
        body: JSON.stringify({ machine_ids: [machineId], type, payload }),
      })
      say('Command queued. The device picks it up on its next check-in.')
      reload()
    } catch (e) {
      say(e instanceof Error ? e.message : 'Command failed')
    } finally {
      setBusy(false)
    }
  }

  const saveDetails = async () => {
    setBusy(true)
    try {
      await adminFetch(`/api/admin/installations/${machineId}`, {
        method: 'PATCH',
        body: JSON.stringify(draft),
      })
      reload()
      setDraft({})
      say('Details saved')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not save the details')
    } finally {
      setBusy(false)
    }
  }

  const diskPct =
    stats?.disk_total_gb && stats?.disk_free_gb
      ? ((stats.disk_total_gb - stats.disk_free_gb) / stats.disk_total_gb) * 100
      : null

  const salesPoints: MoneyPoint[] = data.dailyStats.map((d) => ({
    label: fmtShortDay(d.date),
    cents: fromDbNumeric(d.revenue),
    secondary: { label: 'Sales', value: fmtNumber(d.sales_count) },
  }))

  const visibleLogs = data.logs.filter((l) => logLevel === 'all' || l.level === logLevel)

  return (
    <Page>
      {/* Header */}
      <motion.div variants={riseV} className="space-y-3">
        <Link
          href="/installations"
          className="inline-flex items-center gap-1.5 rounded-full text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          All installations
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h1 className="flex flex-wrap items-center gap-3 text-[28px] font-semibold leading-[1.1] tracking-[-0.03em] sm:text-[32px]">
              <span className="min-w-0 break-words">{name}</span>
              {inst.is_locked && (
                <Badge className="gap-1 text-bad bg-bad/12">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  Locked
                </Badge>
              )}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
              <OnlineDot online={inst.is_online} />
              <span>Last seen {fmtRelative(inst.last_seen_at)}</span>
              <button
                type="button"
                onClick={() => copyText(machineId, say, 'Machine ID copied')}
                title="Copy machine ID"
                className="rounded-md font-mono text-xs hover:text-foreground"
              >
                {machineId.slice(0, 24)}…
              </button>
            </div>
          </div>
        </div>
      </motion.div>

      {inst.is_locked && (
        <Card className="flex items-start gap-3 p-4 ring-1 ring-inset ring-bad/30">
          <span
            className="grid h-9 w-9 flex-none place-items-center rounded-full bg-bad/12 text-bad"
            aria-hidden="true"
          >
            <Lock className="h-4 w-4" />
          </span>
          <div>
            <p className="text-sm font-medium text-bad">This installation is remotely locked.</p>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Reason shown to the customer: {inst.lock_reason || 'none given'}
            </p>
          </div>
        </Card>
      )}

      {/* Tabs */}
      <motion.div variants={riseV}>
        <Segmented
          id="device-tab"
          label="Device sections"
          options={TABS.map((t) => ({ id: t, label: t }))}
          value={tab}
          onChange={setTab}
        />
      </motion.div>

      {/* ── OVERVIEW ── */}
      {tab === 'Overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <StatCard
              hero
              label="Revenue today"
              value={fmtMoney(stats?.revenue_today)}
              sub={`${stats?.sales_today ?? 0} sales`}
            />
            <StatCard
              label="Lifetime revenue"
              value={fmtMoney(stats?.revenue_total)}
              sub={`${fmtNumber(stats?.sales_total)} sales`}
            />
            <StatCard
              label="Database size"
              value={fmtBytes(stats?.db_size_mb)}
              sub={`${fmtNumber(stats?.product_count)} products`}
            />
            <StatCard label="Uptime" value={fmtUptime(stats?.uptime_seconds)} sub={`App v${inst.app_version ?? '?'}`} />
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <Card className="p-5 space-y-3">
              <h2 className="text-[17px] font-medium tracking-[-0.02em]">Device</h2>
              <dl className="text-sm space-y-2">
                <Row label="Hostname" value={inst.hostname} />
                <Row label="Platform" value={[inst.platform, inst.arch, inst.os_version].filter(Boolean).join(' ')} />
                <Row label="CPU" value={inst.cpu_model} />
                <Row label="RAM" value={inst.total_ram_gb ? `${inst.total_ram_gb} GB` : null} />
                <Row label="IP address" value={inst.ip_address} mono />
                <Row
                  label="Location"
                  value={inst.city && inst.country ? `${inst.city}, ${inst.country}` : inst.country}
                />
                <Row label="First registered" value={fmtDate(inst.created_at)} />
                <Row label="Last backup" value={stats?.last_backup_at ? fmtRelative(stats.last_backup_at) : 'Never'} />
              </dl>

              <form
                className="border-t border-border pt-4"
                onSubmit={(e) => {
                  e.preventDefault()
                  void saveDetails()
                }}
              >
                <Field label="Nickname" hint="Only admins see this label.">
                  <Input
                    value={draft.nickname ?? inst.nickname ?? ''}
                    onChange={(v) => setDraft((d) => ({ ...d, nickname: v }))}
                    placeholder="Colombo main shop"
                  />
                </Field>
                <Field label="Contact number">
                  <Input
                    type="tel"
                    value={draft.contact_number ?? inst.contact_number ?? ''}
                    onChange={(v) => setDraft((d) => ({ ...d, contact_number: v }))}
                    placeholder="077 123 4567"
                  />
                </Field>
                <Field label="AnyDesk ID">
                  <Input
                    value={draft.anydesk_id ?? inst.anydesk_id ?? ''}
                    onChange={(v) => setDraft((d) => ({ ...d, anydesk_id: v }))}
                    placeholder="123 456 789"
                  />
                </Field>
                <Button type="submit" disabled={busy || Object.keys(draft).length === 0} variant="secondary">
                  Save
                </Button>
              </form>
            </Card>

            <div className="space-y-4">
              <Card className="p-5 space-y-3">
                <h2 className="text-[17px] font-medium tracking-[-0.02em]">License</h2>
                {inst.license_key ? (
                  <dl className="text-sm space-y-2">
                    <Row label="Key" value={inst.license_key} mono />
                    <Row label="Customer" value={inst.customer_name} />
                    {inst.license_edition && (
                      <Row
                        label="Edition"
                        value={
                          <Badge className={EDITION_STYLE[inst.license_edition] ?? ''}>
                            {EDITION_LABEL[inst.license_edition] ?? inst.license_edition}
                          </Badge>
                        }
                      />
                    )}
                    <Row
                      label="Type"
                      value={
                        <Badge className={TYPE_STYLE[inst.license_type ?? ''] ?? ''}>
                          {TYPE_LABEL[inst.license_type ?? ''] ?? inst.license_type}
                        </Badge>
                      }
                    />
                    <Row label="Activated" value={fmtDate(inst.license_activated_at)} />
                    <Row
                      label="Expires"
                      value={
                        inst.license_type === 'lifetime' ? (
                          <span className="text-violet">Never</span>
                        ) : inst.license_expires_at ? (
                          <span className={isExpired(inst.license_expires_at) ? 'text-alert' : ''}>
                            {fmtDate(inst.license_expires_at)}
                          </span>
                        ) : null
                      }
                    />
                    <Row label="Installments" value={`${inst.installments_paid ?? 0} paid`} />
                  </dl>
                ) : (
                  <div className="text-sm text-muted-foreground">
                    <p>No license. Running on trial.</p>
                    <p className="text-faint text-xs mt-1">Trial started {fmtDate(inst.trial_started_at)}</p>
                  </div>
                )}
              </Card>

              <Card className="p-5 space-y-3">
                <h2 className="text-[17px] font-medium tracking-[-0.02em]">Storage</h2>
                {diskPct !== null ? (
                  <>
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">Disk used</span>
                      <span className="tabular-nums">{diskPct.toFixed(0)}%</span>
                    </div>
                    <Meter pct={diskPct} color={diskPct > 90 ? 'bg-bad' : diskPct > 75 ? 'bg-warn' : 'bg-accent'} />
                    <p className="text-xs text-muted-foreground">
                      {stats?.disk_free_gb?.toFixed(1)} GB free of {stats?.disk_total_gb?.toFixed(1)} GB
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-faint">No storage data reported yet.</p>
                )}
                <div className="pt-2 border-t border-border text-sm flex justify-between">
                  <span className="text-muted-foreground">POS database</span>
                  <span className="tabular-nums">{fmtBytes(stats?.db_size_mb)}</span>
                </div>
              </Card>
            </div>
          </div>
        </div>
      )}

      {/* ── POS USERS ── */}
      {tab === 'POS Users' && (
        <Card className="overflow-hidden">
          <div className="px-5 pb-3 pt-5">
            <h2 className="text-[17px] font-medium tracking-[-0.02em]">Registered users ({data.users.length})</h2>
            <p className="text-xs text-muted-foreground">Accounts that exist inside this POS installation</p>
          </div>
          <div className={tableCls.wrap}>
            <table className={tableCls.table}>
              <thead className={tableCls.head}>
                <tr>
                  <th className={tableCls.th}>Name</th>
                  <th className={tableCls.th}>Username</th>
                  <th className={tableCls.th}>Role</th>
                  <th className={tableCls.th}>Status</th>
                  <th className={tableCls.th}>Last login</th>
                </tr>
              </thead>
              <tbody>
                {data.users.map((u) => (
                  <tr key={u.pos_user_id} className={tableCls.row}>
                    <td className="px-5 py-3 text-foreground">{u.name}</td>
                    <td className="px-5 py-3 text-muted-foreground font-mono text-xs">{u.username}</td>
                    <td className="px-5 py-3">
                      <Badge className={ROLE_STYLE[u.role] ?? ROLE_STYLE.cashier}>{u.role}</Badge>
                    </td>
                    <td className="px-5 py-3">
                      {u.active ? (
                        <span className="text-ok text-xs">Active</span>
                      ) : (
                        <span className="text-faint text-xs">Disabled</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-muted-foreground text-xs">{fmtRelative(u.last_login_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.users.length === 0 && (
            <EmptyState icon={Users}>No users reported yet. They sync on the next heartbeat.</EmptyState>
          )}
        </Card>
      )}

      {/* ── BRANCHES ── */}
      {tab === 'Branches' && (
        <Card className="overflow-hidden">
          <div className="px-5 pb-3 pt-5">
            <h2 className="text-[17px] font-medium tracking-[-0.02em]">Branches ({data.branches.length})</h2>
          </div>
          <div className={tableCls.wrap}>
            <table className={tableCls.table}>
              <thead className={tableCls.head}>
                <tr>
                  <th className={tableCls.th}>Name</th>
                  <th className={tableCls.th}>Address</th>
                  <th className={tableCls.th}>Phone</th>
                  <th className={tableCls.th}>
                    <span className="sr-only">Default</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.branches.map((b) => (
                  <tr key={b.pos_branch_id} className={tableCls.row}>
                    <td className="px-5 py-3 text-foreground">{b.name}</td>
                    <td className="px-5 py-3 text-muted-foreground text-xs">{b.address ?? '-'}</td>
                    <td className="px-5 py-3 text-muted-foreground text-xs">{b.phone ?? '-'}</td>
                    <td className="px-5 py-3">
                      {b.is_default && <Badge className="text-ok bg-ok/12 ring-1 ring-ok/25">Default</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.branches.length === 0 && (
            <EmptyState icon={Store}>No branches reported. The multi-branch module may be off.</EmptyState>
          )}
        </Card>
      )}

      {/* ── SALES ── */}
      {tab === 'Sales' && (
        <Card className="p-5">
          <h2 className="text-[17px] font-medium tracking-[-0.02em]">Daily revenue</h2>
          <p className="mb-4 text-xs text-muted-foreground">Last 30 days. Hover a day for its sale count.</p>
          <MoneyTrend data={salesPoints} height={220} />
        </Card>
      )}

      {/* ── LOGS ── */}
      {tab === 'Logs' && (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-4 pt-5">
            <div>
              <h2 className="text-[17px] font-medium tracking-[-0.02em]">Live log stream</h2>
              <p className="text-xs text-muted-foreground">Latest 100 entries. Refreshes every 10 seconds.</p>
            </div>
            <Segmented
              id="device-log-level"
              label="Filter by level"
              value={logLevel}
              onChange={setLogLevel}
              options={[
                { id: 'all', label: 'All' },
                { id: 'critical', label: 'Critical' },
                { id: 'error', label: 'Error' },
                { id: 'warn', label: 'Warning' },
                { id: 'info', label: 'Info' },
              ]}
            />
          </div>
          <ol className="scroll-thin max-h-[600px] divide-y divide-border overflow-y-auto border-t border-border">
            {visibleLogs.map((l) => (
              <li
                key={l.id}
                className="grid grid-cols-[auto_1fr] items-start gap-x-3 gap-y-1 px-5 py-3 text-sm transition-colors hover:bg-accent-soft/60 md:grid-cols-[150px_76px_72px_1fr]"
              >
                <span className="font-mono text-xs leading-5 text-faint">
                  {fmtDateTime(l.pos_created_at ?? l.created_at)}
                </span>
                <span className="justify-self-end md:justify-self-start">
                  <Badge className={LEVEL_STYLE[l.level]}>{l.level}</Badge>
                </span>
                <span className="hidden truncate text-xs leading-5 text-muted-foreground md:block">
                  {l.category ?? ''}
                </span>
                <span className="col-span-2 min-w-0 break-words text-foreground md:col-span-1">{l.message}</span>
              </li>
            ))}
          </ol>
          {visibleLogs.length === 0 && <EmptyState icon={ScrollText}>No log entries at this level.</EmptyState>}
        </Card>
      )}

      {/* ── CONTROL ── */}
      {tab === 'Control' && (
        <div className="space-y-4">
          <Card className="p-5 space-y-4">
            <div>
              <h2 className="text-[17px] font-medium tracking-[-0.02em]">Remote control</h2>
              <p className="text-xs text-muted-foreground">
                Commands wait in a queue. The device picks them up on its next check-in, within about 5 minutes.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {inst.is_locked ? (
                <ControlAction
                  icon={LockOpen}
                  title="Unlock application"
                  desc="Restore normal access on this device."
                  action={
                    <Button onClick={() => sendCommand('unlock')} disabled={busy}>
                      Unlock
                    </Button>
                  }
                />
              ) : (
                <ControlAction
                  icon={Lock}
                  tone="bad"
                  title="Lock application"
                  desc="Blocks the POS with a full-screen notice."
                  action={
                    <Button variant="danger" onClick={() => setLockOpen(true)} disabled={busy}>
                      Lock
                    </Button>
                  }
                />
              )}

              <ControlAction
                icon={MessageSquare}
                title="Send message"
                desc="Show a popup inside the POS."
                action={
                  <Button variant="secondary" onClick={() => setMsgOpen(true)}>
                    Compose
                  </Button>
                }
              />

              <ControlAction
                icon={RefreshCw}
                title="Force sync"
                desc="Ask the device to re-send telemetry now."
                action={
                  <Button variant="secondary" onClick={() => sendCommand('force_sync')} disabled={busy}>
                    Force sync
                  </Button>
                }
              />

              <ControlAction
                icon={FileDown}
                title="Request logs"
                desc="Flush the device's buffered log queue."
                action={
                  <Button variant="secondary" onClick={() => sendCommand('request_logs')} disabled={busy}>
                    Request
                  </Button>
                }
              />

              <ControlAction
                icon={RotateCcw}
                title="Reset trial"
                desc="Restart the 3-day trial window."
                action={
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => confirm('Reset the trial on this device?') && sendCommand('reset_trial')}
                  >
                    Reset
                  </Button>
                }
              />

              <ControlAction
                icon={CalendarPlus}
                title="Extend trial"
                desc="Grant extra trial days."
                action={
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      setExtendDays('7')
                      setExtendOpen(true)
                    }}
                  >
                    Extend
                  </Button>
                }
              />

              {inst.license_key && (
                <ControlAction
                  icon={KeyRound}
                  tone="bad"
                  title="Deactivate license"
                  desc="Revoke this key. The POS falls back to the activation screen."
                  action={
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() =>
                        confirm(`Deactivate ${inst.license_key}? The customer will lose access.`) &&
                        sendCommand('deactivate_license')
                      }
                    >
                      Deactivate
                    </Button>
                  }
                />
              )}
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="px-5 pb-3 pt-5">
              <h2 className="text-[17px] font-medium tracking-[-0.02em]">Command history</h2>
            </div>
            <div className={tableCls.wrap}>
              <table className={tableCls.table}>
                <thead className={tableCls.head}>
                  <tr>
                    <th className={tableCls.th}>Type</th>
                    <th className={tableCls.th}>Status</th>
                    <th className={tableCls.th}>Created</th>
                    <th className={tableCls.th}>Acked</th>
                    <th className={tableCls.th}>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {data.commands.map((c) => (
                    <tr key={c.id} className={tableCls.row}>
                      <td className="px-5 py-3">
                        <span className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-xs text-foreground">
                          {c.type}
                        </span>
                      </td>
                      <td className="px-5 py-3">
                        <CommandStatus status={c.status} />
                      </td>
                      <td className="px-5 py-3 text-muted-foreground text-xs">{fmtRelative(c.created_at)}</td>
                      <td className="px-5 py-3 text-muted-foreground text-xs">{fmtRelative(c.acked_at)}</td>
                      <td className="px-5 py-3 text-muted-foreground text-xs">{c.result ?? '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.commands.length === 0 && (
              <EmptyState icon={TerminalSquare}>No commands sent to this device yet.</EmptyState>
            )}
          </Card>
        </div>
      )}

      {/* Lock modal */}
      <Modal open={lockOpen} onClose={() => setLockOpen(false)} title="Lock this installation">
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            The POS shows a full-screen lock as soon as it checks in. The license key is kept, so unlocking restores
            access straight away.
          </p>
          <Field label="Reason shown to the customer">
            <Input
              value={lockReason}
              onChange={setLockReason}
              placeholder="Payment overdue. Please contact Kodernet."
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setLockOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={async () => {
                await sendCommand('lock', { reason: lockReason })
                setLockOpen(false)
                setLockReason('')
              }}
            >
              Lock device
            </Button>
          </div>
        </div>
      </Modal>

      {/* Message modal */}
      <Modal open={msgOpen} onClose={() => setMsgOpen(false)} title="Send message to device">
        <div className="space-y-4">
          <Field label="Title">
            <Input value={msgTitle} onChange={setMsgTitle} placeholder="Notice from Kodernet" />
          </Field>
          <Field label="Message">
            <textarea
              value={msgBody}
              onChange={(e) => setMsgBody(e.target.value)}
              rows={4}
              className="w-full resize-none rounded-xl bg-field px-3 py-2.5 text-sm leading-relaxed text-foreground outline-none ring-1 ring-inset ring-border focus:ring-2 focus:ring-ring"
            />
          </Field>
          <Field label="Severity">
            <Select value={msgSeverity} onChange={setMsgSeverity}>
              <option value="info">Info</option>
              <option value="warning">Warning</option>
              <option value="critical">Critical</option>
            </Select>
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setMsgOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={busy || !msgBody.trim()}
              onClick={async () => {
                await sendCommand('message', { title: msgTitle, body: msgBody, severity: msgSeverity })
                setMsgOpen(false)
                setMsgTitle('')
                setMsgBody('')
              }}
            >
              Send
            </Button>
          </div>
        </div>
      </Modal>

      {/* Extend trial modal */}
      <Modal open={extendOpen} onClose={() => setExtendOpen(false)} title="Extend the trial" width="max-w-sm">
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault()
            const days = Number(extendDays)
            if (!Number.isInteger(days) || days < 1) return
            await sendCommand('extend_trial', { days })
            setExtendOpen(false)
          }}
        >
          <Field label="Extra days" hint="Whole days, 1 or more.">
            <Input type="number" min={1} max={365} value={extendDays} onChange={setExtendDays} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setExtendOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !(Number(extendDays) >= 1)}>
              Extend trial
            </Button>
          </div>
        </form>
      </Modal>

      <Toast toast={toast} />
    </Page>
  )
}

function Row({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground shrink-0">{label}</dt>
      <dd className={`text-foreground text-right min-w-0 truncate ${mono ? 'font-mono text-xs' : ''}`}>
        {value || <span className="text-faint">-</span>}
      </dd>
    </div>
  )
}

function ControlAction({
  icon: Icon,
  title,
  desc,
  action,
  tone,
}: {
  icon: LucideIcon
  title: string
  desc: string
  action: ReactNode
  tone?: 'bad'
}) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-surface p-4">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className={`grid h-9 w-9 flex-none place-items-center rounded-full ${
            tone === 'bad' ? 'bg-bad/12 text-bad' : 'bg-accent-soft text-accent'
          }`}
        >
          <Icon className="h-4 w-4" strokeWidth={1.9} />
        </span>
        <div>
          <p className="text-sm font-medium text-foreground">{title}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{desc}</p>
        </div>
      </div>
      <div className="mt-auto">{action}</div>
    </div>
  )
}

function CommandStatus({ status }: { status: string }) {
  const styles: Record<string, string> = {
    pending: 'text-warn bg-warn/12 ring-1 ring-warn/25',
    delivered: 'text-info bg-info/12 ring-1 ring-info/25',
    acked: 'text-ok bg-ok/12 ring-1 ring-ok/25',
    failed: 'text-bad bg-bad/12 ring-1 ring-bad/25',
  }
  return <Badge className={styles[status] ?? ''}>{status}</Badge>
}
