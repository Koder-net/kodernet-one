'use client'

import { ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, type Variants } from 'motion/react'
import { Ellipsis, Search, X, type LucideIcon } from 'lucide-react'

// ─── Data fetching ────────────────────────────────────────────────────────────

/**
 * Admin fetch wrapper. Auth rides on the httpOnly session cookie, so callers
 * never handle the secret. A 401 means the session lapsed — bounce to /login.
 */
export async function adminFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  })

  if (res.status === 401) {
    // A full page load on purpose: it drops everything the signed-in pages hold.
    // A router push would keep them in memory (cacheComponents keeps them mounted).
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = '/login'
    throw new Error('Session expired')
  }

  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Request failed (${res.status})`)
  return data as T
}

// ─── Motion ───────────────────────────────────────────────────────────────────

/** Ease-out used across the panel: quick start, soft landing. */
export const EASE_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1]

const pageV: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.05, delayChildren: 0.04 } },
}

/** Cards rise into place once, in order, when a page opens. */
export const riseV: Variants = {
  hidden: { opacity: 0, y: 16 },
  show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: EASE_OUT } },
}

/** Page body: staggers the entrance of the cards inside it. */
export function Page({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <motion.div variants={pageV} initial="hidden" animate="show" className={`space-y-5 ${className}`}>
      {children}
    </motion.div>
  )
}

/** Page title, one line of context, and the page's actions on the right. */
export function PageHeader({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <motion.div variants={riseV} className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pb-1">
      <div className="min-w-0">
        <h1 className="text-[28px] sm:text-[32px] font-semibold leading-[1.1] tracking-[-0.03em]">{title}</h1>
        {sub && <p className="mt-1.5 text-sm text-muted-foreground">{sub}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2.5">{children}</div>}
    </motion.div>
  )
}

// ─── Primitives ───────────────────────────────────────────────────────────────

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <motion.div variants={riseV} className={`relative min-w-0 rounded-[20px] bg-card shadow-card ${className}`}>
      {children}
    </motion.div>
  )
}

/** Card heading with optional context line and actions. */
export function CardHeader({
  title,
  sub,
  children,
  className = '',
}: {
  title: ReactNode
  sub?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <div className={`flex items-start justify-between gap-3 ${className}`}>
      <div className="min-w-0">
        <h2 className="text-[17px] font-medium tracking-[-0.02em]">{title}</h2>
        {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
      </div>
      {children}
    </div>
  )
}

export function StatCard({
  label,
  value,
  sub,
  color = 'text-foreground',
  hero,
  icon: Icon,
}: {
  label: string
  value: ReactNode
  sub?: ReactNode
  color?: string
  /** The page's headline number: brand gradient. Use on one card per page. */
  hero?: boolean
  icon?: LucideIcon
}) {
  return (
    <Card className={`flex min-h-[132px] flex-col p-[18px] sm:p-5 ${hero ? 'hero-card' : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <p className={`text-sm font-medium tracking-[-0.01em] ${hero ? 'text-white/85' : 'text-muted-foreground'}`}>
          {label}
        </p>
        {Icon && (
          <span
            aria-hidden="true"
            className={`grid h-8 w-8 flex-none place-items-center rounded-full ${
              hero ? 'bg-white/12 text-white' : 'bg-accent-soft text-accent'
            }`}
          >
            <Icon className="h-4 w-4" strokeWidth={1.8} />
          </span>
        )}
      </div>
      <p
        className={`mt-auto pt-3 text-[28px] sm:text-[34px] font-semibold leading-none tracking-[-0.035em] tabular-nums break-all ${
          hero ? 'text-white' : color
        }`}
      >
        {value}
      </p>
      {sub && <p className={`mt-2 text-xs ${hero ? 'text-brand-300' : 'text-muted-foreground'}`}>{sub}</p>}
    </Card>
  )
}

export function Badge({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={`inline-flex items-center text-[11.5px] leading-5 px-2 rounded-full font-semibold whitespace-nowrap ${className}`}
    >
      {children}
    </span>
  )
}

export function Button({
  children,
  onClick,
  variant = 'primary',
  disabled,
  type = 'button',
  className = '',
  icon: Icon,
  size = 'md',
}: {
  children: ReactNode
  onClick?: () => void
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost'
  disabled?: boolean
  type?: 'button' | 'submit'
  className?: string
  icon?: LucideIcon
  size?: 'sm' | 'md'
}) {
  const variants = {
    primary: 'btn-primary',
    secondary: 'bg-card text-foreground ring-1 ring-inset ring-border hover:bg-accent-soft',
    danger: 'bg-bad text-white hover:brightness-110 dark:text-[#1a0b0b]',
    ghost: 'text-muted-foreground hover:text-foreground hover:bg-accent-soft',
  }
  const sizes = { sm: 'h-8 px-3 text-[13px] gap-1.5', md: 'h-10 px-4 text-sm gap-2' }
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center justify-center whitespace-nowrap rounded-full font-medium transition-[background,color,filter,transform] duration-200 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 ${sizes[size]} ${variants[variant]} ${className}`}
    >
      {Icon && <Icon className={size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4'} strokeWidth={2} aria-hidden="true" />}
      {children}
    </button>
  )
}

const fieldCls =
  'h-10 bg-field text-foreground rounded-xl px-3 text-sm outline-none ring-1 ring-inset ring-border transition-shadow focus:ring-2 focus:ring-ring placeholder:text-faint'

export function Input({
  value,
  onChange,
  placeholder,
  type = 'text',
  className = '',
  autoFocus,
  min,
  max,
  ariaLabel,
}: {
  value: string | number
  onChange: (v: string) => void
  placeholder?: string
  type?: string
  className?: string
  autoFocus?: boolean
  min?: number
  max?: number
  /** Needed when there is no visible <label>; falls back to the placeholder. */
  ariaLabel?: string
}) {
  return (
    <input
      type={type}
      value={value}
      min={min}
      max={max}
      autoFocus={autoFocus}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`${fieldCls} ${className}`}
    />
  )
}

export function Select({
  value,
  onChange,
  children,
  className = '',
  ariaLabel,
}: {
  value: string
  onChange: (v: string) => void
  children: ReactNode
  className?: string
  ariaLabel?: string
}) {
  return (
    <select
      value={value}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.value)}
      className={`${fieldCls} pr-8 ${className}`}
    >
      {children}
    </select>
  )
}

export function Modal({
  open,
  onClose,
  title,
  children,
  width = 'max-w-lg',
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  width?: string
}) {
  const id = useId()
  const boxRef = useRef<HTMLDivElement>(null)
  // Callers pass a new inline onClose each render. Keep it in a ref so the effect below
  // runs only when `open` changes; otherwise every keystroke would refocus the first field.
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })

  useEffect(() => {
    if (!open) return
    const prev = document.activeElement as HTMLElement | null
    // Focus the first field, else the dialog itself.
    const first = boxRef.current?.querySelector<HTMLElement>('input,select,textarea')
    ;(first ?? boxRef.current)?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onCloseRef.current()
      if (e.key !== 'Tab' || !boxRef.current) return
      const els = [
        ...boxRef.current.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])',
        ),
      ]
      if (els.length === 0) return
      const a = els[0]
      const z = els[els.length - 1]
      if (e.shiftKey && document.activeElement === a) {
        e.preventDefault()
        z.focus()
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault()
        a.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
      prev?.focus?.()
    }
  }, [open])

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 grid place-items-center p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[rgb(10_16_12/0.45)] backdrop-blur-[3px]"
            onClick={onClose}
          />
          <motion.div
            ref={boxRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={id}
            tabIndex={-1}
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98, transition: { duration: 0.15 } }}
            transition={{ duration: 0.32, ease: EASE_OUT }}
            className={`scroll-thin relative w-full ${width} max-h-[90dvh] overflow-y-auto rounded-[22px] bg-card text-foreground shadow-pop outline-none`}
          >
            <div className="sticky top-0 z-10 flex items-center justify-between gap-3 bg-card px-6 pb-3 pt-5">
              <h3 id={id} className="text-xl font-semibold tracking-[-0.025em]">
                {title}
              </h3>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground hover:bg-surface hover:text-foreground"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="px-6 pb-6 pt-1">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** Loading placeholder shaped like a page: header, a stat row and two panels. */
export function Spinner({ label = 'Loading…' }: { label?: string }) {
  const bone = 'rounded-[20px] bg-card shadow-card animate-pulse'
  return (
    <div role="status" aria-live="polite" className="space-y-5">
      <span className="sr-only">{label}</span>
      <div className="space-y-2">
        <div className="h-8 w-48 rounded-full bg-card animate-pulse" />
        <div className="h-3.5 w-72 max-w-full rounded-full bg-card animate-pulse" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`${bone} h-[132px]`} />
        ))}
      </div>
      <div className="grid lg:grid-cols-3 gap-4">
        <div className={`${bone} h-64 lg:col-span-2`} />
        <div className={`${bone} h-64`} />
      </div>
    </div>
  )
}

/** Small loading placeholder for a panel or dialog: a few pulsing rows. */
export function RowsLoading({ rows = 4, label = 'Loading…' }: { rows?: number; label?: string }) {
  return (
    <div role="status" className="space-y-2.5 py-2">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-9 rounded-xl bg-surface animate-pulse" style={{ opacity: 1 - i * 0.15 }} />
      ))}
    </div>
  )
}

/** Inline error for a failed load, with a way to try again. */
export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-2xl bg-bad/10 px-4 py-3 text-sm text-bad ring-1 ring-inset ring-bad/25"
    >
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  )
}

export function EmptyState({ children, icon: Icon }: { children: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="flex flex-col items-center gap-3 px-5 py-12 text-center text-sm text-muted-foreground">
      {Icon && (
        <span aria-hidden="true" className="grid h-11 w-11 place-items-center rounded-full bg-accent-soft text-accent">
          <Icon className="h-5 w-5" strokeWidth={1.8} />
        </span>
      )}
      <div>{children}</div>
    </div>
  )
}

export function OnlineDot({ online }: { online: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="relative flex h-2 w-2">
        {online && <span className="absolute inset-0 rounded-full bg-ok opacity-60 animate-ping" />}
        <span className={`relative h-2 w-2 rounded-full ${online ? 'bg-ok' : 'bg-faint'}`} />
      </span>
      <span className={online ? 'text-ok' : 'text-muted-foreground'}>{online ? 'Online' : 'Offline'}</span>
    </span>
  )
}

/** Horizontal usage meter — used for disk and installment progress. */
export function Meter({
  pct,
  color = 'bg-accent',
  className = '',
}: {
  pct: number
  color?: string
  className?: string
}) {
  const v = Math.min(100, Math.max(0, pct))
  return (
    <div
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v)}
      className={`h-1.5 bg-surface rounded-full overflow-hidden ${className}`}
    >
      <motion.div
        className={`h-full rounded-full origin-left ${color}`}
        initial={{ scaleX: 0 }}
        animate={{ scaleX: v / 100 }}
        transition={{ duration: 0.7, ease: EASE_OUT }}
      />
    </div>
  )
}

/** Pill filter: one choice from a short list, with a sliding selection. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  id,
}: {
  options: { id: T; label: string }[]
  value: T
  onChange: (v: T) => void
  label: string
  /** Unique per page: names the sliding pill. */
  id: string
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="relative inline-flex max-w-full gap-0.5 overflow-x-auto rounded-full bg-card p-1 shadow-card [scrollbar-width:none]"
    >
      {options.map((o) => {
        const on = o.id === value
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.id)}
            className={`relative h-8 flex-none whitespace-nowrap rounded-full px-3.5 text-[13px] font-medium transition-colors duration-200 ${
              on ? 'text-on-accent' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {on && (
              <motion.span
                layoutId={`${id}-pill`}
                aria-hidden="true"
                className="btn-primary absolute inset-0 rounded-full"
                transition={{ type: 'spring', bounce: 0, duration: 0.4 }}
              />
            )}
            <span className="relative">{o.label}</span>
          </button>
        )
      })}
    </div>
  )
}

/** Search box with a leading icon. */
export function SearchInput({
  value,
  onChange,
  placeholder,
  className = '',
}: {
  value: string
  onChange: (v: string) => void
  placeholder: string
  className?: string
}) {
  return (
    <label className={`relative block ${className}`}>
      <span className="sr-only">{placeholder}</span>
      <Search
        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        type="search"
        value={value}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onChange('')
        }}
        placeholder={placeholder}
        className="h-10 w-full rounded-full bg-card pl-10 pr-4 text-sm text-foreground shadow-card outline-none transition-shadow placeholder:text-faint focus:ring-2 focus:ring-ring [&::-webkit-search-cancel-button]:hidden"
      />
    </label>
  )
}

/** A form field: visible label above, the control, then an optional hint or error. */
export function Field({
  label,
  hint,
  error,
  children,
  className = '',
}: {
  label: string
  hint?: ReactNode
  error?: string
  children: ReactNode
  className?: string
}) {
  return (
    <label
      className={`grid gap-1.5 text-[13px] font-medium text-muted-foreground [&_input]:w-full [&_select]:w-full ${className}`}
    >
      {label}
      {children}
      {error ? (
        <span className="text-xs font-normal text-bad">{error}</span>
      ) : hint ? (
        <span className="text-xs font-normal text-faint">{hint}</span>
      ) : null}
    </label>
  )
}

export interface RowAction {
  label: string
  onSelect: () => void
  tone?: 'default' | 'ok' | 'warn' | 'bad'
  disabled?: boolean
}

/** Per-row actions behind one button, so tables stay scannable. */
export function RowMenu({ label, actions }: { label: string; actions: RowAction[] }) {
  const [pos, setPos] = useState<{ y: number; right: number; up: boolean } | null>(null)
  const open = pos !== null
  const toggle = (): void => {
    if (open) return setPos(null)
    // Tables scroll sideways, which would clip an absolute menu; place it on the page instead.
    const r = btnRef.current?.getBoundingClientRect()
    if (!r) return
    const up = r.bottom + 260 > window.innerHeight
    setPos({ y: up ? window.innerHeight - r.top + 6 : r.bottom + 6, right: window.innerWidth - r.right, up })
  }
  const btnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (): void => setPos(null)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    menuRef.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus()
    const away = (e: PointerEvent): void => {
      const t = e.target as Node
      if (!menuRef.current?.contains(t) && !btnRef.current?.contains(t)) setPos(null)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setPos(null)
        btnRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', key)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])

  const tone = { default: '', ok: 'text-ok', warn: 'text-warn', bad: 'text-bad' }
  if (actions.length === 0) return null

  return (
    <div className="relative inline-block">
      <button
        ref={btnRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        className="grid h-8 w-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-surface hover:text-foreground"
      >
        <Ellipsis className="h-[18px] w-[18px]" />
      </button>
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {pos && (
              <motion.div
                ref={menuRef}
                role="menu"
                aria-label={label}
                initial={{ opacity: 0, scale: 0.94, y: -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.12 } }}
                transition={{ type: 'spring', bounce: 0, duration: 0.35 }}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
                  e.preventDefault()
                  const items = [
                    ...(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? []),
                  ]
                  const at = items.indexOf(document.activeElement as HTMLButtonElement)
                  items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus()
                }}
                style={pos.up ? { bottom: pos.y, right: pos.right } : { top: pos.y, right: pos.right }}
                className={`fixed z-[60] min-w-[190px] rounded-[14px] bg-card p-1.5 text-left shadow-pop ${pos.up ? 'origin-bottom-right' : 'origin-top-right'}`}
              >
                {actions.map((a) => (
                  <button
                    key={a.label}
                    type="button"
                    role="menuitem"
                    disabled={a.disabled}
                    onClick={() => {
                      setPos(null)
                      a.onSelect()
                    }}
                    className={`flex w-full items-center rounded-[9px] px-2.5 py-2 text-sm outline-none transition-colors hover:bg-accent-soft focus-visible:bg-accent-soft disabled:opacity-50 ${tone[a.tone ?? 'default']}`}
                  >
                    {a.label}
                  </button>
                ))}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  )
}

/** Short-lived confirmation message. `say` shows one; it hides itself. */
export function useToast(): [{ id: number; msg: string } | null, (msg: string) => void] {
  const [toast, setToast] = useState<{ id: number; msg: string } | null>(null)
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 3200)
    return () => window.clearTimeout(t)
  }, [toast])
  const say = useCallback((msg: string) => setToast({ id: Date.now(), msg }), [])
  return [toast, say]
}

export function Toast({ toast }: { toast: { id: number; msg: string } | null }) {
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[96px] z-[70] flex justify-center px-4 lg:bottom-8"
    >
      <AnimatePresence>
        {toast && (
          <motion.p
            key={toast.id}
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, transition: { duration: 0.2 } }}
            transition={{ type: 'spring', bounce: 0, duration: 0.4 }}
            className="max-w-full rounded-full bg-brand-900 px-[18px] py-3 text-sm font-medium text-[#f1f7f0] shadow-pop"
          >
            {toast.msg}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  )
}

/** Copy text and report the result through a toast. */
export async function copyText(text: string, say: (m: string) => void, what = 'Copied'): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    say(what)
  } catch {
    say('Copy failed. Select the text and copy it by hand.')
  }
}

/** Thin table wrapper: horizontal scroll on narrow screens, consistent header style. */
export const tableCls = {
  wrap: 'scroll-thin overflow-x-auto',
  table: 'w-full text-sm',
  head: 'text-left text-xs font-medium text-muted-foreground',
  th: 'px-5 py-3 font-medium whitespace-nowrap',
  row: 'border-t border-border transition-colors hover:bg-accent-soft/60',
}
