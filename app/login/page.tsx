'use client'

import { useState, Suspense } from 'react'
import Image from 'next/image'
import { useRouter, useSearchParams } from 'next/navigation'
import { motion, MotionConfig } from 'motion/react'
import { KeyRound, ShieldCheck } from 'lucide-react'
import { safeNextPath } from '@/lib/redirect.ts'
import { EASE_OUT } from '@/components/ui'

const FIELD =
  'h-12 w-full rounded-xl bg-field px-3.5 text-[15px] text-foreground outline-none ring-1 ring-inset ring-border transition-shadow focus:ring-2 focus:ring-ring'
const LABEL = 'grid gap-1.5 text-[13px] font-medium text-muted-foreground'

const EMPTY = { username: '', password: '', code: '', secret: '' }

function LoginForm() {
  const router = useRouter()
  const params = useSearchParams()
  const [breakGlass, setBreakGlass] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const field = (name: keyof typeof EMPTY) => ({
    name,
    value: form[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      setForm((f) => ({ ...f, [name]: e.target.value }))
      setError('')
    },
    className: FIELD,
  })

  const complete = breakGlass ? form.secret : form.username && form.password && form.code

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const { secret, ...staff } = form
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(breakGlass ? { secret } : staff),
      })
      if (res.ok) {
        setForm(EMPTY)
        router.push(safeNextPath(params.get('next')))
        router.refresh()
      } else {
        const data = await res.json().catch(() => ({}))
        setError(data.error ?? 'Sign in failed')
      }
    } catch {
      setError('Unable to reach the server')
    } finally {
      setLoading(false)
    }
  }

  return (
    <motion.form
      onSubmit={handleSubmit}
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.6, ease: EASE_OUT }}
      className="w-full max-w-[380px] space-y-5"
    >
      <div>
        <span className="mb-6 block h-11 lg:hidden">
          <Image
            src="/brand/mark-light.png"
            alt="Kodernet"
            width={158}
            height={256}
            className="h-full w-auto dark:hidden"
            priority
          />
          <Image
            src="/brand/mark-dark.png"
            alt="Kodernet"
            width={256}
            height={256}
            className="hidden h-full w-auto rounded-[22%] dark:block"
            priority
          />
        </span>
        <h1 className="text-[30px] font-semibold leading-[1.1] tracking-[-0.035em]">Sign in</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {breakGlass
            ? 'Break-glass access with the admin secret. Every action is audited.'
            : 'Use your staff account and the code from your authenticator app.'}
        </p>
      </div>

      {breakGlass ? (
        <label className={LABEL}>
          Admin secret
          <input type="password" autoFocus {...field('secret')} />
        </label>
      ) : (
        <>
          <label className={LABEL}>
            Username
            <input type="text" autoComplete="username" autoFocus {...field('username')} />
          </label>
          <label className={LABEL}>
            Password
            <input type="password" autoComplete="current-password" {...field('password')} />
          </label>
          <label className={LABEL}>
            Authenticator code
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={6}
              autoComplete="one-time-code"
              {...field('code')}
              className={`${FIELD} font-mono tracking-[0.3em]`}
            />
            <span className="text-xs font-normal text-faint">6 digits, changes every 30 seconds</span>
          </label>
        </>
      )}

      {error && (
        <p role="alert" className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-sm text-bad">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={loading || !complete}
        className="btn-primary h-12 w-full rounded-full text-[15px] font-semibold transition-transform active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {loading ? 'Signing in…' : 'Sign in'}
      </button>

      <button
        type="button"
        onClick={() => {
          setBreakGlass((v) => !v)
          setForm(EMPTY)
          setError('')
        }}
        className="mx-auto flex items-center gap-2 rounded-full px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent-soft hover:text-foreground"
      >
        {breakGlass ? (
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        ) : (
          <KeyRound className="h-4 w-4" aria-hidden="true" />
        )}
        {breakGlass ? 'Use a staff account instead' : 'Use the admin secret instead'}
      </button>
    </motion.form>
  )
}

export default function LoginPage() {
  return (
    <MotionConfig reducedMotion="user">
      <div className="mx-auto flex min-h-dvh w-full max-w-[100rem] gap-3.5 p-2.5 sm:p-3.5">
        <aside className="hero-card relative hidden flex-1 flex-col justify-between overflow-hidden rounded-[26px] p-10 lg:flex xl:p-14">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-40 -right-40 h-[520px] w-[520px] rounded-full border-[56px] border-white/[0.04]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-16 -right-16 h-[280px] w-[280px] rounded-full border-[40px] border-brand-300/10"
          />
          <Image
            src="/brand/wordmark-dark.png"
            alt="Kodernet"
            width={640}
            height={111}
            priority
            className="h-auto w-[200px]"
          />
          <div className="relative max-w-[30rem]">
            <p className="text-[40px] font-semibold leading-[1.05] tracking-[-0.04em] xl:text-[48px]">
              Licences, fleet and prices in one place.
            </p>
            <p className="mt-4 text-[15px] leading-relaxed text-white/70">
              Kodernet One keeps every POS installation, licence key and catalog price in step.
            </p>
          </div>
        </aside>
        <main className="flex flex-1 items-center justify-center rounded-[26px] bg-surface px-5 py-12 lg:max-w-[560px]">
          <Suspense fallback={null}>
            <LoginForm />
          </Suspense>
        </main>
      </div>
    </MotionConfig>
  )
}
