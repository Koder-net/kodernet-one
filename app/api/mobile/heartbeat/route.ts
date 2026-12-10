import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { ok, fail, preflight, clientIp } from '@/lib/http.ts'
import { readMobileHeartbeat } from '@/lib/mobile/telemetry.ts'

export async function OPTIONS() {
  return preflight()
}

/**
 * Mobile POS daily summary — called by the Flutter app on start, at most once a
 * day. Public on purpose: the phone holds no licence key and cannot keep a
 * secret, so this endpoint is scoped by a random `device_id` and accepts counts
 * and totals only.
 *
 * It is telemetry only (AGENTS.md Q21). It writes two tables, returns
 * `{ ok: true }`, and never sends a lock, a command or anything else back.
 */
export async function POST(req: NextRequest) {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return fail('Invalid body')
  }

  const read = readMobileHeartbeat(body)
  if (!read.ok) return fail(read.reason)

  const { device_id, shop_name, platform, app_version, stats, daily } = read.value

  // One transaction so a device row and its days land together.
  const client = await getPool().connect()
  try {
    await client.query('BEGIN')

    await client.query(
      `INSERT INTO mobile_devices (
         device_id, shop_name, platform, app_version, ip_address,
         sales_today, revenue_today, sales_total, revenue_total,
         product_count, customer_count, last_sent_at, last_seen_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5,
         $6, ($7::numeric / 100)::numeric(14,2), $8, ($9::numeric / 100)::numeric(14,2),
         $10, $11, NOW(), NOW(), NOW()
       )
       ON CONFLICT (device_id) DO UPDATE SET
         shop_name      = COALESCE(EXCLUDED.shop_name, mobile_devices.shop_name),
         platform       = COALESCE(EXCLUDED.platform, mobile_devices.platform),
         app_version    = COALESCE(EXCLUDED.app_version, mobile_devices.app_version),
         ip_address     = EXCLUDED.ip_address,
         sales_today    = EXCLUDED.sales_today,
         revenue_today  = EXCLUDED.revenue_today,
         sales_total    = EXCLUDED.sales_total,
         revenue_total  = EXCLUDED.revenue_total,
         product_count  = EXCLUDED.product_count,
         customer_count = EXCLUDED.customer_count,
         last_sent_at   = NOW(),
         last_seen_at   = NOW(),
         updated_at     = NOW()`,
      [
        device_id,
        shop_name,
        platform,
        app_version,
        clientIp(req.headers),
        stats.sales_today,
        stats.revenue_today_cents,
        stats.sales_total,
        stats.revenue_total_cents,
        stats.product_count,
        stats.customer_count,
      ],
    )

    for (const day of daily) {
      await client.query(
        `INSERT INTO mobile_daily_stats (device_id, date, sales_count, revenue, updated_at)
         VALUES ($1, $2::date, $3, ($4::numeric / 100)::numeric(14,2), NOW())
         ON CONFLICT (device_id, date) DO UPDATE SET
           sales_count = EXCLUDED.sales_count,
           revenue     = EXCLUDED.revenue,
           updated_at  = NOW()`,
        [device_id, day.date, day.sales_count, day.revenue_cents],
      )
    }

    await client.query('COMMIT')
  } catch (e) {
    await client.query('ROLLBACK')
    // Message only: never echo the payload, the device id or the SQL.
    console.error('[mobile/heartbeat] save failed', e instanceof Error ? e.message : 'unknown error')
    return fail('Could not save heartbeat', 500)
  } finally {
    client.release()
  }

  return ok({ ok: true })
}
