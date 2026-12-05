'use client'

import { useState } from 'react'
import { usePolling } from '@/components/hooks'
import { Copy, UserPlus, Users } from 'lucide-react'
import {
  Card,
  Badge,
  Button,
  Input,
  Select,
  Modal,
  Spinner,
  EmptyState,
  adminFetch,
  Page,
  PageHeader,
  ErrorState,
  Field,
  RowMenu,
  Toast,
  useToast,
  copyText,
  tableCls,
} from '@/components/ui'
import { fmtColombo } from '@/lib/format.ts'
import { MIN_PASSWORD, ROLES } from '@/lib/staff.ts'

interface Staff {
  id: string
  username: string
  name: string
  role: string
  disabled_at: string | null
  created_at: string
}

const TINTS = ['#cdeccf', '#e3eec9', '#cfe3dc', '#f5dfb5', '#d8e4f5', '#e5d3f5']

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('')
}

/** A stable tint per account, so the same person keeps the same colour. */
function tintFor(id: string): string {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return TINTS[h % TINTS.length]
}

const EMPTY = { username: '', name: '', role: 'staff', password: '' }

/** Shown once, to set up the person's authenticator app. */
interface Enrolment {
  username: string
  totpSecret: string
  otpauthUri: string
}

export default function StaffPage() {
  const { data, loading, error, reload } = usePolling<{ staff: Staff[] }>('/api/admin/staff')
  const [form, setForm] = useState(EMPTY)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [toast, say] = useToast()
  const [formError, setFormError] = useState('')
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null)
  const [resetting, setResetting] = useState<Staff | null>(null)
  const [newPassword, setNewPassword] = useState('')

  const set = (field: keyof typeof EMPTY) => (value: string) => setForm((f) => ({ ...f, [field]: value }))

  const create = async () => {
    setBusy(true)
    setFormError('')
    try {
      const created = await adminFetch<Enrolment>('/api/admin/staff', { method: 'POST', body: JSON.stringify(form) })
      setEnrolment({ ...created, username: form.username.trim().toLowerCase() })
      setOpen(false)
      setForm(EMPTY)
      say('Account created')
      reload()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not create the account')
    } finally {
      setBusy(false)
    }
  }

  const resetSignIn = async () => {
    if (!resetting) return
    setBusy(true)
    setFormError('')
    try {
      const answer = await adminFetch<Enrolment>(`/api/admin/staff/${resetting.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ newPassword }),
      })
      setEnrolment({ ...answer, username: resetting.username })
      setResetting(null)
      setNewPassword('')
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not reset the sign in')
    } finally {
      setBusy(false)
    }
  }

  const setDisabled = async (person: Staff, disabled: boolean) => {
    if (disabled && !confirm(`Disable ${person.username}? They will not be able to sign in.`)) return
    setBusy(true)
    try {
      await adminFetch(`/api/admin/staff/${person.id}`, { method: 'PATCH', body: JSON.stringify({ disabled }) })
      say(disabled ? `${person.username} disabled` : `${person.username} enabled`)
      reload()
    } catch (e) {
      say(e instanceof Error ? e.message : 'Action failed')
    } finally {
      setBusy(false)
    }
  }

  if (loading && !data) return <Spinner />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />

  const staff = data?.staff ?? []
  const active = staff.filter((p) => !p.disabled_at).length

  return (
    <Page>
      <PageHeader
        title="Staff"
        sub={`${staff.length} accounts, ${active} active. Sign in needs a password and an authenticator code.`}
      >
        <Button
          icon={UserPlus}
          onClick={() => {
            setOpen(true)
            setFormError('')
          }}
        >
          Add account
        </Button>
      </PageHeader>

      <Card className="overflow-hidden">
        {staff.length === 0 ? (
          <EmptyState icon={Users}>No staff accounts yet. Add the first one with the button above.</EmptyState>
        ) : (
          <div className={tableCls.wrap}>
            <table className={tableCls.table}>
              <thead className={tableCls.head}>
                <tr>
                  <th className={tableCls.th}>Person</th>
                  <th className={tableCls.th}>Role</th>
                  <th className={tableCls.th}>Status</th>
                  <th className={tableCls.th}>Created</th>
                  <th className={tableCls.th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {staff.map((person) => (
                  <tr key={person.id} className={tableCls.row}>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <span
                          aria-hidden="true"
                          className={`grid h-10 w-10 flex-none place-items-center rounded-full text-[13px] font-semibold text-[rgb(19_26_21/0.78)] ${person.disabled_at ? 'opacity-50' : ''}`}
                          style={{ background: tintFor(person.id) }}
                        >
                          {initials(person.name || person.username)}
                        </span>
                        <span className="min-w-0">
                          <span className="block font-medium text-foreground">{person.name}</span>
                          <span className="block font-mono text-xs text-muted-foreground">{person.username}</span>
                        </span>
                      </div>
                    </td>
                    <td className="px-5 py-3">
                      <Badge className="bg-accent-soft text-accent capitalize">{person.role}</Badge>
                    </td>
                    <td className="px-5 py-3">
                      {person.disabled_at ? (
                        <Badge className="text-bad bg-bad/12">Disabled</Badge>
                      ) : (
                        <Badge className="text-ok bg-ok/12">Active</Badge>
                      )}
                    </td>
                    <td className="px-5 py-3 text-xs text-muted-foreground whitespace-nowrap">
                      {fmtColombo(person.created_at)}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <RowMenu
                        label={`Actions for ${person.username}`}
                        actions={[
                          {
                            label: 'Reset sign in',
                            onSelect: () => {
                              setResetting(person)
                              setNewPassword('')
                              setFormError('')
                            },
                          },
                          {
                            label: person.disabled_at ? 'Enable account' : 'Disable account',
                            tone: person.disabled_at ? 'ok' : 'bad',
                            disabled: busy,
                            onSelect: () => setDisabled(person, !person.disabled_at),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Add a staff account">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void create()
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Username">
              <Input value={form.username} onChange={set('username')} />
            </Field>
            <Field label="Name">
              <Input value={form.name} onChange={set('name')} />
            </Field>
          </div>
          <Field label="Role">
            <Select value={form.role} onChange={set('role')}>
              {ROLES.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Password" hint={`At least ${MIN_PASSWORD} characters`}>
            <Input type="password" value={form.password} onChange={set('password')} />
          </Field>
          {formError && (
            <p role="alert" className="text-sm text-bad">
              {formError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Creating…' : 'Create account'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={resetting !== null}
        onClose={() => setResetting(null)}
        title={`Reset sign in for ${resetting?.username}`}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void resetSignIn()
          }}
        >
          <p className="text-sm text-muted-foreground">
            Sets a new password and a new code secret, and ends open sessions.
          </p>
          <Field label="New password" hint={`At least ${MIN_PASSWORD} characters`}>
            <Input type="password" value={newPassword} onChange={setNewPassword} />
          </Field>
          {formError && (
            <p role="alert" className="text-sm text-bad">
              {formError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setResetting(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Resetting…' : 'Reset sign in'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={enrolment !== null} onClose={() => setEnrolment(null)} title="Set up the authenticator app">
        {enrolment && (
          <div className="space-y-3 text-sm">
            <p className="text-foreground">
              Add this key to the authenticator app for <b>{enrolment.username}</b>: choose to enter a setup key, time
              based. It is shown only now.
            </p>
            <div className="flex items-center gap-2 rounded-2xl bg-accent-soft p-3">
              <p className="min-w-0 flex-1 font-mono break-all select-all text-foreground">{enrolment.totpSecret}</p>
              <Button
                size="sm"
                variant="secondary"
                icon={Copy}
                onClick={() => copyText(enrolment.totpSecret, say, 'Setup key copied')}
              >
                Copy
              </Button>
            </div>
            <p className="font-mono text-xs break-all select-all text-muted-foreground">{enrolment.otpauthUri}</p>
            <div className="flex justify-end">
              <Button onClick={() => setEnrolment(null)}>Done</Button>
            </div>
          </div>
        )}
      </Modal>

      <Toast toast={toast} />
    </Page>
  )
}
