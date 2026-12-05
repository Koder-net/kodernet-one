'use client'

import { useState, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { safeNextPath } from '@/lib/redirect.ts'

const FIELD =
  'w-full bg-gray-800 text-white rounded-lg px-4 py-2.5 outline-none ring-1 ring-gray-700 focus:ring-2 focus:ring-blue-500 placeholder:text-gray-600'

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
    <form
      onSubmit={handleSubmit}
      className="bg-gray-900 ring-1 ring-gray-800 p-8 rounded-2xl w-full max-w-sm space-y-4"
    >
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-white">KodernetPOS</h1>
        <p className="text-gray-500 text-sm">Central Admin Control Panel</p>
      </div>

      {breakGlass ? (
        <input type="password" placeholder="Admin secret" autoFocus {...field('secret')} />
      ) : (
        <>
          <input type="text" placeholder="Username" autoComplete="username" autoFocus {...field('username')} />
          <input type="password" placeholder="Password" autoComplete="current-password" {...field('password')} />
          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            placeholder="6-digit code"
            autoComplete="one-time-code"
            {...field('code')}
          />
        </>
      )}

      {error && <p className="text-red-400 text-sm">{error}</p>}

      <button
        type="submit"
        disabled={loading || !complete}
        className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-semibold py-2.5 rounded-lg transition-colors"
      >
        {loading ? 'Signing in…' : 'Sign In'}
      </button>

      <button
        type="button"
        onClick={() => { setBreakGlass((v) => !v); setForm(EMPTY); setError('') }}
        className="w-full text-sm text-gray-500 hover:text-white"
      >
        {breakGlass ? 'Sign in with a staff account' : 'Sign in with the admin secret'}
      </button>
    </form>
  )
}

export default function LoginPage() {
  return (
    <div className="min-h-screen bg-gray-950 flex items-center justify-center p-4">
      <Suspense fallback={null}>
        <LoginForm />
      </Suspense>
    </div>
  )
}
