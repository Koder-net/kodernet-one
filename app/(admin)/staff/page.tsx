'use client'

import { useState } from 'react'
import { usePolling } from '@/components/hooks'
import { Card, Badge, Button, Input, Select, Modal, Spinner, EmptyState, adminFetch } from '@/components/ui'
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

const EMPTY = { username: '', name: '', role: 'staff', password: '' }

export default function StaffPage() {
  const { data, loading, error, reload } = usePolling<{ staff: Staff[] }>('/api/admin/staff')
  const [form, setForm] = useState(EMPTY)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [formError, setFormError] = useState('')

  const set = (field: keyof typeof EMPTY) => (value: string) => setForm((f) => ({ ...f, [field]: value }))

  const create = async () => {
    setBusy(true)
    setFormError('')
    try {
      await adminFetch('/api/admin/staff', { method: 'POST', body: JSON.stringify(form) })
      setOpen(false)
      setForm(EMPTY)
      setMsg('Account created')
      reload()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not create the account')
    } finally {
      setBusy(false)
    }
  }

  const setDisabled = async (person: Staff, disabled: boolean) => {
    if (disabled && !confirm(`Disable ${person.username}? They will not be able to sign in.`)) return
    setBusy(true)
    setMsg('')
    try {
      await adminFetch(`/api/admin/staff/${person.id}`, { method: 'PATCH', body: JSON.stringify({ disabled }) })
      reload()
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Action failed')
    } finally {
      setBusy(false)
    }
  }

  if (loading && !data) return <Spinner />
  if (error) return <p className="text-red-400">{error}</p>

  const staff = data?.staff ?? []

  return (
    <div className="space-y-5">
      <div className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold">Staff</h1>
          <p className="text-sm text-gray-500">{staff.length} accounts</p>
        </div>
        <Button onClick={() => { setOpen(true); setFormError('') }}>+ Add Account</Button>
      </div>

      {msg && (
        <Card className="p-3 px-4">
          <p className="text-sm text-gray-300">{msg}</p>
        </Card>
      )}

      <Card className="overflow-hidden">
        {staff.length === 0 ? (
          <EmptyState>No staff accounts yet.</EmptyState>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-gray-400 text-xs uppercase tracking-wide border-b border-gray-800">
                <th className="text-left px-5 py-3">Username</th>
                <th className="text-left px-5 py-3">Name</th>
                <th className="text-left px-5 py-3">Role</th>
                <th className="text-left px-5 py-3">Status</th>
                <th className="text-left px-5 py-3">Created</th>
                <th className="px-5 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {staff.map((person) => (
                <tr key={person.id} className="border-b border-gray-800/70">
                  <td className="px-5 py-3 font-mono text-xs">{person.username}</td>
                  <td className="px-5 py-3 text-gray-300">{person.name}</td>
                  <td className="px-5 py-3 text-gray-400">{person.role}</td>
                  <td className="px-5 py-3">
                    {person.disabled_at ? (
                      <Badge className="text-red-300 bg-red-500/15 ring-1 ring-red-500/30">Disabled</Badge>
                    ) : (
                      <Badge className="text-green-300 bg-green-500/15 ring-1 ring-green-500/30">Active</Badge>
                    )}
                  </td>
                  <td className="px-5 py-3 text-xs text-gray-500">{fmtColombo(person.created_at)}</td>
                  <td className="px-5 py-3 text-right">
                    <Button variant="ghost" disabled={busy} onClick={() => setDisabled(person, !person.disabled_at)}>
                      {person.disabled_at ? 'Enable' : 'Disable'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Add a staff account">
        <div className="space-y-3">
          <Input value={form.username} onChange={set('username')} placeholder="Username" className="w-full" autoFocus />
          <Input value={form.name} onChange={set('name')} placeholder="Name" className="w-full" />
          <Select value={form.role} onChange={set('role')} className="w-full">
            {ROLES.map((role) => (
              <option key={role} value={role}>{role}</option>
            ))}
          </Select>
          <Input
            type="password"
            value={form.password}
            onChange={set('password')}
            placeholder={`Password (at least ${MIN_PASSWORD} characters)`}
            className="w-full"
          />
          {formError && <p className="text-sm text-red-400">{formError}</p>}
          <Button onClick={create} disabled={busy}>
            {busy ? 'Creating…' : 'Create account'}
          </Button>
        </div>
      </Modal>
    </div>
  )
}
