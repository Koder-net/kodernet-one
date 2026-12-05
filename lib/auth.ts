import { cookies } from 'next/headers'
import { NextRequest } from 'next/server'
import { sql } from './db.ts'
import { makeSessionToken, readSessionToken, safeEqual } from './session.ts'
import type { Actor, Role } from './staff.ts'

export const SESSION_COOKIE = 'admin_session'

function adminSecret(): string {
  const secret = process.env.ADMIN_SECRET
  if (!secret) throw new Error('ADMIN_SECRET environment variable is not set')
  return secret
}

/** A session for a staff member, or a break-glass session when `userId` is null. */
export function createSessionToken(userId: string | null = null): { token: string; expiresAt: Date } {
  return makeSessionToken(adminSecret(), userId, new Date())
}

/** Signature and expiry only. proxy.ts uses it to redirect; it grants nothing. */
export function verifySessionToken(token: string | undefined | null): boolean {
  return readSessionToken(adminSecret(), token, new Date()) !== null
}

export function isValidAdminSecret(candidate: string | undefined | null): boolean {
  if (!candidate) return false
  return safeEqual(candidate, adminSecret())
}

/**
 * Who a session token or admin secret belongs to, or null. A staff session also
 * stops working when the account is disabled or its sign-in is reset.
 */
export async function findActor(secretHeader: string | null, token: string | undefined): Promise<Actor | null> {
  if (isValidAdminSecret(secretHeader)) return { id: 'break-glass', role: 'break-glass' }

  const session = readSessionToken(adminSecret(), token, new Date())
  if (!session) return null
  if (session.userId === null) return { id: 'break-glass', role: 'break-glass' }

  const [user] = await sql<{ role: Role }>`
    SELECT role FROM staff_users
    WHERE id = ${session.userId}
      AND disabled_at IS NULL
      AND (sessions_valid_after IS NULL OR sessions_valid_after <= ${session.issuedAt})
  `
  return user ? { id: session.userId, role: user.role } : null
}

/**
 * Authorize an admin request. Accepts either a session cookie (browser panel)
 * or the legacy `x-admin-secret` header (scripts / existing integrations).
 *
 * Every admin route calls this (or isAuthorized) directly — proxy.ts is a
 * convenience redirect layer, not the security boundary (see Next.js proxy
 * docs: always verify auth inside the handler).
 */
export async function getActor(req: NextRequest): Promise<Actor | null> {
  const store = await cookies()
  return findActor(req.headers.get('x-admin-secret'), store.get(SESSION_COOKIE)?.value)
}

export async function isAuthorized(req: NextRequest): Promise<boolean> {
  return (await getActor(req)) !== null
}

export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
}
