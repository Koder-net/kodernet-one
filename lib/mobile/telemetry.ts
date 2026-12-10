/**
 * Reads the mobile POS daily summary. Pure: no database and no next imports, so
 * `npm test` runs it with no environment (AGENTS.md 5.5).
 *
 * Money arrives in rupees as JSON numbers and leaves as whole cents, so no
 * float is ever stored (5.1).
 */

export type MobileStats = {
  sales_today: number
  revenue_today_cents: number
  sales_total: number
  revenue_total_cents: number
  product_count: number
  customer_count: number
}

export type MobileDay = {
  date: string
  sales_count: number
  revenue_cents: number
}

export type MobileHeartbeat = {
  device_id: string
  shop_name: string | null
  platform: string | null
  app_version: string | null
  stats: MobileStats
  daily: MobileDay[]
}

export type ReadResult = { ok: true; value: MobileHeartbeat } | { ok: false; reason: string }

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** At most this many daily rows per send; the app sends 14. */
const MAX_DAYS = 31

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const cleaned = value.trim().replace(/\s+/g, ' ')
  return cleaned ? cleaned.slice(0, max) : null
}

/** A whole, non-negative count, or null when absent or unusable. */
function count(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : null
}

/** Rupees to whole cents, or null. Cents are integers, never floats. */
function cents(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null
}

export function readMobileHeartbeat(body: unknown): ReadResult {
  const raw = asRecord(body)
  const deviceId = text(raw.device_id, 128)
  if (!deviceId) return { ok: false, reason: 'device_id required' }

  const s = asRecord(raw.stats)
  const stats: MobileStats = {
    sales_today: count(s.sales_today) ?? 0,
    revenue_today_cents: cents(s.revenue_today) ?? 0,
    sales_total: count(s.sales_total) ?? 0,
    revenue_total_cents: cents(s.revenue_total) ?? 0,
    product_count: count(s.product_count) ?? 0,
    customer_count: count(s.customer_count) ?? 0,
  }

  const dailyRaw: unknown[] = Array.isArray(raw.daily) ? raw.daily : []
  const daily: MobileDay[] = []
  for (const entry of dailyRaw.slice(0, MAX_DAYS)) {
    const row = asRecord(entry)
    const date = typeof row.date === 'string' ? row.date.trim() : ''
    if (!DAY.test(date)) continue
    daily.push({
      date,
      sales_count: count(row.sales_count) ?? 0,
      revenue_cents: cents(row.revenue) ?? 0,
    })
  }

  return {
    ok: true,
    value: {
      device_id: deviceId,
      shop_name: text(raw.shop_name, 200),
      platform: text(raw.platform, 20),
      app_version: text(raw.app_version, 20),
      stats,
      daily,
    },
  }
}
