'use client'

import { Receipt, Smartphone, Store, Users, Wallet } from 'lucide-react'
import { usePolling } from '@/components/hooks'
import {
  Card,
  ErrorState,
  OnlineDot,
  Page,
  PageHeader,
  Spinner,
  StatCard,
  tableCls,
} from '@/components/ui'
import { fmtMoney, fmtNumber, fmtRelative } from '@/lib/format.ts'

interface MobileDevice {
  device_id: string
  shop_name: string | null
  platform: string | null
  app_version: string | null
  ip_address: string | null
  sales_today: number
  revenue_today: string | null
  sales_total: number
  revenue_total: string | null
  product_count: number
  customer_count: number
  first_seen_at: string
  last_seen_at: string
  is_recent: boolean
}

interface Payload {
  devices: MobileDevice[]
  summary: {
    devices: number
    sales_today: number
    revenue_today: string | null
    customers: number
  }
}

export default function MobileDevicesPage() {
  const { data, loading, error, reload } = usePolling<Payload>('/api/admin/mobile-devices', 60_000)

  if (loading && !data) return <Spinner />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />

  const devices = data?.devices ?? []
  const summary = data?.summary

  return (
    <Page>
      <PageHeader
        title="Mobile devices"
        sub="Mobile POS shops that send a daily summary. Counts and totals only, no customer details. Refreshes every minute."
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Shops" value={fmtNumber(summary?.devices ?? 0)} icon={Store} />
        <StatCard label="Sales today" value={fmtNumber(summary?.sales_today ?? 0)} icon={Receipt} />
        <StatCard label="Revenue today" value={fmtMoney(summary?.revenue_today)} icon={Wallet} />
        <StatCard
          label="Customers saved"
          value={fmtNumber(summary?.customers ?? 0)}
          sub="Customer records on the phones"
          icon={Users}
        />
      </div>

      <Card className="overflow-hidden">
        <div className={tableCls.wrap}>
          <table className={tableCls.table}>
            <thead className={tableCls.head}>
              <tr>
                <th className={tableCls.th}>Shop</th>
                <th className={tableCls.th}>App</th>
                <th className={`${tableCls.th} text-right`}>Today</th>
                <th className={`${tableCls.th} text-right`}>Revenue today</th>
                <th className={`${tableCls.th} text-right`}>Total sales</th>
                <th className={`${tableCls.th} text-right`}>Customers saved</th>
                <th className={tableCls.th}>Last seen</th>
              </tr>
            </thead>
            <tbody>
              {devices.map((d) => (
                <tr key={d.device_id} className={tableCls.row}>
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-2 font-medium text-foreground">
                      <Smartphone className="h-4 w-4 flex-none text-faint" aria-hidden="true" />
                      {d.shop_name ?? 'Unnamed shop'}
                    </div>
                    <div className="mt-0.5 font-mono text-xs text-faint">
                      {d.device_id.slice(0, 8)}
                    </div>
                  </td>
                  <td className="px-5 py-3.5 text-xs text-muted-foreground">
                    {d.platform ?? '-'}, v{d.app_version ?? '?'}
                  </td>
                  <td className="px-5 py-3.5 text-right tabular-nums">{fmtNumber(d.sales_today)}</td>
                  <td className="px-5 py-3.5 text-right tabular-nums">{fmtMoney(d.revenue_today)}</td>
                  <td className="px-5 py-3.5 text-right tabular-nums">{fmtNumber(d.sales_total)}</td>
                  <td className="px-5 py-3.5 text-right tabular-nums">{fmtNumber(d.customer_count)}</td>
                  <td className="px-5 py-3.5 text-xs">
                    <OnlineDot online={d.is_recent} />
                    <div className="mt-1 text-faint">{fmtRelative(d.last_seen_at)}</div>
                  </td>
                </tr>
              ))}
              {devices.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-sm text-muted-foreground">
                    No mobile shop has sent a summary yet. A shop appears here after it opens the
                    app with internet, and then once a day.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </Page>
  )
}
