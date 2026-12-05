import { sql } from '@/lib/db.ts'

/**
 * Record an admin mutation. Never throws — auditing must not break the action.
 * `actorId` is a staff account id, `break-glass` for ADMIN_SECRET, or null when
 * nobody is signed in (a failed sign in).
 */
export async function logAdminAction(
  actorId: string | null,
  action: string,
  target: string | null,
  detail: Record<string, unknown> | null,
  ip?: string
): Promise<void> {
  try {
    await sql`
      INSERT INTO admin_audit (actor_id, action, target, detail, ip_address)
      VALUES (${actorId}, ${action}, ${target}, ${detail ? JSON.stringify(detail) : null}, ${ip ?? null})
    `
  } catch (e) {
    // Only the code: a database message can hold SQL or the database host.
    console.error('[audit] failed to record action:', action, (e as { code?: string }).code ?? 'unknown')
  }
}
