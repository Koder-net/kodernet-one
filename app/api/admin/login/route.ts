import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import {
  isValidAdminSecret,
  createSessionToken,
  SESSION_COOKIE,
  SESSION_COOKIE_OPTIONS,
} from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { checkStaffLogin } from '@/lib/db/staff-login.ts'
import { normalizeUsername } from '@/lib/staff.ts'
import { clientIp } from '@/lib/http.ts'

async function startSession(userId: string | null) {
  const { token, expiresAt } = createSessionToken(userId)
  const store = await cookies()
  store.set(SESSION_COOKIE, token, { ...SESSION_COOKIE_OPTIONS, expires: expiresAt })
}

const refuse = (error: string) => NextResponse.json({ error }, { status: 401 })

/**
 * Staff sign in with `username`, `password` and `code`. `secret` alone is the
 * break-glass sign in with ADMIN_SECRET.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'Invalid body' }, { status: 400 })

  const ip = clientIp(req.headers)
  const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 200) : '')

  if (body.secret !== undefined) {
    if (!isValidAdminSecret(text(body.secret))) {
      await logAdminAction(null, 'login_failed', null, { method: 'admin-secret' }, ip)
      return refuse('Incorrect admin secret')
    }
    await startSession(null)
    await logAdminAction('break-glass', 'login', null, { method: 'admin-secret' }, ip)
    return NextResponse.json({ success: true })
  }

  const username = normalizeUsername(body.username)
  const result = await checkStaffLogin(username, text(body.password), text(body.code), new Date())
  if (!result.ok) {
    await logAdminAction(null, 'login_failed', result.userId, { method: 'password' }, ip)
    // One message for every cause, so it does not say which usernames exist.
    return refuse('Sign in failed. Check the username, password and code, or wait 15 minutes.')
  }
  await startSession(result.userId)
  await logAdminAction(result.userId, 'login', result.userId, { method: 'password' }, ip)
  return NextResponse.json({ success: true })
}
