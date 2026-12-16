import { NextRequest, NextResponse } from 'next/server'
import { sql } from '@/lib/db.ts'
import { isAuthorized } from '@/lib/auth.ts'
import { displayKeyForLicense } from '@/lib/db/license-lookup.ts'
import { normalizeDbMoneyOrNull } from '@/lib/format.ts'

export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Non-money telemetry columns stay ::float; money columns (revenue_*) stay
  // NUMERIC strings and are normalized via fromDbNumeric / toDbNumeric (5.1).
  const rows = await sql<{
    revenue_today: string | null
    revenue_total: string | null
    license_key: string | null
    license_key_preview: string | null
    license_key_plain: string | null
    [key: string]: unknown
  }>`
    SELECT
      i.id, i.machine_id, i.hostname, i.nickname, i.contact_number, i.anydesk_id, i.cpu_model, i.platform,
      i.os_version, i.arch, i.app_version, i.ip_address, i.country, i.city,
      i.trial_started_at, i.last_seen_at, i.license_key, i.created_at,
      i.is_locked, i.lock_reason,
      i.total_ram_gb::float AS total_ram_gb,
      (i.last_seen_at > NOW() - INTERVAL '10 minutes') AS is_online,
      l.key_preview AS license_key_preview,
      l.key_plain   AS license_key_plain,
      l.type        AS license_type,
      l.edition     AS license_edition,
      l.is_active   AS license_active,
      l.expires_at  AS license_expires_at,
      l.customer_name,
      l.installments_paid,
      s.db_size_mb::float    AS db_size_mb,
      s.disk_free_gb::float  AS disk_free_gb,
      s.disk_total_gb::float AS disk_total_gb,
      s.sales_today,
      s.revenue_today        AS revenue_today,
      s.revenue_total        AS revenue_total,
      s.pos_user_count,
      s.branch_count,
      s.last_backup_at,
      (SELECT COUNT(*)::int FROM commands c
        WHERE c.machine_id = i.machine_id AND c.status = 'pending') AS pending_commands
    FROM installations i
    LEFT JOIN licenses l
      ON (i.license_key_hash IS NOT NULL AND l.key_hash = i.license_key_hash)
      OR l.key = i.license_key
    LEFT JOIN installation_stats s ON s.machine_id = i.machine_id
    ORDER BY i.last_seen_at DESC
  `

  const installations = rows.map(({ license_key_preview, license_key_plain, ...row }) => ({
    ...row,
    license_key: row.license_key
      ? (license_key_plain ?? displayKeyForLicense({ key: row.license_key, key_preview: license_key_preview }))
      : null,
    revenue_today: normalizeDbMoneyOrNull(row.revenue_today),
    revenue_total: normalizeDbMoneyOrNull(row.revenue_total),
  }))

  return NextResponse.json({ installations })
}
