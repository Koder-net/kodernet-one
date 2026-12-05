'use client'

import { useState } from 'react'
import Link from 'next/link'
import { usePolling } from '@/components/hooks'
import { Activity, AlertTriangle, BellOff, Clock3, KeyRound, Lock, Monitor, TrendingUp, Wifi } from 'lucide-react'
import { Card, CardHeader, Input, StatCard, Badge, Spinner, Page, PageHeader, ErrorState, EmptyState, tableCls } from '@/components/ui'
import { AreaTrend, MoneyTrend, BarList, Point, MoneyPoint } from '@/components/Chart'
import type { ProfitApiReport } from '@/lib/db/profit.ts'
import { fromDbNumeric } from '@/lib/money.ts'
import {
  fmtMoney,
  fmtCompactRs,
  fmtNumber,
  fmtRelative,
  fmtDate,
  fmtShortDay,
  fmtBytes,
  TYPE_LABEL,
  EDITION_LABEL,
  LEVEL_STYLE,
} from '@/lib/format.ts'

interface Overview {
  fleet: { total_installs: number; online_now: number; offline_48h: number; locked_count: number }
  licenses: { total_keys: number; active: number; unused: number; expired: number; deactivated: number }
  revenue: {
    fleet_revenue_today: string
    fleet_revenue_total: string
    fleet_sales_today: number
    fleet_db_mb: number
  }
  expiringSoon: { id?: number; key: string; customer_name: string | null; type: string; edition?: string; expires_at: string }[]
  staleDevices: { machine_id: string; hostname: string | null; nickname: string | null; last_seen_at: string }[]
  recentErrors: {
    id: number
    machine_id: string
    level: string
    message: string
    created_at: string
    hostname: string | null
    nickname: string | null
  }[]
  revenueTrend: { date: string; revenue: string; sales: number }[]
  activationTrend: { date: string; count: number }[]
  versionSpread: { version: string; count: number }[]
  recentActions: { action: string; target: string | null; created_at: string }[]
}

export default function DashboardPage() {
  const [selectedMonth, setSelectedMonth] = useState('')
  const { data, loading, error, reload } = usePolling<Overview>('/api/admin/overview', 30_000)
  const profitUrl = selectedMonth ? `/api/admin/profit?month=${encodeURIComponent(selectedMonth)}` : '/api/admin/profit'
  const profitRes = usePolling<{ report: ProfitApiReport }>(profitUrl, 30_000)
  const activeMonth = selectedMonth || profitRes.data?.report.month || ''

  if (loading && !data) return <Spinner />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />
  if (!data) return null

  const revenuePoints: MoneyPoint[] = data.revenueTrend.map((d) => ({
    label: fmtShortDay(d.date),
    cents: fromDbNumeric(d.revenue),
    secondary: { label: 'Sales', value: fmtNumber(d.sales) },
  }))

  const activationPoints: Point[] = data.activationTrend.map((d) => ({
    label: fmtShortDay(d.date),
    value: d.count,
  }))

  const volume: { label: string; value: string; exact?: string; sub?: string }[] = [
    {
      label: 'Fleet revenue today',
      value: fmtCompactRs(fromDbNumeric(data.revenue.fleet_revenue_today)),
      exact: fmtMoney(data.revenue.fleet_revenue_today),
      sub: `${fmtNumber(data.revenue.fleet_sales_today)} sales`,
    },
    {
      label: 'Fleet revenue, lifetime',
      value: fmtCompactRs(fromDbNumeric(data.revenue.fleet_revenue_total)),
      exact: fmtMoney(data.revenue.fleet_revenue_total),
    },
    {
      label: 'Keys issued',
      value: fmtNumber(data.licenses.total_keys),
      sub: `${data.licenses.deactivated} deactivated`,
    },
    { label: 'Total database size', value: fmtBytes(data.revenue.fleet_db_mb), sub: 'Across all installs' },
  ]

  const rowLink =
    'flex items-center justify-between gap-3 rounded-xl px-2.5 py-2 -mx-2.5 text-sm transition-colors hover:bg-accent-soft'

  return (
    <Page>
      <PageHeader title="Dashboard" sub="The whole fleet at a glance. Refreshes every 30 seconds.">
        {error && <span className="text-xs text-bad">Last refresh failed</span>}
      </PageHeader>

      {/* Fleet KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard
          hero
          icon={Monitor}
          label="Installations"
          value={fmtNumber(data.fleet.total_installs)}
          sub={`${data.fleet.online_now} online now`}
        />
        <StatCard
          icon={Wifi}
          label="Online now"
          value={fmtNumber(data.fleet.online_now)}
          color="text-ok"
          sub={`${data.fleet.offline_48h} quiet for over 48h`}
        />
        <StatCard
          icon={KeyRound}
          label="Active licenses"
          value={fmtNumber(data.licenses.active)}
          sub={`${data.licenses.unused} unused, ${data.licenses.expired} expired`}
        />
        <StatCard
          icon={Lock}
          label="Locked devices"
          value={fmtNumber(data.fleet.locked_count)}
          color={data.fleet.locked_count > 0 ? 'text-bad' : 'text-foreground'}
          sub="Remotely disabled"
        />
      </div>

      {/* FN4: Profit by product line for the chosen month (renders from FN3) */}
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <CardHeader
            title="Profit by product line"
            sub={`Cash collected (${activeMonth || 'current month'}, D11) minus FIFO hardware COGS (D10) & approved expenses`}
          />
          <div className="flex items-center gap-2">
            <label htmlFor="profit-month" className="text-xs text-muted-foreground">
              Month
            </label>
            <Input
              type="month"
              value={activeMonth}
              onChange={(v) => {
                if (/^20\d\d-\d\d$/.test(v)) setSelectedMonth(v)
              }}
              ariaLabel="Profit month"
              className="w-40"
            />
          </div>
        </div>

        {profitRes.loading && !profitRes.data ? (
          <p className="text-xs text-muted-foreground">Calculating monthly profit…</p>
        ) : profitRes.error && !profitRes.data ? (
          <ErrorState message={profitRes.error} onRetry={profitRes.reload} />
        ) : profitRes.data ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <div className="rounded-2xl bg-surface px-4 py-3">
                <p className="text-xs text-muted-foreground">Cash revenue</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-foreground">
                  {fmtMoney(profitRes.data.report.totalRevenue)}
                </p>
              </div>
              <div className="rounded-2xl bg-surface px-4 py-3">
                <p className="text-xs text-muted-foreground">FIFO hardware COGS</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-muted-foreground">
                  -{fmtMoney(profitRes.data.report.totalCogs)}
                </p>
              </div>
              <div className="rounded-2xl bg-surface px-4 py-3">
                <p className="text-xs text-muted-foreground">Approved expenses</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-muted-foreground">
                  -{fmtMoney(profitRes.data.report.operatingExpenses)}
                </p>
              </div>
              <div className="rounded-2xl bg-accent-soft px-4 py-3">
                <p className="flex items-center gap-1 text-xs text-muted-foreground">
                  <TrendingUp className="h-3.5 w-3.5" /> Net profit
                </p>
                <p
                  className={`mt-1 text-lg font-semibold tabular-nums ${
                    fromDbNumeric(profitRes.data.report.netProfit) >= BigInt(0) ? 'text-good' : 'text-bad'
                  }`}
                >
                  {fmtMoney(profitRes.data.report.netProfit)}
                </p>
              </div>
              <div className="rounded-2xl bg-surface px-4 py-3">
                <p className="text-xs text-muted-foreground">Open receivables (D11)</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-warn">
                  {fmtMoney(profitRes.data.report.receivables.totalReceivables)}
                </p>
                <p className="text-[11px] text-faint">
                  Inv {fmtMoney(profitRes.data.report.receivables.unpaidInvoices)} · Chg{' '}
                  {fmtMoney(profitRes.data.report.receivables.unpaidCharges)}
                </p>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-border">
              <table className={tableCls.table}>
                <thead className={tableCls.head}>
                  <tr>
                    <th className={tableCls.th}>Product line</th>
                    <th className={`${tableCls.th} text-right`}>Cash revenue</th>
                    <th className={`${tableCls.th} text-right`}>FIFO COGS</th>
                    <th className={`${tableCls.th} text-right`}>Gross profit</th>
                  </tr>
                </thead>
                <tbody>
                  {profitRes.data.report.byLine.map((row) => (
                    <tr key={row.line} className={tableCls.row}>
                      <td className="px-4 py-2.5 font-medium text-foreground">{row.label}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-foreground">{fmtMoney(row.revenue)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-muted-foreground">
                        {fromDbNumeric(row.cogs) > BigInt(0) ? `-${fmtMoney(row.cogs)}` : '—'}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-semibold tabular-nums ${
                          fromDbNumeric(row.grossProfit) >= BigInt(0) ? 'text-foreground' : 'text-bad'
                        }`}
                      >
                        {fmtMoney(row.grossProfit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {profitRes.data.report.expensesByCategory.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="font-semibold uppercase tracking-wide">Expenses:</span>
                {profitRes.data.report.expensesByCategory.map((cat) => (
                  <span key={cat.categoryName} className="rounded-full bg-surface px-2.5 py-1 text-foreground">
                    {cat.categoryName}: {fmtMoney(cat.amount)}
                  </span>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </Card>

      <div className="grid gap-3 sm:gap-4 xl:grid-cols-12">
        <Card className="p-5 xl:col-span-8">
          <CardHeader title="Fleet revenue" sub="Daily total across all installations, last 30 days" className="mb-4" />
          <MoneyTrend data={revenuePoints} />
        </Card>

        <Card className="flex flex-col p-5 xl:col-span-4">
          <CardHeader title="Business volume" sub="Sales recorded by the fleet" />
          <dl className="mt-4 grid flex-1 grid-cols-2 gap-3 xl:grid-cols-1 xl:content-between">
            {volume.map((v) => (
              <div key={v.label} className="rounded-2xl bg-surface px-4 py-3">
                <dt className="text-xs text-muted-foreground">{v.label}</dt>
                <dd className="mt-1 text-xl font-semibold tracking-[-0.02em] tabular-nums" title={v.exact}>
                  {v.value}
                </dd>
                {(v.sub || v.exact) && <dd className="mt-0.5 text-xs text-faint tabular-nums">{v.sub ?? v.exact}</dd>}
              </div>
            ))}
          </dl>
        </Card>

        <Card className="p-5 xl:col-span-8">
          <CardHeader title="License activations" sub="New activations per day, last 90 days" className="mb-4" />
          <AreaTrend data={activationPoints} height={140} format={(v) => fmtNumber(v)} />
        </Card>

        <Card className="p-5 xl:col-span-4">
          <CardHeader title="App versions" sub="Installations per version" className="mb-4" />
          <BarList
            data={data.versionSpread.map((v) => ({ label: `v${v.version}`, value: v.count }))}
            format={(v) => fmtNumber(v)}
          />
        </Card>
      </div>

      {/* Needs attention */}
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-3">
        <Card className="p-5">
          <CardHeader title="Expiring in 7 days" className="mb-3" />
          {data.expiringSoon.length === 0 ? (
            <EmptyState icon={Clock3}>Nothing expiring soon.</EmptyState>
          ) : (
            <div className="space-y-0.5">
              {data.expiringSoon.map((l) => (
                <Link key={l.id ?? l.key} href="/licenses" className={rowLink}>
                  <div className="min-w-0">
                    <p className="font-mono text-xs text-accent truncate">{l.key}</p>
                    <p className="text-muted-foreground text-xs truncate">
                      {l.customer_name ?? 'No customer'}, {l.edition ? `${EDITION_LABEL[l.edition] ?? l.edition} · ` : ''}{TYPE_LABEL[l.type] ?? l.type}
                    </p>
                  </div>
                  <span className="text-alert text-xs font-medium shrink-0">{fmtDate(l.expires_at)}</span>
                </Link>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5">
          <CardHeader title="Gone quiet" sub="No check-in for over 48 hours" className="mb-3" />
          {data.staleDevices.length === 0 ? (
            <EmptyState icon={BellOff}>Every device has checked in recently.</EmptyState>
          ) : (
            <div className="space-y-0.5">
              {data.staleDevices.map((d) => (
                <Link key={d.machine_id} href={`/installations/${d.machine_id}`} className={rowLink}>
                  <span className="text-foreground truncate">
                    {d.nickname ?? d.hostname ?? d.machine_id.slice(0, 12)}
                  </span>
                  <span className="text-muted-foreground text-xs shrink-0">{fmtRelative(d.last_seen_at)}</span>
                </Link>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5">
          <CardHeader title="Recent errors" className="mb-3" />
          {data.recentErrors.length === 0 ? (
            <EmptyState icon={AlertTriangle}>No errors reported.</EmptyState>
          ) : (
            <div className="space-y-0.5">
              {data.recentErrors.map((l) => (
                <Link
                  key={l.id}
                  href={`/installations/${l.machine_id}`}
                  className="block rounded-xl px-2.5 py-2 -mx-2.5 text-sm transition-colors hover:bg-accent-soft"
                >
                  <div className="flex items-center gap-2">
                    <Badge className={LEVEL_STYLE[l.level]}>{l.level}</Badge>
                    <span className="text-muted-foreground text-xs truncate">
                      {l.nickname ?? l.hostname ?? l.machine_id.slice(0, 10)}
                    </span>
                    <span className="text-faint text-xs ml-auto shrink-0">{fmtRelative(l.created_at)}</span>
                  </div>
                  <p className="text-muted-foreground text-xs truncate mt-1">{l.message}</p>
                </Link>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Admin audit */}
      <Card className="p-5">
        <CardHeader title="Recent admin actions" className="mb-3" />
        {data.recentActions.length === 0 ? (
          <EmptyState icon={Activity}>No actions recorded yet.</EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {data.recentActions.map((a, i) => (
              <li key={i} className="flex items-center gap-3 py-2 text-sm">
                <span className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-xs text-foreground">
                  {a.action}
                </span>
                <span className="text-muted-foreground text-xs truncate">{a.target ?? ''}</span>
                <span className="text-faint text-xs ml-auto shrink-0">{fmtRelative(a.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Page>
  )
}
