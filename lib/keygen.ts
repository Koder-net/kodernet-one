import { createHash, randomBytes } from 'crypto'

// No ambiguous characters: 0/O, 1/I/L
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export const LICENSE_EDITIONS = ['basic', 'pro_offline', 'pro_online', 'pro_max'] as const
export type LicenseEdition = (typeof LICENSE_EDITIONS)[number]
export const DEFAULT_LICENSE_EDITION: LicenseEdition = 'pro_offline'

// Retire 6month for new sales (D7); 6month stays readable only for legacy keys (D24).
export const NEW_LICENSE_TYPES = ['lifetime', '1year'] as const
export const ALL_LICENSE_TYPES = ['lifetime', '1year', '6month'] as const

function segment(): string {
  const bytes = randomBytes(4)
  return Array.from(bytes)
    .map((b) => CHARS[b % CHARS.length])
    .join('')
}

/** Generate a new plain licence key (`KN-XXXX-XXXX-XXXX-XXXX`). Shown once at creation (L2). */
export function generateLicenseKey(): string {
  return `KN-${segment()}-${segment()}-${segment()}-${segment()}`
}

export function normalizeLicenseKey(key: string): string {
  return key.trim().toUpperCase()
}

/** Full SHA-256 hex digest of a normalized key (`KN-...` or legacy `BAKE-...`). */
export function hashLicenseKey(key: string): string {
  return createHash('sha256').update(normalizeLicenseKey(key), 'utf-8').digest('hex')
}

/** Short SHA-256 hex prefix for audit trails without exposing the plaintext key. */
export function keyHashPrefix(key: string): string {
  return hashLicenseKey(key).slice(0, 12)
}

/** Deterministic unique key reference (`<= 50` chars) stored in `licenses.key` instead of plaintext. */
export function storedKeyRef(keyHash: string): string {
  return `sha256:${keyHash.slice(0, 32)}`
}

/** Masked preview (`KN-****-****-****-NPQR` / `BAKE-****-****-****-4444`) safe to store and show. */
export function maskLicenseKey(key: string): string {
  const trimmed = key.trim()
  if (!trimmed) return '****'
  if (trimmed.startsWith('sha256:')) return `sha256:${trimmed.slice(7, 15)}...`
  const upper = trimmed.toUpperCase()
  const parts = upper.split('-')
  if (parts.length >= 2) {
    const prefix = parts[0]
    const last = parts[parts.length - 1]
    const middle = parts.slice(1, -1).map(() => '****')
    return [prefix, ...middle, last].join('-')
  }
  return `****-${upper.slice(-4)}`
}

export function parseLicenseEdition(value: unknown): LicenseEdition | null {
  if (typeof value !== 'string') return null
  return (LICENSE_EDITIONS as readonly string[]).includes(value) ? (value as LicenseEdition) : null
}
