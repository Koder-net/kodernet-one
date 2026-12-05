import { createHash, randomBytes } from 'crypto'

// No ambiguous characters: 0/O, 1/I/L
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function segment(): string {
  const bytes = randomBytes(4)
  return Array.from(bytes)
    .map((b) => CHARS[b % CHARS.length])
    .join('')
}

export function generateLicenseKey(): string {
  return `BAKE-${segment()}-${segment()}-${segment()}-${segment()}`
}

/** Short SHA-256 hex prefix for audit trails without exposing the plaintext key. */
export function keyHashPrefix(key: string): string {
  return createHash('sha256').update(key, 'utf-8').digest('hex').slice(0, 12)
}
