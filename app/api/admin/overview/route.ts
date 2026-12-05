import { NextRequest, NextResponse } from 'next/server'
import { sql } from '@/lib/db.ts'
import { isAuthorized } from '@/lib/auth.ts'
import { displayKeyForLicense } from '@/lib/db/license-lookup.ts'
import { normalizeDbMoney } from '@/lib/format.ts'

export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const [fleet] = await sql`
    SELECT
      COUNT(*)::int AS total_installs,
      COUNT(*) FILTER (WHERE last_seen_at > NOW() - INTERVAL '10 minutes')::int AS online_now,
      COUNT(*) FILTER (WHERE last_seen_at < NOW() - INTERVAL '48 hours')::int AS offline_48h,
      COUNT(*) FILTER (WHERE is_locked)::int AS locked_count
    FROM installations
  `

  const [licenses] = await sql`
    SELECT
      COUNT(*)::int AS total_keys,
      COUNT(*) FILTER (WHERE machine_id IS NOT NULL AND is_active AND (expires_at IS NULL OR expires_at > NOW()))::int AS active,
      COUNT(*) FILTER (WHERE machine_id IS NULL AND is_active)::int AS unused,
      COUNT(*) FILTER (WHERE is_active AND expires_at IS NOT NULL AND expires_at < NOW())::int AS expired,
      COUNT(*) FILTER (WHERE NOT is_active)::int AS deactivated
    FROM licenses
  `

  const [revenueRow] = await sql<{
    fleet_revenue_today: string
    fleet_revenue_total: string
    fleet_sales_today: number
    fleet_db_mb: number
  }>`
    SELECT
      COALESCE(SUM(revenue_today), 0)      AS fleet_revenue_today,
      COALESCE(SUM(revenue_total), 0)      AS fleet_revenue_total,
      COALESCE(SUM(sales_today), 0)::int   AS fleet_sales_today,
      COALESCE(SUM(db_size_mb), 0)::float  AS fleet_db_mb
    FROM installation_stats
  `

  const revenue = {
    fleet_revenue_today: normalizeDbMoney(revenueRow?.fleet_revenue_today ?? '0'),
    fleet_revenue_total: normalizeDbMoney(revenueRow?.fleet_revenue_total ?? '0'),
    fleet_sales_today: revenueRow?.fleet_sales_today ?? 0,
    fleet_db_mb: revenueRow?.fleet_db_mb ?? 0,
  }

  // Licenses expiring in the next 7 days — the main "act now" list
  const expiringRows = await sql<{
    id: number
    key: string
    key_preview: string | null
    customer_name: string | null
    type: string
    edition: string
    expires_at: string
    installments_paid: number
  }>`
    SELECT id, key, key_preview, customer_name, type, edition, expires_at, installments_paid
    FROM licenses
    WHERE is_active AND expires_at IS NOT NULL
      AND expires_at BETWEEN NOW() AND NOW() + INTERVAL '7 days'
    ORDER BY expires_at ASC
    LIMIT 10
  `
  const expiringSoon = expiringRows.map(({ key_preview, ...rest }) => ({
    ...rest,
    key: displayKeyForLicense({ key: rest.key, key_preview }),
  }))

  const staleRows = await sql<{
    machine_id: string
    hostname: string | null
    nickname: string | null
    last_seen_at: string
    license_key: string | null
    license_key_preview: string | null
  }>`
    SELECT i.machine_id, i.hostname, i.nickname, i.last_seen_at, i.license_key,
           l.key_preview AS license_key_preview
    FROM installations i
    LEFT JOIN licenses l
      ON (i.license_key_hash IS NOT NULL AND l.key_hash = i.license_key_hash)
      OR l.key = i.license_key
    WHERE i.last_seen_at < NOW() - INTERVAL '48 hours'
    ORDER BY i.last_seen_at DESC
    LIMIT 10
  `
  const staleDevices = staleRows.map(({ license_key_preview, ...rest }) => ({
    ...rest,
    license_key: rest.license_key
      ? displayKeyForLicense({ key: rest.license_key, key_preview: license_key_preview })
      : null,
  }))

  const recentErrors = await sql`
    SELECT l.id, l.machine_id, l.level, l.category, l.message, l.created_at,
           i.hostname, i.nickname
    FROM remote_logs l
    LEFT JOIN installations i ON i.machine_id = l.machine_id
    WHERE l.level IN ('error', 'critical')
    ORDER BY l.created_at DESC
    LIMIT 10
  `

  // Fleet-wide revenue trend, last 30 days
  const revenueTrendRows = await sql<{ date: string; revenue: string; sales: number }>`
    SELECT date::text AS date,
           COALESCE(SUM(revenue), 0) AS revenue,
           SUM(sales_count)::int AS sales
    FROM daily_stats
    WHERE date > CURRENT_DATE - INTERVAL '30 days'
    GROUP BY date
    ORDER BY date ASC
  `

  const revenueTrend = revenueTrendRows.map((d) => ({
    date: d.date,
    revenue: normalizeDbMoney(d.revenue),
    sales: d.sales,
  }))

  const activationTrend = await sql`
    SELECT DATE(activated_at)::text AS date, COUNT(*)::int AS count
    FROM licenses
    WHERE activated_at > NOW() - INTERVAL '90 days'
    GROUP BY DATE(activated_at)
    ORDER BY date ASC
  `

  const versionSpread = await sql`
    SELECT COALESCE(app_version, 'unknown') AS version, COUNT(*)::int AS count
    FROM installations
    GROUP BY app_version
    ORDER BY count DESC
  `

  const recentActions = await sql`
    SELECT action, target, detail, created_at
    FROM admin_audit
    WHERE action <> 'login_failed'
    ORDER BY created_at DESC
    LIMIT 12
  `

  return NextResponse.json({
    fleet,
    licenses,
    revenue,
    expiringSoon,
    staleDevices,
    recentErrors,
    revenueTrend,
    activationTrend,
    versionSpread,
    recentActions,
  })
}
