/** Shared display formatters for the admin panel. */

import { type Cents, formatRs, fromDbNumeric, toDbNumeric } from './money.ts'

const ZERO = BigInt(0)
const HUNDRED = BigInt(100)

const COLOMBO_TZ = 'Asia/Colombo'

function parseDate(d: string | null | undefined): Date | null {
  if (!d) return null
  const date = new Date(d)
  return Number.isNaN(date.getTime()) ? null : date
}

export function fmtDate(d: string | null | undefined): string {
  const date = parseDate(d)
  if (!date) return '—'
  return date.toLocaleDateString('en-GB', {
    timeZone: COLOMBO_TZ,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

export function fmtShortDay(d: string | null | undefined): string {
  const date = parseDate(d)
  if (!date) return '—'
  return date.toLocaleDateString('en-GB', {
    timeZone: COLOMBO_TZ,
    day: '2-digit',
    month: 'short',
  })
}

export function fmtDateTime(d: string | null | undefined): string {
  const date = parseDate(d)
  if (!date) return '—'
  return date.toLocaleString('en-GB', {
    timeZone: COLOMBO_TZ,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Date and time in Sri Lanka, whatever zone the browser is in (AGENTS.md 5.2). */
export function fmtColombo(d: string | null | undefined): string {
  return fmtDateTime(d)
}

/** "3m ago", "2h ago", "5d ago" — compact relative time for log/heartbeat rows. */
export function fmtRelative(d: string | null | undefined): string {
  if (!d) return 'never'
  const seconds = (Date.now() - new Date(d).getTime()) / 1000
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
  if (seconds < 2592000) return `${Math.floor(seconds / 86400)}d ago`
  return fmtDate(d)
}

export function fmtMoney(value: Cents | string | null | undefined): string {
  if (value == null || value === '') return formatRs(ZERO)
  const cents = typeof value === 'bigint' ? value : fromDbNumeric(value)
  return formatRs(cents)
}

/** Validate and normalize a required NUMERIC(14,2) string via Cents. */
export function normalizeDbMoney(value: string): string {
  return toDbNumeric(fromDbNumeric(value))
}

/** Validate and normalize a nullable NUMERIC(14,2) string via Cents. */
export function normalizeDbMoneyOrNull(value: string | null | undefined): string | null {
  return value == null ? null : toDbNumeric(fromDbNumeric(value))
}

/** Compact rupee label for chart axis ticks, computed from exact Cents without floats. */
export function fmtCompactRs(cents: Cents): string {
  const sign = cents < ZERO ? '-' : ''
  const abs = cents < ZERO ? -cents : cents
  const whole = (abs + BigInt(50)) / HUNDRED

  if (whole >= BigInt(10_000_000)) {
    return `${sign}${(whole + BigInt(500_000)) / BigInt(1_000_000)}M`
  }
  if (whole >= BigInt(1_000_000)) {
    const tenths = (whole + BigInt(50_000)) / BigInt(100_000)
    return `${sign}${tenths / BigInt(10)}.${tenths % BigInt(10)}M`
  }
  if (whole >= BigInt(10_000)) {
    return `${sign}${(whole + BigInt(500)) / BigInt(1_000)}k`
  }
  if (whole >= BigInt(1_000)) {
    const tenths = (whole + BigInt(50)) / BigInt(100)
    return `${sign}${tenths / BigInt(10)}.${tenths % BigInt(10)}k`
  }
  if (abs === ZERO) return '0'
  if (abs < HUNDRED) return `${sign}0.${(abs % HUNDRED).toString().padStart(2, '0')}`
  return `${sign}${whole.toString()}`
}

/** Nice Y-axis upper bound in cents (1, 2, 5 × 10^n rupees) without floats. */
export function niceMaxCents(maxCents: Cents): Cents {
  if (maxCents <= ZERO) return BigInt(200)
  const whole = (maxCents + BigInt(99)) / HUNDRED
  let mag = BigInt(1)
  while (mag * BigInt(10) <= whole) {
    mag *= BigInt(10)
  }
  let niceWhole: bigint
  if (whole <= mag) {
    niceWhole = mag === BigInt(1) ? BigInt(2) : mag
  } else if (whole <= mag * BigInt(2)) {
    niceWhole = mag * BigInt(2)
  } else if (whole <= mag * BigInt(5)) {
    niceWhole = mag * BigInt(5)
  } else {
    niceWhole = mag * BigInt(10)
  }
  return niceWhole * HUNDRED
}

/** Dimensionless [0, 1] plot ratio for positioning a Cents value inside an SVG chart. */
export function centsPlotRatio(cents: Cents, maxCents: Cents): number {
  if (maxCents <= ZERO || cents <= ZERO) return 0
  const clamped = cents > maxCents ? maxCents : cents
  const bps = (clamped * BigInt(10_000)) / maxCents
  return Number(bps) / 10_000
}

export function fmtNumber(n: number | string | null | undefined): string {
  const v = typeof n === 'string' ? parseFloat(n) : (n ?? 0)
  return Number.isFinite(v) ? v.toLocaleString('en-US') : '0'
}

/** Compact form for chart axis ticks, where full strings don't fit. */
export function fmtCompact(n: number | string | null | undefined): string {
  const v = typeof n === 'string' ? parseFloat(n) : (n ?? 0)
  if (!Number.isFinite(v)) return '0'
  const abs = Math.abs(v)
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`
  if (abs >= 1_000) return `${(v / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`
  return String(Math.round(v))
}

export function fmtBytes(mb: number | string | null | undefined): string {
  const v = typeof mb === 'string' ? parseFloat(mb) : (mb ?? 0)
  if (!Number.isFinite(v) || v === 0) return '—'
  if (v < 1024) return `${v.toFixed(1)} MB`
  return `${(v / 1024).toFixed(2)} GB`
}

export function fmtUptime(seconds: number | string | null | undefined): string {
  const s = typeof seconds === 'string' ? parseFloat(seconds) : (seconds ?? 0)
  if (!Number.isFinite(s) || s <= 0) return '—'
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

export function isExpired(expiresAt: string | null | undefined): boolean {
  return !!expiresAt && new Date(expiresAt) < new Date()
}

export const PLAN_TOTAL: Record<string, number> = { '6month': 6, '1year': 12 }

export const TYPE_LABEL: Record<string, string> = {
  lifetime: 'Lifetime',
  '1year': '1-Year Plan',
  '1year_free': '1-Year Free',
  '6month': '6-Month Plan',
}

export const TYPE_STYLE: Record<string, string> = {
  lifetime: 'text-violet bg-violet/12 ring-1 ring-violet/25',
  '1year': 'text-info bg-info/12 ring-1 ring-info/25',
  '1year_free': 'text-ok bg-ok/12 ring-1 ring-ok/25',
  '6month': 'text-sky bg-sky/12 ring-1 ring-sky/25',
}

export const EDITION_LABEL: Record<string, string> = {
  basic: 'Basic',
  pro_offline: 'Pro Offline',
  pro_online: 'Pro Online',
  pro_max: 'Pro Max',
}

export const EDITION_STYLE: Record<string, string> = {
  basic: 'text-muted-foreground bg-surface ring-1 ring-border',
  pro_offline: 'text-info bg-info/12 ring-1 ring-info/25',
  pro_online: 'text-ok bg-ok/12 ring-1 ring-ok/25',
  pro_max: 'text-violet bg-violet/12 ring-1 ring-violet/25',
}

export const LEVEL_STYLE: Record<string, string> = {
  critical: 'text-bad bg-bad/12 ring-1 ring-bad/25',
  error: 'text-alert bg-alert/12 ring-1 ring-alert/25',
  warn: 'text-warn bg-warn/12 ring-1 ring-warn/25',
  info: 'text-info bg-info/12 ring-1 ring-info/25',
  debug: 'text-muted-foreground bg-faint/15 ring-1 ring-faint/30',
}
