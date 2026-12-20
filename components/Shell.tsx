'use client'

import Image from 'next/image'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { ReactNode, Suspense, useEffect, useId, useRef, useState } from 'react'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import {
  BookOpen,
  ClipboardList,
  Ellipsis,
  FileText,
  KeyRound,
  Landmark,
  LayoutDashboard,
  LogOut,
  MessageCircle,
  Monitor,
  Moon,
  Package,
  Receipt,
  ScrollText,
  Smartphone,
  Sun,
  TerminalSquare,
  Truck,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react'
import { setTheme, useTheme } from './theme'
import { EASE_OUT } from './ui'

interface NavItem {
  href: string
  label: string
  icon: LucideIcon
}

const NAV_GROUPS: { id: string; label: string; items: NavItem[] }[] = [
  {
    id: 'fleet',
    label: 'Fleet',
    items: [
      { href: '/', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/installations', label: 'Installations', icon: Monitor },
      { href: '/mobile-devices', label: 'Mobile devices', icon: Smartphone },
      { href: '/licenses', label: 'Licenses', icon: KeyRound },
      { href: '/logs', label: 'Live Logs', icon: ScrollText },
      { href: '/commands', label: 'Commands', icon: TerminalSquare },
    ],
  },
  {
    id: 'business',
    label: 'Business',
    items: [
      { href: '/catalog', label: 'Catalog', icon: BookOpen },
      { href: '/suppliers', label: 'Suppliers', icon: Truck },
      { href: '/purchases', label: 'Purchases', icon: Package },
      { href: '/quotations', label: 'Quotations', icon: ClipboardList },
      { href: '/invoices', label: 'Invoices', icon: FileText },
      { href: '/expenses', label: 'Expenses', icon: Receipt },
      { href: '/accounts', label: 'Accounts', icon: Landmark },
      { href: '/whatsapp-agent', label: 'WhatsApp Agent', icon: MessageCircle },
      { href: '/staff', label: 'Staff', icon: Users },
    ],
  },
]
const NAV = NAV_GROUPS.flatMap((g) => g.items)

/** The phone tab bar shows these; the rest live under More. */
const PHONE_MAIN = ['/', '/installations', '/licenses']

function isActive(pathname: string | null, href: string): boolean {
  if (pathname === null) return false
  return href === '/' ? pathname === '/' : pathname.startsWith(href)
}

function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`relative block ${className}`}>
      <Image
        src="/brand/wordmark-light.png"
        alt="Kodernet"
        width={640}
        height={111}
        priority
        className="h-auto w-full dark:hidden"
      />
      <Image
        src="/brand/wordmark-dark.png"
        alt="Kodernet"
        width={640}
        height={111}
        priority
        className="hidden h-auto w-full dark:block"
      />
    </span>
  )
}

// ─── Sidebar (desktop) ────────────────────────────────────────────────────────

function Sidebar({ pathname, onSignOut }: { pathname: string | null; onSignOut: () => void }) {
  return (
    <aside
      aria-label="Primary"
      className="scroll-thin hidden h-full w-[232px] flex-none flex-col overflow-y-auto rounded-[26px] bg-surface pb-4 pt-6 lg:flex xl:w-[248px]"
    >
      <Link href="/" className="mx-6 block rounded-lg" aria-label="Kodernet One dashboard">
        <Wordmark className="w-[150px]" />
        <span className="mt-1.5 block text-xs font-medium text-muted-foreground">One · Admin</span>
      </Link>

      <div className="mt-8 flex-1">
        {NAV_GROUPS.map((g, gi) => (
          <nav key={g.id} aria-labelledby={`nav-${g.id}`} className={gi ? 'mt-6' : ''}>
            <p id={`nav-${g.id}`} className="px-7 pb-2 text-xs font-medium text-faint">
              {g.label}
            </p>
            <ul className="space-y-0.5 px-3">
              {g.items.map((n) => {
                const on = isActive(pathname, n.href)
                const Icon = n.icon
                return (
                  <li key={n.href}>
                    <Link
                      href={n.href}
                      aria-current={on ? 'page' : undefined}
                      className={`relative flex items-center gap-3 rounded-full px-4 py-2.5 text-[15px] transition-colors duration-200 ${
                        on
                          ? 'font-semibold text-on-accent'
                          : 'text-muted-foreground hover:bg-card hover:text-foreground'
                      }`}
                    >
                      {on && (
                        <motion.span
                          layoutId="nav-pill"
                          aria-hidden="true"
                          className="btn-primary absolute inset-0 rounded-full"
                          transition={{ type: 'spring', bounce: 0, duration: 0.45 }}
                        />
                      )}
                      <Icon className="relative h-[19px] w-[19px] flex-none" strokeWidth={1.8} aria-hidden="true" />
                      <span className="relative">{n.label}</span>
                    </Link>
                  </li>
                )
              })}
            </ul>
          </nav>
        ))}
      </div>

      <div className="space-y-0.5 border-t border-border px-3 pt-3">
        <ThemeToggle className="rounded-full px-4 py-2.5 hover:bg-card" />
        <button
          type="button"
          onClick={onSignOut}
          className="flex w-full items-center gap-3 rounded-full px-4 py-2.5 text-left text-[15px] text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
        >
          <LogOut className="h-[19px] w-[19px]" strokeWidth={1.8} aria-hidden="true" />
          Sign out
        </button>
      </div>
    </aside>
  )
}

// ─── Tab bar (phone and tablet) ───────────────────────────────────────────────

function TabBar({ pathname, onSignOut }: { pathname: string | null; onSignOut: () => void }) {
  const [open, setOpen] = useState(false)
  const moreRef = useRef<HTMLButtonElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  const sheetId = useId()
  const main = NAV.filter((n) => PHONE_MAIN.includes(n.href))
  const more = NAV.filter((n) => !PHONE_MAIN.includes(n.href))
  const moreOn = more.some((n) => isActive(pathname, n.href))

  useEffect(() => {
    if (!open) return
    sheetRef.current?.querySelector<HTMLElement>('a,button')?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setOpen(false)
        moreRef.current?.focus()
      }
    }
    const mq = window.matchMedia('(min-width: 1024px)')
    const wide = (): void => {
      if (mq.matches) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    mq.addEventListener('change', wide)
    return () => {
      document.removeEventListener('keydown', onKey)
      mq.removeEventListener('change', wide)
    }
  }, [open])

  const cell = (on: boolean): string =>
    `relative flex h-14 w-full flex-col items-center justify-center gap-1 rounded-full text-[11.5px] font-semibold leading-none transition-colors ${
      on ? 'text-on-accent' : 'text-muted-foreground hover:text-foreground'
    }`
  const pill = (
    <motion.span
      layoutId="tab-pill"
      aria-hidden="true"
      className="btn-primary absolute inset-0 rounded-full"
      transition={{ type: 'spring', bounce: 0, duration: 0.45 }}
    />
  )

  return (
    <div className="lg:hidden">
      <AnimatePresence>
        {open && (
          <motion.div
            key="scrim"
            aria-hidden="true"
            onClick={() => setOpen(false)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[39] bg-[rgb(10_16_12/0.35)] backdrop-blur-[2px]"
          />
        )}
        {open && (
          <motion.div
            key="sheet"
            ref={sheetRef}
            id={sheetId}
            role="dialog"
            aria-modal="true"
            aria-label="More pages"
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98, transition: { duration: 0.15 } }}
            transition={{ type: 'spring', bounce: 0, duration: 0.45 }}
            className="fixed inset-x-4 bottom-[calc(92px+env(safe-area-inset-bottom))] z-[41] mx-auto max-w-[360px] origin-bottom-right rounded-[22px] bg-card p-2.5 shadow-pop"
          >
            <div className="flex items-center justify-between px-2.5 pb-1 pt-1">
              <p className="text-[15px] font-semibold">More</p>
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  moreRef.current?.focus()
                }}
                aria-label="Close"
                className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground hover:bg-surface hover:text-foreground"
              >
                <X className="h-[18px] w-[18px]" />
              </button>
            </div>
            <ul className="grid gap-0.5">
              {more.map((n) => {
                const on = isActive(pathname, n.href)
                const Icon = n.icon
                return (
                  <li key={n.href}>
                    <Link
                      href={n.href}
                      aria-current={on ? 'page' : undefined}
                      onClick={() => setOpen(false)}
                      className={`flex h-12 items-center gap-3 rounded-[14px] px-3 text-[15px] transition-colors ${
                        on
                          ? 'bg-accent-soft font-semibold text-foreground'
                          : 'text-muted-foreground hover:bg-surface hover:text-foreground'
                      }`}
                    >
                      <Icon className={`h-5 w-5 ${on ? 'text-accent' : ''}`} strokeWidth={1.8} aria-hidden="true" />
                      {n.label}
                    </Link>
                  </li>
                )
              })}
              <li className="mt-1 border-t border-border pt-1">
                <ThemeToggle className="h-12 rounded-[14px] px-3 hover:bg-surface" />
              </li>
              <li>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="flex h-12 w-full items-center gap-3 rounded-[14px] px-3 text-left text-[15px] text-muted-foreground hover:bg-surface hover:text-foreground"
                >
                  <LogOut className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
                  Sign out
                </button>
              </li>
            </ul>
          </motion.div>
        )}
      </AnimatePresence>

      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-3 z-40 flex justify-center px-4 pb-[env(safe-area-inset-bottom)]"
      >
        <ul className="grid w-full max-w-[380px] grid-cols-4 gap-1 rounded-full bg-card p-1.5 shadow-pop">
          {main.map((n) => {
            const on = isActive(pathname, n.href)
            const Icon = n.icon
            return (
              <li key={n.href}>
                <Link href={n.href} aria-current={on ? 'page' : undefined} className={cell(on)}>
                  {on && pill}
                  <Icon className="relative h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
                  <span className="relative">{n.label === 'Installations' ? 'Installs' : n.label}</span>
                </Link>
              </li>
            )
          })}
          <li>
            <button
              ref={moreRef}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-controls={open ? sheetId : undefined}
              onClick={() => setOpen((o) => !o)}
              className={cell(moreOn)}
            >
              {moreOn && pill}
              <Ellipsis className="relative h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
              <span className="relative">More</span>
            </button>
          </li>
        </ul>
      </nav>
    </div>
  )
}

// ─── Theme switch ─────────────────────────────────────────────────────────────

function ThemeToggle({ className = '' }: { className?: string }) {
  const theme = useTheme()
  const dark = theme === 'dark'
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? 'light' : 'dark')}
      className={`flex w-full items-center gap-3 overflow-hidden text-left text-[15px] text-muted-foreground transition-colors hover:text-foreground ${className}`}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={theme}
          aria-hidden="true"
          initial={{ y: 8, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -8, opacity: 0 }}
          transition={{ duration: 0.25, ease: EASE_OUT }}
          className="flex-none"
        >
          {dark ? <Sun className="h-5 w-5" strokeWidth={1.8} /> : <Moon className="h-5 w-5" strokeWidth={1.8} />}
        </motion.span>
      </AnimatePresence>
      {dark ? 'Light theme' : 'Dark theme'}
    </button>
  )
}

// ─── Shell ────────────────────────────────────────────────────────────────────

function Frame({ pathname, children }: { pathname: string | null; children: ReactNode }) {
  const router = useRouter()

  const handleSignOut = async (): Promise<void> => {
    await fetch('/api/admin/logout', { method: 'POST' })
    router.push('/login')
    router.refresh()
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[100rem] gap-3.5 p-2.5 sm:p-3.5 lg:h-dvh lg:min-h-0 lg:overflow-hidden">
      <Sidebar pathname={pathname} onSignOut={handleSignOut} />

      <div className="flex min-w-0 flex-1 flex-col lg:min-h-0">
        <main className="scroll-thin min-w-0 flex-1 rounded-[22px] bg-surface px-3 pb-28 pt-6 sm:rounded-[26px] sm:px-6 lg:min-h-0 lg:overflow-y-auto lg:pb-6">
          {children}
        </main>
      </div>

      <TabBar pathname={pathname} onSignOut={handleSignOut} />
    </div>
  )
}

function ActiveFrame({ children }: { children: ReactNode }) {
  return <Frame pathname={usePathname()}>{children}</Frame>
}

export default function Shell({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      {/* The pathname is unknown while a dynamic route is prerendered (cacheComponents). */}
      <Suspense fallback={<Frame pathname={null}>{children}</Frame>}>
        <ActiveFrame>{children}</ActiveFrame>
      </Suspense>
    </MotionConfig>
  )
}
