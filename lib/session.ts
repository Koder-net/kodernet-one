// Signed session tokens, so no session table is needed. Server only.
// Break-glass (ADMIN_SECRET): "<expiresMs>.<mac>". Staff: "<expiresMs>.<userId>.<mac>".

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export type Session = {
  /** Null for a break-glass session. */
  userId: string | null;
  issuedAt: Date;
  expiresAt: Date;
};

/** Constant-time compare. Both sides are hashed, so no length leaks (AGENTS.md 5.4). */
export function safeEqual(a: string, b: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value, "utf-8").digest();
  return timingSafeEqual(digest(a), digest(b));
}

function sign(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

export function makeSessionToken(
  secret: string,
  userId: string | null,
  now: Date,
): { token: string; expiresAt: Date } {
  if (userId !== null && !/^[A-Za-z0-9-]+$/.test(userId)) throw new Error("Unexpected user id");
  const expires = now.getTime() + SESSION_TTL_MS;
  const payload = userId === null ? String(expires) : `${expires}.${userId}`;
  return { token: `${payload}.${sign(secret, payload)}`, expiresAt: new Date(expires) };
}

/** The session in a token, or null if it is forged, malformed or expired. */
export function readSessionToken(secret: string, token: string | null | undefined, now: Date): Session | null {
  const parts = token?.split(".") ?? [];
  if (parts.length !== 2 && parts.length !== 3) return null;
  const signature = parts[parts.length - 1];
  if (!safeEqual(signature, sign(secret, parts.slice(0, -1).join(".")))) return null;
  const expires = Number(parts[0]);
  if (!Number.isFinite(expires) || expires <= now.getTime()) return null;
  return {
    userId: parts.length === 3 ? parts[1] : null,
    issuedAt: new Date(expires - SESSION_TTL_MS),
    expiresAt: new Date(expires),
  };
}
