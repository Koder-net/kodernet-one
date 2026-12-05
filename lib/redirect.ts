const SENTINEL_ORIGIN = 'http://kodernet.local'

function hasControlOrBackslash(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f || code === 0x5c) return true
  }
  return false
}

/**
 * Validate a post-login redirect target so it stays inside this app.
 * Any external, protocol-relative, backslash, or malformed value falls back to '/'.
 */
export function safeNextPath(raw: string | null | undefined): string {
  if (!raw) return '/'
  const candidate = raw.trim()
  if (!candidate.startsWith('/') || candidate.startsWith('//')) return '/'
  if (hasControlOrBackslash(candidate)) return '/'

  try {
    const parsed = new URL(candidate, SENTINEL_ORIGIN)
    if (parsed.origin !== SENTINEL_ORIGIN) return '/'
    if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) return '/'
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return '/'
  }
}
