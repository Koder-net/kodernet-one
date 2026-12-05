'use client'

import { useState, useMemo } from 'react'
import Link from 'next/link'
import { usePolling } from '@/components/hooks'
import { Copy, KeyRound, Plus } from 'lucide-react'
import {
  Card,
  Badge,
  Button,
  Input,
  Select,
  Modal,
  Spinner,
  EmptyState,
  Meter,
  adminFetch,
  Page,
  PageHeader,
  ErrorState,
  Segmented,
  SearchInput,
  Field,
  RowMenu,
  Toast,
  useToast,
  copyText,
  tableCls,
  type RowAction,
} from '@/components/ui'
import { fmtDate, isExpired, PLAN_TOTAL, TYPE_LABEL, TYPE_STYLE } from '@/lib/format.ts'

interface License {
  id: number
  key: string
  machine_id: string | null
  type: string
  activated_at: string | null
  expires_at: string | null
  is_active: boolean
  customer_name: string | null
  notes: string | null
  created_at: string
  installments_paid: number
  hostname: string | null
  nickname: string | null
}

function statusBadge(l: License) {
  if (!l.is_active) return <Badge className="text-bad bg-bad/12 ring-1 ring-bad/25">Deactivated</Badge>
  if (isExpired(l.expires_at)) return <Badge className="text-alert bg-alert/12 ring-1 ring-alert/25">Expired</Badge>
  if (l.machine_id) return <Badge className="text-ok bg-ok/12 ring-1 ring-ok/25">Active</Badge>
  return <Badge className="text-warn bg-warn/12 ring-1 ring-warn/25">Unused</Badge>
}

type LicenseFilter = 'all' | 'active' | 'unused' | 'expired' | 'deactivated'

export default function LicensesPage() {
  const { data, loading, error, reload } = usePolling<{ licenses: License[] }>('/api/keys/list')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<LicenseFilter>('all')
  const [busy, setBusy] = useState(false)
  const [toast, say] = useToast()

  // Generate form
  const [genOpen, setGenOpen] = useState(false)
  const [genCount, setGenCount] = useState('1')
  const [genType, setGenType] = useState('lifetime')
  const [genCustomer, setGenCustomer] = useState('')
  const [genNotes, setGenNotes] = useState('')
  const [genResult, setGenResult] = useState<string[]>([])

  // Edit form
  const [editing, setEditing] = useState<License | null>(null)
  const [editCustomer, setEditCustomer] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [editType, setEditType] = useState('lifetime')

  const licenses = useMemo(() => data?.licenses ?? [], [data])

  const stats = useMemo(
    () => ({
      total: licenses.length,
      active: licenses.filter((l) => l.machine_id && l.is_active && !isExpired(l.expires_at)).length,
      unused: licenses.filter((l) => !l.machine_id && l.is_active).length,
      expired: licenses.filter((l) => isExpired(l.expires_at) && l.is_active).length,
      deactivated: licenses.filter((l) => !l.is_active).length,
    }),
    [licenses],
  )

  const filtered = useMemo(
    () =>
      licenses.filter((l) => {
        const q = search.toLowerCase()
        const matchesSearch =
          !q || [l.key, l.customer_name, l.notes, l.hostname, l.nickname].some((f) => f?.toLowerCase().includes(q))
        const matchesFilter =
          filter === 'all' ||
          (filter === 'active' && l.machine_id && l.is_active && !isExpired(l.expires_at)) ||
          (filter === 'unused' && !l.machine_id && l.is_active) ||
          (filter === 'expired' && isExpired(l.expires_at) && l.is_active) ||
          (filter === 'deactivated' && !l.is_active)
        return matchesSearch && matchesFilter
      }),
    [licenses, search, filter],
  )

  const call = async (url: string, body: Record<string, unknown>, confirmMsg?: string) => {
    if (confirmMsg && !confirm(confirmMsg)) return
    setBusy(true)
    try {
      const res = await adminFetch<{ message?: string }>(url, { method: 'POST', body: JSON.stringify(body) })
      say(res.message ?? 'Done')
      reload()
    } catch (e) {
      say(e instanceof Error ? e.message : 'Action failed')
    } finally {
      setBusy(false)
    }
  }

  const handleGenerate = async () => {
    setBusy(true)
    try {
      const res = await adminFetch<{ keys: string[] }>('/api/keys/generate', {
        method: 'POST',
        body: JSON.stringify({
          count: Number(genCount),
          type: genType,
          customer_name: genCustomer || undefined,
          notes: genNotes || undefined,
        }),
      })
      setGenResult(res.keys)
      setGenCustomer('')
      setGenNotes('')
      setGenCount('1')
      reload()
    } catch (e) {
      say(e instanceof Error ? e.message : 'Generation failed')
    } finally {
      setBusy(false)
    }
  }

  const handleRecordPayment = async (l: License) => {
    const total = PLAN_TOTAL[l.type]
    const next = (l.installments_paid ?? 0) + 1
    const question =
      next >= total
        ? `Record FINAL payment (${next}/${total}) for ${l.key}?\n\nThis upgrades the license to LIFETIME.`
        : `Record payment ${next}/${total} for ${l.key}?\n\nThis extends access by 30 days.`
    await call('/api/keys/extend', { key: l.key }, question)
  }

  const openEdit = (l: License) => {
    setEditing(l)
    setEditCustomer(l.customer_name ?? '')
    setEditNotes(l.notes ?? '')
    setEditType(l.type)
  }

  const actionsFor = (l: License): RowAction[] => {
    const list: RowAction[] = []
    if (l.is_active && PLAN_TOTAL[l.type] && l.machine_id)
      list.push({ label: 'Record payment', tone: 'ok', disabled: busy, onSelect: () => handleRecordPayment(l) })
    list.push({ label: 'Edit details', onSelect: () => openEdit(l) })
    list.push({ label: 'Copy key', onSelect: () => copyText(l.key, say, 'Key copied') })
    if (l.machine_id)
      list.push({
        label: 'Unbind from device',
        tone: 'warn',
        disabled: busy,
        onSelect: () =>
          call(
            '/api/keys/unbind',
            { key: l.key },
            `Release ${l.key} from its current machine?\n\nThe customer will be able to activate it on a different computer.`,
          ),
      })
    if (l.is_active)
      list.push({
        label: 'Deactivate',
        tone: 'bad',
        disabled: busy,
        onSelect: () => call('/api/keys/deactivate', { key: l.key }, `Deactivate ${l.key}?`),
      })
    else
      list.push({
        label: 'Reactivate',
        tone: 'ok',
        disabled: busy,
        onSelect: () => call('/api/keys/reactivate', { key: l.key }, `Reactivate ${l.key}?`),
      })
    if (!l.machine_id && !l.activated_at)
      list.push({
        label: 'Delete key',
        tone: 'bad',
        disabled: busy,
        onSelect: () => call('/api/keys/delete', { key: l.key }, `Permanently delete unused key ${l.key}?`),
      })
    return list
  }

  if (loading && !data) return <Spinner />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />

  return (
    <Page>
      <PageHeader title="Licenses" sub={`${filtered.length} of ${licenses.length} keys`}>
        <Button
          icon={Plus}
          onClick={() => {
            setGenOpen(true)
            setGenResult([])
          }}
        >
          Generate keys
        </Button>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search key, customer, notes"
          className="w-full sm:w-80"
        />
        <Segmented
          id="lic-filter"
          label="Filter licenses"
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'all', label: `All ${stats.total}` },
            { id: 'active', label: `Active ${stats.active}` },
            { id: 'unused', label: `Unused ${stats.unused}` },
            { id: 'expired', label: `Expired ${stats.expired}` },
            { id: 'deactivated', label: `Deactivated ${stats.deactivated}` },
          ]}
        />
      </div>

      <Card className="overflow-hidden">
        <div className={tableCls.wrap}>
          <table className={tableCls.table}>
            <thead className={tableCls.head}>
              <tr>
                <th className={tableCls.th}>Key</th>
                <th className={tableCls.th}>Customer</th>
                <th className={tableCls.th}>Type</th>
                <th className={tableCls.th}>Status</th>
                <th className={tableCls.th}>Device</th>
                <th className={tableCls.th}>Expires</th>
                <th className={tableCls.th}>Installments</th>
                <th className={tableCls.th}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((l) => (
                <tr key={l.id} className={tableCls.row}>
                  <td className="px-5 py-3.5">
                    <button
                      type="button"
                      onClick={() => copyText(l.key, say, 'Key copied')}
                      title="Copy key"
                      className="group inline-flex items-center gap-1.5 rounded-md font-mono text-xs text-foreground hover:text-accent"
                    >
                      {l.key}
                      <Copy
                        className="h-3 w-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
                        aria-hidden="true"
                      />
                    </button>
                  </td>
                  <td className="px-5 py-3.5 text-foreground text-xs">
                    {l.customer_name ?? <span className="text-faint">-</span>}
                    {l.notes && <div className="text-faint truncate max-w-40">{l.notes}</div>}
                  </td>
                  <td className="px-5 py-3.5">
                    <Badge className={TYPE_STYLE[l.type] ?? ''}>{TYPE_LABEL[l.type] ?? l.type}</Badge>
                  </td>
                  <td className="px-5 py-3.5">{statusBadge(l)}</td>
                  <td className="px-5 py-3.5 text-xs">
                    {l.machine_id ? (
                      <Link href={`/installations/${l.machine_id}`} className="text-foreground hover:text-accent">
                        {l.nickname ?? l.hostname ?? `${l.machine_id.slice(0, 10)}…`}
                      </Link>
                    ) : (
                      <span className="text-faint">Unbound</span>
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-xs">
                    {l.type === 'lifetime' ? (
                      <span className="text-violet">Never</span>
                    ) : l.expires_at ? (
                      <span className={isExpired(l.expires_at) ? 'text-alert' : 'text-muted-foreground'}>
                        {fmtDate(l.expires_at)}
                      </span>
                    ) : (
                      <span className="text-faint">On activation</span>
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-xs w-32">
                    {PLAN_TOTAL[l.type] ? (
                      <>
                        <span className="text-foreground">
                          {l.installments_paid ?? 0} / {PLAN_TOTAL[l.type]} paid
                        </span>
                        <Meter
                          pct={((l.installments_paid ?? 0) / PLAN_TOTAL[l.type]) * 100}
                          color="bg-ok"
                          className="mt-1"
                        />
                      </>
                    ) : (
                      <span className="text-faint">-</span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right">
                    <RowMenu label={`Actions for ${l.key}`} actions={actionsFor(l)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <EmptyState icon={KeyRound}>
              {licenses.length
                ? 'No licenses match these filters.'
                : 'No keys yet. Generate the first one with the button above.'}
            </EmptyState>
          )}
        </div>
      </Card>

      {/* Generate modal */}
      <Modal open={genOpen} onClose={() => setGenOpen(false)} title="Generate license keys">
        <div className="space-y-4">
          <div className="grid grid-cols-[1fr_96px] gap-3">
            <Field label="Type">
              <Select value={genType} onChange={setGenType}>
                <option value="lifetime">Lifetime (full payment)</option>
                <option value="6month">6-Month Plan (6 installments)</option>
                <option value="1year">1-Year Plan (12 installments)</option>
              </Select>
            </Field>
            <Field label="Count">
              <Input type="number" min={1} max={50} value={genCount} onChange={setGenCount} />
            </Field>
          </div>
          <Field label="Customer name" hint="Optional">
            <Input value={genCustomer} onChange={setGenCustomer} />
          </Field>
          <Field label="Notes" hint="Optional">
            <Input value={genNotes} onChange={setGenNotes} />
          </Field>

          {genResult.length > 0 && (
            <div className="rounded-2xl bg-accent-soft p-4 space-y-2">
              <div className="flex justify-between items-center gap-3">
                <p className="text-xs font-medium text-foreground">Shown once. Send these to the customer now.</p>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={Copy}
                  onClick={() => copyText(genResult.join('\n'), say, 'Keys copied')}
                >
                  Copy all
                </Button>
              </div>
              {genResult.map((k) => (
                <code key={k} className="block text-foreground font-mono text-sm">
                  {k}
                </code>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setGenOpen(false)}>
              Close
            </Button>
            <Button onClick={handleGenerate} disabled={busy}>
              {busy ? 'Generating…' : 'Generate'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Edit modal */}
      <Modal open={!!editing} onClose={() => setEditing(null)} title={`Edit ${editing?.key ?? ''}`}>
        <div className="space-y-4">
          <Field label="Customer name">
            <Input value={editCustomer} onChange={setEditCustomer} />
          </Field>
          <Field label="Notes">
            <Input value={editNotes} onChange={setEditNotes} />
          </Field>
          <Field
            label="Plan type"
            hint={
              editing && editType !== editing.type ? (
                <span className="text-warn">
                  {editType === 'lifetime'
                    ? 'Changing to Lifetime clears the expiry date.'
                    : 'Changing plan resets the expiry to 30 days from now, if already activated.'}
                </span>
              ) : undefined
            }
          >
            <Select value={editType} onChange={setEditType}>
              <option value="lifetime">Lifetime</option>
              <option value="6month">6-Month Plan</option>
              <option value="1year">1-Year Plan</option>
            </Select>
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button
              disabled={busy}
              onClick={async () => {
                await call('/api/keys/update', {
                  key: editing!.key,
                  customer_name: editCustomer,
                  notes: editNotes,
                  type: editType,
                })
                setEditing(null)
              }}
            >
              Save
            </Button>
          </div>
        </div>
      </Modal>

      <Toast toast={toast} />
    </Page>
  )
}
