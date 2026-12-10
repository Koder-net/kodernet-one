import { NextRequest, NextResponse } from 'next/server'
import { sql } from '@/lib/db.ts'
import { isAuthorized } from '@/lib/auth.ts'
import { normalizeDbMoneyOrNull } from '@/lib/format.ts'

/**
 * Mobile POS shops that sent a summary. Telemetry only: counts and totals, no
 * customer names or phone numbers (Q21).
 */
export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Money columns stay NUMERIC strings and are normalized through Cents (5.1).
  const rows = await sql<{
    revenue_today: string | null
    revenue_total: string | null
    [key: string]: unknown
  }>`
    SELECT
      device_id, shop_name, platform, app_version, ip_address,
      sales_today, revenue_today, sales_total, revenue_total,
      product_count, customer_count, first_seen_at, last_seen_at,
      (last_seen_at > NOW() - INTERVAL '48 hours') AS is_recent
    FROM mobile_devices
    ORDER BY last_seen_at DESC
  `

  const [summary] = await sql<{
    devices: number
    sales_today: number
    revenue_today: string | null
    customers: number
  }>`
    SELECT
      COUNT(*)::int AS devices,
      COALESCE(SUM(sales_today), 0)::int AS sales_today,
      COALESCE(SUM(revenue_today), 0) AS revenue_today,
      COALESCE(SUM(customer_count), 0)::int AS customers
    FROM mobile_devices
  `

  const devices = rows.map((row) => ({
    ...row,
    revenue_today: normalizeDbMoneyOrNull(row.revenue_today),
    revenue_total: normalizeDbMoneyOrNull(row.revenue_total),
  }))

  return NextResponse.json({
    devices,
    summary: {
      devices: summary?.devices ?? 0,
      sales_today: summary?.sales_today ?? 0,
      revenue_today: normalizeDbMoneyOrNull(summary?.revenue_today ?? null),
      customers: summary?.customers ?? 0,
    },
  })
}
