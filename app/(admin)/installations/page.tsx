'use client'

import { useState, useMemo } from 'react'
import Link from 'next/link'
import { usePolling } from '@/components/hooks'
import { MonitorX } from 'lucide-react'
import {
  Card,
  Badge,
  Spinner,
  OnlineDot,
  EmptyState,
  Meter,
  Page,
  PageHeader,
  ErrorState,
  Segmented,
  SearchInput,
  tableCls,
} from '@/components/ui'
import { EDITION_LABEL, EDITION_STYLE, fmtRelative, fmtBytes, fmtMoney, isExpired, TYPE_LABEL, TYPE_STYLE } from '@/lib/format.ts'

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
  last_seen_at: string
  is_online: boolean
  is_locked: boolean
  license_key: string | null
  license_type: string | null
  license_edition: string | null
  license_active: boolean | null
  license_expires_at: string | null
  customer_name: string | null
  db_size_mb: number | null
  disk_free_gb: number | null
  disk_total_gb: number | null
  revenue_today: string | null
  pos_user_count: number | null
  branch_count: number | null
  pending_commands: number
  trial_started_at: string | null
}

function statusBadge(i: Installation) {
  if (i.is_locked) return <Badge className="text-bad bg-bad/12 ring-1 ring-bad/25">Locked</Badge>
  if (!i.license_key) return <Badge className="text-warn bg-warn/12 ring-1 ring-warn/25">Trial</Badge>
  if (!i.license_active) return <Badge className="text-bad bg-bad/12 ring-1 ring-bad/25">Deactivated</Badge>
  if (isExpired(i.license_expires_at))
    return <Badge className="text-alert bg-alert/12 ring-1 ring-alert/25">Expired</Badge>
  return <Badge className="text-ok bg-ok/12 ring-1 ring-ok/25">Licensed</Badge>
}

type StatusFilter = 'all' | 'online' | 'offline' | 'licensed' | 'trial' | 'expired' | 'locked'

const STATUS_OPTIONS: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'online', label: 'Online' },
  { id: 'offline', label: 'Offline' },
  { id: 'licensed', label: 'Licensed' },
  { id: 'trial', label: 'Trial' },
  { id: 'expired', label: 'Expired' },
  { id: 'locked', label: 'Locked' },
]

export default function InstallationsPage() {
  const { data, loading, error, reload } = usePolling<{ installations: Installation[] }>(
    '/api/admin/installations',
    20_000,
  )
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<StatusFilter>('all')

  const filtered = useMemo(() => {
    const list = data?.installations ?? []
    return list.filter((i) => {
      const q = search.toLowerCase()
      const matchesSearch =
        !q ||
        [i.hostname, i.nickname, i.machine_id, i.customer_name, i.contact_number, i.anydesk_id, i.license_key, i.city, i.country].some((f) =>
          f?.toLowerCase().includes(q),
        )

      const matchesStatus =
        status === 'all' ||
        (status === 'online' && i.is_online) ||
        (status === 'offline' && !i.is_online) ||
        (status === 'locked' && i.is_locked) ||
        (status === 'trial' && !i.license_key) ||
        (status === 'licensed' && i.license_key && i.license_active && !isExpired(i.license_expires_at)) ||
        (status === 'expired' && isExpired(i.license_expires_at))

      return matchesSearch && matchesStatus
    })
  }, [data, search, status])

  if (loading && !data) return <Spinner />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />

  return (
    <Page>
      <PageHeader
        title="Installations"
        sub={`${filtered.length} of ${data?.installations.length ?? 0} devices. Refreshes every 20 seconds.`}
      />

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search host, customer, phone, key, city"
          className="w-full sm:w-80"
        />
        <Segmented
          id="inst-status"
          label="Filter by status"
          options={STATUS_OPTIONS}
          value={status}
          onChange={setStatus}
        />
      </div>

      <Card className="overflow-hidden">
        <div className={tableCls.wrap}>
          <table className={tableCls.table}>
            <thead className={tableCls.head}>
              <tr>
                <th className={tableCls.th}>Device</th>
                <th className={tableCls.th}>Status</th>
                <th className={tableCls.th}>Customer</th>
                <th className={tableCls.th}>License</th>
                <th className={tableCls.th}>Location</th>
                <th className={tableCls.th}>Storage</th>
                <th className={tableCls.th}>Users</th>
                <th className={`${tableCls.th} text-right`}>Today</th>
                <th className={tableCls.th}>Last seen</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((i) => {
                const diskPct =
                  i.disk_total_gb && i.disk_free_gb
                    ? ((i.disk_total_gb - i.disk_free_gb) / i.disk_total_gb) * 100
                    : null
                return (
                  <tr key={i.machine_id} className={tableCls.row}>
                    <td className="px-5 py-3.5">
                      <Link href={`/installations/${i.machine_id}`} className="block group">
                        <div className="font-medium text-foreground group-hover:text-accent transition-colors flex items-center gap-2">
                          {i.nickname ?? i.hostname ?? 'Unknown'}
                          {i.pending_commands > 0 && (
                            <Badge className="text-info bg-info/12 ring-1 ring-info/25">
                              {i.pending_commands} queued
                            </Badge>
                          )}
                        </div>
                        <div className="text-faint text-xs">
                          {i.platform} {i.arch}, v{i.app_version ?? '?'}
                        </div>
                      </Link>
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="flex flex-col gap-1 items-start">
                        {statusBadge(i)}
                        <span className="text-xs">
                          <OnlineDot online={i.is_online} />
                        </span>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-foreground text-xs">
                      {i.customer_name ?? <span className="text-faint">-</span>}
                      {i.contact_number && <div className="text-muted-foreground">{i.contact_number}</div>}
                      {i.anydesk_id && <div className="text-faint">AnyDesk {i.anydesk_id}</div>}
                    </td>
                    <td className="px-5 py-3.5 text-xs">
                      {i.license_key ? (
                        <>
                          <div className="mb-1 font-mono text-foreground">{i.license_key}</div>
                          <div className="flex flex-wrap gap-1">
                            {i.license_edition && (
                              <Badge className={EDITION_STYLE[i.license_edition] ?? ''}>
                                {EDITION_LABEL[i.license_edition] ?? i.license_edition}
                              </Badge>
                            )}
                            <Badge className={TYPE_STYLE[i.license_type ?? ''] ?? ''}>
                              {TYPE_LABEL[i.license_type ?? ''] ?? i.license_type}
                            </Badge>
                          </div>
                        </>
                      ) : (
                        <span className="text-faint">None</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-muted-foreground">
                      <div>{i.city && i.country ? `${i.city}, ${i.country}` : (i.country ?? 'Unknown')}</div>
                      <div className="text-faint font-mono">{i.ip_address}</div>
                    </td>
                    <td className="px-5 py-3.5 text-xs w-32">
                      <div className="text-muted-foreground">DB {fmtBytes(i.db_size_mb)}</div>
                      {diskPct !== null ? (
                        <>
                          <Meter
                            pct={diskPct}
                            color={diskPct > 90 ? 'bg-bad' : diskPct > 75 ? 'bg-warn' : 'bg-accent'}
                            className="mt-1"
                          />
                          <div className="text-faint mt-0.5">{i.disk_free_gb?.toFixed(0)} GB free</div>
                        </>
                      ) : (
                        <div className="text-faint">-</div>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-muted-foreground">
                      {i.pos_user_count ?? 0} users
                      <div className="text-faint">{i.branch_count ?? 0} branches</div>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-foreground text-right whitespace-nowrap">
                      {fmtMoney(i.revenue_today)}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-muted-foreground whitespace-nowrap">
                      {fmtRelative(i.last_seen_at)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <EmptyState icon={MonitorX}>
              {data?.installations.length
                ? 'No installations match these filters.'
                : 'No device has registered yet. Installations appear here after the POS app first starts.'}
            </EmptyState>
          )}
        </div>
      </Card>
    </Page>
  )
}
