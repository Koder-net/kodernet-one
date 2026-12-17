'use client'

import { useState, useMemo } from 'react'
import Link from 'next/link'
import { usePolling } from '@/components/hooks'
import { Bell, Copy, CreditCard, KeyRound, Plus } from 'lucide-react'
import {
  Card,
  Badge,
  Button,
  Input,
  Select,
  Modal,
  Spinner,
  RowsLoading,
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
import {
  EDITION_LABEL,
  EDITION_STYLE,
  fmtColombo,
  fmtDate,
  fmtMoney,
  isExpired,
  PLAN_TOTAL,
  TYPE_LABEL,
  TYPE_STYLE,
} from '@/lib/format.ts'
import { colomboDate } from '@/lib/input.ts'
import { addMonthsColombo } from '@/lib/sales/license-charges.ts'

interface License {
  id: number
  key: string
  machine_id: string | null
  type: string
  edition: string
  activated_at: string | null
  expires_at: string | null
  is_active: boolean
  customer_name: string | null
  customer_phone: string | null
  customer_email: string | null
  notes: string | null
  created_at: string
  installments_paid: number
  hostname: string | null
  nickname: string | null
}

interface ChargeRow {
  id: string
  charge_kind: 'instalment' | 'yearly_fee' | 'one_time'
  instalment_no: number | null
  amount: string
  due_at: string
  paid_at: string | null
  account_name: string | null
}

interface ChargesResponse {
  charges: ChargeRow[]
  schedule: {
    status: 'ok' | 'warning' | 'locked'
    warningAt: string | null
    lockAt: string | null
    graceDaysRemaining: number | null
  }
}

interface AccountOption {
  id: string
  name: string
  balance: string
}

function LicenseChargesModal({
  license,
  accounts,
  onClose,
  onChanged,
  say,
}: {
  license: License
  accounts: AccountOption[]
  onClose: () => void
  onChanged: () => void
  say: (msg: string) => void
}) {
  const { data, loading, error, reload } = usePolling<ChargesResponse>(
    `/api/admin/licenses/${license.id}/charges`,
  )
  const [mode, setMode] = useState<'instalment_plan' | 'yearly_fee' | 'one_time'>('instalment_plan')
  const [totalAmount, setTotalAmount] = useState('92,500.00')
  const [startDate, setStartDate] = useState(() =>
    license.activated_at ? colomboDate(new Date(license.activated_at)) : colomboDate(new Date()),
  )
  const [singleAmount, setSingleAmount] = useState('12,500.00')
  const [dueDate, setDueDate] = useState(() =>
    addMonthsColombo(license.activated_at ? colomboDate(new Date(license.activated_at)) : colomboDate(new Date()), 12),
  )
  const [formError, setFormError] = useState('')
  const [payingCharge, setPayingCharge] = useState<ChargeRow | null>(null)
  const [payAccountId, setPayAccountId] = useState('')
  const [payDate, setPayDate] = useState(() => colomboDate(new Date()))
  const [payError, setPayError] = useState('')
  const [unlockDays, setUnlockDays] = useState('7')
  const [unlockToken, setUnlockToken] = useState('')
  const [unlockExpires, setUnlockExpires] = useState('')
  const [unlockError, setUnlockError] = useState('')
  const [busy, setBusy] = useState(false)

  const effectivePayAccountId = accounts.some((a) => a.id === payAccountId)
    ? payAccountId
    : (accounts[0]?.id ?? '')

  const createPlanOrCharge = async () => {
    setBusy(true)
    setFormError('')
    try {
      const payload =
        mode === 'instalment_plan'
          ? { mode, totalAmount, startDate }
          : { mode, amount: singleAmount, dueDate }
      const res = await adminFetch<{ created: number }>(`/api/admin/licenses/${license.id}/charges`, {
        method: 'POST',
        body: JSON.stringify(payload),
      })
      say(res.created === 12 ? 'Created 12 monthly instalment charges' : 'Charge added')
      reload()
      onChanged()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not create charge')
    } finally {
      setBusy(false)
    }
  }

  const recordChargePayment = async () => {
    if (!payingCharge) return
    setBusy(true)
    setPayError('')
    try {
      await adminFetch(`/api/admin/licenses/${license.id}/charges/${payingCharge.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({ paidOn: payDate || undefined, accountId: effectivePayAccountId }),
      })
      setPayingCharge(null)
      say('Charge payment recorded')
      reload()
      onChanged()
    } catch (e) {
      setPayError(e instanceof Error ? e.message : 'Could not record payment')
    } finally {
      setBusy(false)
    }
  }

  const createOfflineUnlock = async () => {
    setBusy(true)
    setUnlockError('')
    try {
      const res = await adminFetch<{ token: string; expires_at: string }>(
        `/api/admin/licenses/${license.id}/offline-unlock`,
        {
          method: 'POST',
          body: JSON.stringify({ validDays: Number(unlockDays) }),
        },
      )
      setUnlockToken(res.token)
      setUnlockExpires(res.expires_at)
      say('Offline unlock code generated')
    } catch (e) {
      setUnlockError(e instanceof Error ? e.message : 'Could not generate offline unlock code')
    } finally {
      setBusy(false)
    }
  }

  const charges = data?.charges ?? []
  const schedule = data?.schedule

  return (
    <Modal open onClose={onClose} title={`Charges · ${license.key}`} width="max-w-2xl">
      {loading && !data ? (
        <RowsLoading rows={5} />
      ) : error && !data ? (
        <ErrorState message={error} onRetry={reload} />
      ) : (
        <div className="space-y-5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-surface p-4">
            <div>
              <p className="text-xs text-muted-foreground">Customer</p>
              <p className="font-semibold text-foreground">{license.customer_name ?? 'No customer'}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {license.activated_at ? `Activated ${fmtDate(license.activated_at)}` : 'Not activated yet'}
              </p>
            </div>
            {schedule && (
              <div className="text-right">
                {schedule.status === 'locked' ? (
                  <Badge className="text-bad bg-bad/12 ring-1 ring-bad/25">Locked (overdue)</Badge>
                ) : schedule.status === 'warning' ? (
                  <Badge className="text-warn bg-warn/12 ring-1 ring-warn/25">
                    Warning · {schedule.graceDaysRemaining}d left
                  </Badge>
                ) : (
                  <Badge className="text-ok bg-ok/12 ring-1 ring-ok/25">Schedule OK</Badge>
                )}
              </div>
            )}
          </div>

          <form
            className="space-y-3 rounded-2xl bg-surface p-4"
            onSubmit={(e) => {
              e.preventDefault()
              void createPlanOrCharge()
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Add charges</p>
              <Segmented
                id="charge-mode"
                label="Charge mode"
                value={mode}
                onChange={(m) => {
                  setMode(m)
                  setFormError('')
                }}
                options={[
                  { id: 'instalment_plan', label: '12-month plan' },
                  { id: 'yearly_fee', label: 'Yearly fee' },
                  { id: 'one_time', label: 'One-time' },
                ]}
              />
            </div>

            {mode === 'instalment_plan' ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Total plan amount (Rs.)">
                  <Input value={totalAmount} onChange={setTotalAmount} placeholder="92,500.00" />
                </Field>
                <Field label="First due date" hint="Creates 12 monthly charges">
                  <Input type="date" value={startDate} onChange={setStartDate} />
                </Field>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Amount (Rs.)">
                  <Input value={singleAmount} onChange={setSingleAmount} placeholder="12,500.00" />
                </Field>
                <Field label="Due date" hint={mode === 'yearly_fee' ? 'Fixed date from activation (D6)' : undefined}>
                  <Input type="date" value={dueDate} onChange={setDueDate} />
                </Field>
              </div>
            )}

            {formError && (
              <p role="alert" className="text-xs text-bad">
                {formError}
              </p>
            )}
            <div className="flex justify-end">
              <Button size="sm" type="submit" disabled={busy}>
                {busy ? 'Saving…' : mode === 'instalment_plan' ? 'Create 12 charges' : 'Add charge'}
              </Button>
            </div>
          </form>

          {charges.length === 0 ? (
            <p className="rounded-2xl bg-surface px-4 py-3 text-xs text-muted-foreground">
              No scheduled charges on this key yet.
            </p>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-border">
              <table className={tableCls.table}>
                <thead className={tableCls.head}>
                  <tr>
                    <th className={tableCls.th}>Charge</th>
                    <th className={tableCls.th}>Due</th>
                    <th className={`${tableCls.th} text-right`}>Amount</th>
                    <th className={tableCls.th}>Paid</th>
                    <th className={tableCls.th}>
                      <span className="sr-only">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {charges.map((ch) => (
                    <tr key={ch.id} className="border-t border-border">
                      <td className="px-4 py-2.5 text-foreground">
                        {ch.charge_kind === 'instalment'
                          ? `Instalment ${ch.instalment_no ?? ''}/12`
                          : ch.charge_kind === 'yearly_fee'
                            ? 'Yearly fee'
                            : 'One-time'}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground">{fmtDate(ch.due_at)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-medium">{fmtMoney(ch.amount)}</td>
                      <td className="px-4 py-2.5 text-xs">
                        {ch.paid_at ? (
                          <span className="text-ok">
                            {fmtColombo(ch.paid_at)}
                            {ch.account_name ? ` · ${ch.account_name}` : ''}
                          </span>
                        ) : (
                          <Badge className="text-warn bg-warn/12">Unpaid</Badge>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        {!ch.paid_at && (
                          <Button
                            size="sm"
                            variant="secondary"
                            icon={CreditCard}
                            disabled={busy}
                            onClick={() => {
                              setPayingCharge(ch)
                              setPayError('')
                            }}
                          >
                            Pay
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {payingCharge && (
            <form
              className="space-y-3 rounded-2xl border border-border bg-surface p-4"
              onSubmit={(e) => {
                e.preventDefault()
                void recordChargePayment()
              }}
            >
              <p className="font-medium text-foreground">
                Record payment for {fmtMoney(payingCharge.amount)}
              </p>
              {accounts.length === 0 ? (
                <p role="alert" className="text-xs text-warn">
                  No accounts exist yet.{' '}
                  <Link href="/accounts" className="font-semibold underline">
                    Create an account
                  </Link>{' '}
                  first.
                </p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Deposit to account">
                    <Select value={effectivePayAccountId} onChange={setPayAccountId}>
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name} ({fmtMoney(a.balance)})
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Paid date">
                    <Input type="date" value={payDate} onChange={setPayDate} />
                  </Field>
                </div>
              )}
              {payError && (
                <p role="alert" className="text-xs text-bad">
                  {payError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="secondary" onClick={() => setPayingCharge(null)}>
                  Cancel
                </Button>
                <Button size="sm" type="submit" disabled={busy || !effectivePayAccountId}>
                  {busy ? 'Saving…' : 'Confirm payment'}
                </Button>
              </div>
            </form>
          )}

          {license.machine_id && license.is_active && (
            <div className="space-y-3 rounded-2xl bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Offline unlock code
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Issues a signed unlock code bound to this device when the shop has no internet after paying.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Select value={unlockDays} onChange={setUnlockDays}>
                    <option value="3">3 days</option>
                    <option value="7">7 days</option>
                    <option value="14">14 days</option>
                    <option value="30">30 days</option>
                  </Select>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void createOfflineUnlock()}>
                    Generate code
                  </Button>
                </div>
              </div>
              {unlockError && (
                <p role="alert" className="text-xs text-bad">
                  {unlockError}
                </p>
              )}
              {unlockToken && (
                <div className="space-y-2 rounded-xl border border-border bg-card p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">
                      Valid until {fmtColombo(unlockExpires)}
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={Copy}
                      onClick={() => copyText(unlockToken, say, 'Unlock code copied')}
                    >
                      Copy
                    </Button>
                  </div>
                  <code className="block break-all font-mono text-xs text-foreground">{unlockToken}</code>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

function ChargeRemindersModal({
  licenses,
  onClose,
  say,
}: {
  licenses: License[]
  onClose: () => void
  say: (msg: string) => void
}) {
  const [beforeDueDays, setBeforeDueDays] = useState('3')
  const parsedDays = Number.parseInt(beforeDueDays, 10)
  const validDays = Number.isInteger(parsedDays) && parsedDays >= 1 && parsedDays <= 14 ? parsedDays : 3

  const { data, loading, reload } = usePolling<{
    candidates: {
      chargeId: string
      licenseId: number
      keyPreview: string
      customerName: string | null
      hasPhone: boolean
      hasEmail: boolean
      chargeKind: string
      instalmentNo: number | null
      amount: string
      dueAt: string
      stage: 'before_due' | 'warning_week'
      existingStatus: 'sent' | 'failed' | null
    }[]
    logs: {
      id: string
      licenseId: number
      keyPreview: string
      customerName: string | null
      amount: string
      stage: 'before_due' | 'warning_week'
      channel: 'whatsapp' | 'email'
      status: 'sent' | 'failed'
      attemptCount: number
      provider: string
      errorReason: string | null
      sentAt: string
    }[]
  }>(`/api/admin/reminders?beforeDueDays=${validDays}`)

  const [mode, setMode] = useState<'manual' | 'api'>('manual')
  const [retryFailed, setRetryFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [shareUrls, setShareUrls] = useState<{ key: string; url: string; channel: string }[]>([])

  const candidates = data?.candidates ?? []
  const logs = data?.logs ?? []

  async function runNow() {
    setBusy(true)
    setShareUrls([])
    try {
      const res = await adminFetch<{
        sent: number
        failed: number
        skippedExisting: number
        missingContact: number
        outcomes: { chargeId: string; stage: string; channel?: string; shareUrl?: string }[]
      }>('/api/admin/reminders', {
        method: 'POST',
        body: JSON.stringify({ beforeDueDays: validDays, mode, retryFailed }),
      })
      const links = res.outcomes
        .filter((o) => typeof o.shareUrl === 'string' && o.shareUrl.length > 0)
        .map((o) => ({ key: `${o.chargeId}:${o.stage}`, channel: o.channel ?? 'whatsapp', url: o.shareUrl! }))
      setShareUrls(links)
      say(
        `Reminders complete: ${res.sent} sent, ${res.skippedExisting} already sent, ${res.failed} failed, ${res.missingContact} no contact`
      )
      reload()
    } catch (e) {
      say(e instanceof Error ? e.message : 'Failed to run reminders')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="Charge reminders (S3; D13)" width="max-w-3xl">
      <div className="space-y-4 text-sm">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Before-due window (days)">
            <Input type="number" min={1} max={14} value={beforeDueDays} onChange={setBeforeDueDays} />
          </Field>
          <Field label="Delivery method">
            <Select value={mode} onChange={(v) => setMode(v as 'manual' | 'api')}>
              <option value="manual">Prepare WhatsApp / Email links & log</option>
              <option value="api">Automated gateway API (retry up to 3x)</option>
            </Select>
          </Field>
          <Field label="Failed attempts">
            <Select value={retryFailed ? 'retry' : 'skip'} onChange={(v) => setRetryFailed(v === 'retry')}>
              <option value="skip">Skip failed</option>
              <option value="retry">Retry failed rows</option>
            </Select>
          </Field>
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            One reminder per charge per stage (`before_due` and 7-day `warning_week`). Already-sent rows are never
            duplicated.
          </p>
          <Button icon={Bell} onClick={() => void runNow()} disabled={busy || loading}>
            {busy ? 'Running…' : 'Run reminders'}
          </Button>
        </div>

        {shareUrls.length > 0 && (
          <div className="space-y-1.5 rounded-2xl bg-good/10 p-3 text-xs text-good ring-1 ring-inset ring-good/25">
            <p className="font-semibold">Prepared reminder links ({shareUrls.length}):</p>
            <div className="flex flex-wrap gap-3">
              {shareUrls.map((l) => (
                <a key={l.key} href={l.url} target="_blank" rel="noopener noreferrer" className="underline font-medium">
                  Open {l.channel}
                </a>
              ))}
            </div>
          </div>
        )}

        <div>
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Eligible charges ({candidates.length})
          </p>
          {loading && !data ? (
            <RowsLoading rows={3} />
          ) : candidates.length === 0 ? (
            <p className="rounded-xl bg-surface p-3 text-xs text-muted-foreground">
              No charges are currently within the before-due window or warning week.
            </p>
          ) : (
            <div className="max-h-48 overflow-y-auto rounded-2xl border border-border">
              <table className={tableCls.table}>
                <thead className={tableCls.head}>
                  <tr>
                    <th className={tableCls.th}>Customer / Key</th>
                    <th className={tableCls.th}>Stage</th>
                    <th className={tableCls.th}>Due</th>
                    <th className={`${tableCls.th} text-right`}>Amount</th>
                    <th className={tableCls.th}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {candidates.map((c) => (
                    <tr key={`${c.chargeId}:${c.stage}`} className="border-t border-border text-xs">
                      <td className="px-3 py-2">
                        <p className="font-medium text-foreground">{c.customerName || 'Unnamed'}</p>
                        <p className="text-[11px] font-mono text-muted-foreground">{licenses.find((x) => x.id === c.licenseId)?.key ?? c.keyPreview}</p>
                      </td>
                      <td className="px-3 py-2 capitalize">{c.stage.replace('_', ' ')}</td>
                      <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">{fmtDate(c.dueAt)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{fmtMoney(c.amount)}</td>
                      <td className="px-3 py-2">
                        {!c.hasPhone && !c.hasEmail ? (
                          <Badge className="bg-warn/15 text-warn">No contact</Badge>
                        ) : c.existingStatus === 'sent' ? (
                          <Badge className="bg-good/15 text-good">Sent</Badge>
                        ) : c.existingStatus === 'failed' ? (
                          <Badge className="bg-bad/15 text-bad">Failed</Badge>
                        ) : (
                          <Badge className="bg-accent/15 text-accent">Pending</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div>
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Recent reminder log ({logs.length})
          </p>
          {logs.length === 0 ? (
            <p className="text-xs text-muted-foreground">No reminders logged yet.</p>
          ) : (
            <div className="max-h-44 overflow-y-auto rounded-2xl border border-border">
              <table className={tableCls.table}>
                <thead className={tableCls.head}>
                  <tr>
                    <th className={tableCls.th}>Key</th>
                    <th className={tableCls.th}>Stage</th>
                    <th className={tableCls.th}>Channel</th>
                    <th className={tableCls.th}>Status</th>
                    <th className={tableCls.th}>Sent</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id} className="border-t border-border text-xs">
                      <td className="px-3 py-2 font-mono text-foreground">{licenses.find((x) => x.id === l.licenseId)?.key ?? l.keyPreview}</td>
                      <td className="px-3 py-2 capitalize">{l.stage.replace('_', ' ')}</td>
                      <td className="px-3 py-2 capitalize text-muted-foreground">{l.channel}</td>
                      <td className="px-3 py-2">
                        <Badge className={l.status === 'sent' ? 'bg-good/15 text-good' : 'bg-bad/15 text-bad'}>
                          {l.status} ({l.attemptCount})
                        </Badge>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">{fmtColombo(l.sentAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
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
  const accountsRes = usePolling<{ accounts: AccountOption[] }>('/api/admin/accounts')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<LicenseFilter>('all')
  const [busy, setBusy] = useState(false)
  const [toast, say] = useToast()
  const [chargesFor, setChargesFor] = useState<License | null>(null)
  const [remindersOpen, setRemindersOpen] = useState(false)

  // Generate form
  const [genOpen, setGenOpen] = useState(false)
  const [genCount, setGenCount] = useState('1')
  const [genType, setGenType] = useState('lifetime')
  const [genEdition, setGenEdition] = useState('pro_offline')
  const [genCustomer, setGenCustomer] = useState('')
  const [genNotes, setGenNotes] = useState('')
  const [genResult, setGenResult] = useState<string[]>([])

  // Edit form
  const [editing, setEditing] = useState<License | null>(null)
  const [editCustomer, setEditCustomer] = useState('')
  const [editPhone, setEditPhone] = useState('')
  const [editEmail, setEditEmail] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [editType, setEditType] = useState('lifetime')
  const [editEdition, setEditEdition] = useState('pro_offline')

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
          edition: genEdition,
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
    await call('/api/keys/extend', { id: l.id }, question)
  }

  const openEdit = (l: License) => {
    setEditing(l)
    setEditCustomer(l.customer_name ?? '')
    setEditPhone(l.customer_phone ?? '')
    setEditEmail(l.customer_email ?? '')
    setEditNotes(l.notes ?? '')
    setEditType(l.type)
    setEditEdition(l.edition ?? 'pro_offline')
  }

  const actionsFor = (l: License): RowAction[] => {
    const list: RowAction[] = []
    list.push({ label: 'Manage charges', onSelect: () => setChargesFor(l) })
    if (l.is_active && PLAN_TOTAL[l.type] && l.machine_id)
      list.push({ label: 'Record payment', tone: 'ok', disabled: busy, onSelect: () => handleRecordPayment(l) })
    list.push({ label: 'Edit details', onSelect: () => openEdit(l) })
    if (l.machine_id)
      list.push({
        label: 'Unbind from device',
        tone: 'warn',
        disabled: busy,
        onSelect: () =>
          call(
            '/api/keys/unbind',
            { id: l.id },
            `Release ${l.key} from its current machine?\n\nThe customer will be able to activate it on a different computer.`,
          ),
      })
    if (l.is_active)
      list.push({
        label: 'Deactivate',
        tone: 'bad',
        disabled: busy,
        onSelect: () => call('/api/keys/deactivate', { id: l.id }, `Deactivate ${l.key}?`),
      })
    else
      list.push({
        label: 'Reactivate',
        tone: 'ok',
        disabled: busy,
        onSelect: () => call('/api/keys/reactivate', { id: l.id }, `Reactivate ${l.key}?`),
      })
    list.push({
      label: 'Delete key',
      tone: 'bad',
      disabled: busy,
      onSelect: () =>
        call(
          '/api/keys/delete',
          { id: l.id },
          l.machine_id || l.activated_at
            ? `Permanently delete ${l.key}?\n\nIt has been activated. The customer's POS will no longer recognise this key, and unpaid charges are deleted too. This cannot be undone.`
            : `Permanently delete unused key ${l.key}?`,
        ),
    })
    return list
  }

  if (loading && !data) return <Spinner />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />

  return (
    <Page>
      <PageHeader title="Licenses" sub={`${filtered.length} of ${licenses.length} keys`}>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" icon={Bell} onClick={() => setRemindersOpen(true)}>
            Reminders
          </Button>
          <Button
            icon={Plus}
            onClick={() => {
              setGenOpen(true)
              setGenResult([])
            }}
          >
            Generate keys
          </Button>
        </div>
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
                    <span className="font-mono text-xs text-foreground">{l.key}</span>
                  </td>
                  <td className="px-5 py-3.5 text-foreground text-xs">
                    {l.customer_name ?? <span className="text-faint">-</span>}
                    {l.notes && <div className="text-faint truncate max-w-40">{l.notes}</div>}
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge className={EDITION_STYLE[l.edition] ?? ''}>{EDITION_LABEL[l.edition] ?? l.edition}</Badge>
                      <Badge className={TYPE_STYLE[l.type] ?? ''}>{TYPE_LABEL[l.type] ?? l.type}</Badge>
                    </div>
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
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_88px] gap-3">
            <Field label="Edition">
              <Select value={genEdition} onChange={setGenEdition}>
                <option value="pro_offline">Pro Offline</option>
                <option value="pro_online">Pro Online</option>
                <option value="pro_max">Pro Max</option>
                <option value="basic">Basic</option>
              </Select>
            </Field>
            <Field label="Payment plan">
              <Select value={genType} onChange={setGenType}>
                <option value="lifetime">Lifetime (one-time)</option>
                <option value="1year">1-Year Plan (12 instalments)</option>
                <option value="1year_free">1-Year Free (then monthly or one-time)</option>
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
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="WhatsApp / phone">
              <Input value={editPhone} onChange={setEditPhone} placeholder="+94 77 123 4567" />
            </Field>
            <Field label="Email">
              <Input value={editEmail} onChange={setEditEmail} placeholder="shop@example.com" />
            </Field>
          </div>
          <Field label="Notes">
            <Input value={editNotes} onChange={setEditNotes} />
          </Field>
          <Field label="Edition">
            <Select value={editEdition} onChange={setEditEdition}>
              <option value="pro_offline">Pro Offline</option>
              <option value="pro_online">Pro Online</option>
              <option value="pro_max">Pro Max</option>
              <option value="basic">Basic</option>
            </Select>
          </Field>
          <Field
            label="Plan type"
            hint={
              editing && editType !== editing.type ? (
                <span className="text-warn">
                  {editType === 'lifetime'
                    ? 'Changing to Lifetime clears the expiry date.'
                    : editType === '1year_free'
                      ? 'The free year runs from the activation date.'
                      : 'Changing plan resets the expiry to 30 days from now, if already activated.'}
                </span>
              ) : undefined
            }
          >
            <Select value={editType} onChange={setEditType}>
              <option value="lifetime">Lifetime</option>
              <option value="1year">1-Year Plan</option>
              <option value="1year_free">1-Year Free</option>
              {editing?.type === '6month' && <option value="6month">6-Month Plan (legacy)</option>}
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
                  id: editing!.id,
                  customer_name: editCustomer,
                  customer_phone: editPhone,
                  customer_email: editEmail,
                  notes: editNotes,
                  type: editType,
                  edition: editEdition,
                })
                setEditing(null)
              }}
            >
              Save
            </Button>
          </div>
        </div>
      </Modal>

      {chargesFor && (
        <LicenseChargesModal
          key={chargesFor.id}
          license={chargesFor}
          accounts={accountsRes.data?.accounts ?? []}
          onClose={() => setChargesFor(null)}
          onChanged={() => {
            reload()
            accountsRes.reload()
          }}
          say={say}
        />
      )}

      {remindersOpen && (
        <ChargeRemindersModal licenses={licenses} onClose={() => setRemindersOpen(false)} say={say} />
      )}

      <Toast toast={toast} />
    </Page>
  )
}
