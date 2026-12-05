import { NextRequest, NextResponse } from 'next/server'
import { sql } from '@/lib/db.ts'
import { isAuthorized, getActor } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { displayKeyForLicense } from '@/lib/db/license-lookup.ts'
import { normalizeDbMoney, normalizeDbMoneyOrNull } from '@/lib/format.ts'
import { clientIp } from '@/lib/http.ts'

type Ctx = { params: Promise<{ machineId: string }> }

export async function GET(req: NextRequest, ctx: Ctx) {
  if (!(await isAuthorized(req))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { machineId } = await ctx.params

  // Non-money telemetry columns stay ::float; money columns (revenue_*) stay
  // NUMERIC strings and are normalized via fromDbNumeric / toDbNumeric (5.1).
  const [rawInstallation] = await sql<{
    license_key: string | null
    license_key_preview: string | null
    [key: string]: unknown
  }>`
    SELECT
      i.id, i.machine_id, i.hostname, i.nickname, i.cpu_model, i.platform,
      i.os_version, i.arch, i.app_version, i.ip_address, i.country, i.city,
      i.trial_started_at, i.last_seen_at, i.license_key, i.created_at,
      i.is_locked, i.lock_reason,
      i.total_ram_gb::float AS total_ram_gb,
      (i.last_seen_at > NOW() - INTERVAL '10 minutes') AS is_online,
      l.key_preview AS license_key_preview,
      l.type        AS license_type,
      l.edition     AS license_edition,
      l.is_active   AS license_active,
      l.expires_at  AS license_expires_at,
      l.activated_at AS license_activated_at,
      l.customer_name,
      l.notes      AS license_notes,
      l.installments_paid
    FROM installations i
    LEFT JOIN licenses l
      ON (i.license_key_hash IS NOT NULL AND l.key_hash = i.license_key_hash)
      OR l.key = i.license_key
    WHERE i.machine_id = ${machineId}
    LIMIT 1
  `

  if (!rawInstallation) {
    return NextResponse.json({ error: 'Installation not found' }, { status: 404 })
  }

  const { license_key_preview, ...restInst } = rawInstallation
  const installation = {
    ...restInst,
    license_key: restInst.license_key
      ? displayKeyForLicense({ key: restInst.license_key, key_preview: license_key_preview })
      : null,
  }

  const [statsRow] = await sql<{
    revenue_today: string | null
    revenue_total: string | null
    [key: string]: unknown
  }>`
    SELECT
      machine_id, uptime_seconds, app_version, last_backup_at,
      sales_today, sales_total, pos_user_count, branch_count,
      product_count, customer_count, updated_at,
      db_size_mb::float    AS db_size_mb,
      disk_free_gb::float  AS disk_free_gb,
      disk_total_gb::float AS disk_total_gb,
      ram_used_gb::float   AS ram_used_gb,
      revenue_today        AS revenue_today,
      revenue_total        AS revenue_total
    FROM installation_stats WHERE machine_id = ${machineId} LIMIT 1
  `

  const stats = statsRow
    ? {
        ...statsRow,
        revenue_today: normalizeDbMoneyOrNull(statsRow.revenue_today),
        revenue_total: normalizeDbMoneyOrNull(statsRow.revenue_total),
      }
    : null

  const users = await sql`
    SELECT pos_user_id, username, name, role, active, last_login_at, synced_at
    FROM pos_users WHERE machine_id = ${machineId}
    ORDER BY role, name
  `

  const branches = await sql`
    SELECT pos_branch_id, name, address, phone, is_default, active
    FROM pos_branches WHERE machine_id = ${machineId}
    ORDER BY is_default DESC, name
  `

  const dailyStatsRows = await sql<{ date: string; sales_count: number; revenue: string }>`
    SELECT date::text AS date, sales_count, COALESCE(revenue, 0) AS revenue
    FROM daily_stats
    WHERE machine_id = ${machineId} AND date > CURRENT_DATE - INTERVAL '30 days'
    ORDER BY date ASC
  `

  const dailyStats = dailyStatsRows.map((d) => ({
    date: d.date,
    sales_count: d.sales_count,
    revenue: normalizeDbMoney(d.revenue),
  }))

  const logs = await sql`
    SELECT id, level, category, message, meta, created_at, pos_created_at
    FROM remote_logs WHERE machine_id = ${machineId}
    ORDER BY created_at DESC
    LIMIT 100
  `

  const commands = await sql`
    SELECT id, type, payload, status, result, created_at, delivered_at, acked_at
    FROM commands WHERE machine_id = ${machineId}
    ORDER BY created_at DESC
    LIMIT 30
  `

  return NextResponse.json({
    installation,
    stats: stats ?? null,
    users,
    branches,
    dailyStats,
    logs,
    commands,
  })
}

/** Update admin-owned fields on an installation (currently: nickname). */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const actor = await getActor(req)
  if (!actor) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { machineId } = await ctx.params

  let body: { nickname?: string }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 })
  }

  const nickname = body.nickname?.trim() || null

  await sql`UPDATE installations SET nickname = ${nickname} WHERE machine_id = ${machineId}`
  await logAdminAction(actor.id, 'installation_rename', machineId, { nickname }, clientIp(req.headers))

  return NextResponse.json({ success: true })
}
