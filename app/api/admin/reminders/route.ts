import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor, isAuthorized } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { DEFAULT_BEFORE_DUE_DAYS, parseRunRemindersRequest } from '@/lib/sales/reminders.ts'
import { listReminderLogs, previewReminderCandidates, runChargeReminders } from '@/lib/db/reminders.ts'
import { clientIp, fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Lists upcoming (`before_due`) and warning-week charge reminder candidates plus logged reminders. */
export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) return unauthorized()

  const rawDays = req.nextUrl.searchParams.get('beforeDueDays')
  const parsedDays = rawDays ? Number.parseInt(rawDays, 10) : DEFAULT_BEFORE_DUE_DAYS
  const beforeDueDays = Number.isInteger(parsedDays) && parsedDays >= 1 && parsedDays <= 14 ? parsedDays : DEFAULT_BEFORE_DUE_DAYS

  const rawLic = req.nextUrl.searchParams.get('licenseId')
  const parsedLic = rawLic ? Number.parseInt(rawLic, 10) : undefined
  const licenseId = parsedLic && Number.isInteger(parsedLic) && parsedLic > 0 ? parsedLic : undefined

  const pool = getPool()
  const now = new Date()
  const [candidates, logs] = await Promise.all([
    previewReminderCandidates(pool, now, beforeDueDays, licenseId),
    listReminderLogs(pool, licenseId),
  ])
  return ok({ beforeDueDays, candidates, logs })
}

/** Dispatches deduplicated reminders for eligible before-due and warning-week charges (S3; D13). */
export async function POST(req: NextRequest) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const parsed = parseRunRemindersRequest(await req.json().catch(() => ({})))
  if (!parsed.ok) return fail(parsed.reason)

  const client = await getPool().connect()
  try {
    const summary = await runChargeReminders(client, {
      now: new Date(),
      beforeDueDays: parsed.value.beforeDueDays,
      mode: parsed.value.mode,
      retryFailed: parsed.value.retryFailed,
      licenseId: parsed.value.licenseId,
      actorId: actor.id,
    })

    await logAdminAction(
      actor.id,
      'charge_reminders_run',
      parsed.value.licenseId ? `license:${parsed.value.licenseId}` : 'all',
      {
        beforeDueDays: parsed.value.beforeDueDays,
        mode: parsed.value.mode,
        retryFailed: parsed.value.retryFailed,
        eligible: summary.eligible,
        sent: summary.sent,
        failed: summary.failed,
        skippedExisting: summary.skippedExisting,
        missingContact: summary.missingContact,
      },
      clientIp(req.headers)
    )

    return ok({ success: true, ...summary })
  } finally {
    client.release()
  }
}
