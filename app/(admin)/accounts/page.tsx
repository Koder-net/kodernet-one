'use client'

import { useEffect, useMemo, useState } from 'react'
import { usePolling } from '@/components/hooks'
import { ArrowDownLeft, ArrowUpRight, Landmark, Plus, Wallet } from 'lucide-react'
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Modal,
  Page,
  PageHeader,
  RowsLoading,
  Segmented,
  Select,
  Spinner,
  StatCard,
  Toast,
  adminFetch,
  tableCls,
  useToast,
} from '@/components/ui'
import { fmtColombo, fmtDate, fmtMoney } from '@/lib/format.ts'
import { colomboDate } from '@/lib/input.ts'
import { formatRs, fromDbNumeric } from '@/lib/money.ts'

interface Account {
  id: string
  name: string
  balance: string
}

interface TransactionRow {
  id: string
  amount: string
  description: string
  occurred_on: string
  recorded_by: string
  created_at: string
}

function sumBalances(accounts: Account[]): string {
  let total = BigInt(0)
  for (const a of accounts) {
    total += fromDbNumeric(a.balance)
  }
  return formatRs(total)
}

function AccountLedger({
  account,
  version,
  onRecord,
}: {
  account: Account | null
  version: number
  onRecord: () => void
}) {
  const url = account ? `/api/admin/accounts/${encodeURIComponent(account.id)}/transactions` : null
  const { data, loading, error, reload } = usePolling<{ account: { id: string; name: string }; transactions: TransactionRow[] }>(
    url,
  )

  useEffect(() => {
    if (version > 0) reload()
  }, [version, reload])

  const transactions = data?.transactions ?? []

  return (
    <Card className="overflow-hidden xl:col-span-8">
      <div className="flex flex-wrap items-start justify-between gap-3 p-5 pb-4">
        <CardHeader
          title={account ? account.name : 'Account ledger'}
          sub={
            account
              ? `Balance ${fmtMoney(account.balance)} · ${transactions.length} latest transactions`
              : 'Create an account to record transactions.'
          }
        />
        {account && (
          <Button size="sm" variant="secondary" icon={Plus} onClick={onRecord}>
            Add transaction
          </Button>
        )}
      </div>

      {!account ? (
        <EmptyState icon={Wallet}>No accounts yet.</EmptyState>
      ) : loading && !data ? (
        <div className="px-5 pb-5">
          <RowsLoading />
        </div>
      ) : error && !data ? (
        <div className="px-5 pb-5">
          <ErrorState message={error} onRetry={reload} />
        </div>
      ) : transactions.length === 0 ? (
        <EmptyState icon={Wallet}>No transactions recorded in this account yet.</EmptyState>
      ) : (
        <div className={tableCls.wrap}>
          <table className={tableCls.table}>
            <thead className={tableCls.head}>
              <tr>
                <th className={tableCls.th}>Date</th>
                <th className={tableCls.th}>Description</th>
                <th className={`${tableCls.th} text-right`}>Amount</th>
                <th className={tableCls.th}>Recorded</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((tx) => {
                const cents = fromDbNumeric(tx.amount)
                const isIn = cents >= BigInt(0)
                return (
                  <tr key={tx.id} className={tableCls.row}>
                    <td className="px-5 py-3.5 whitespace-nowrap text-muted-foreground">
                      {fmtDate(tx.occurred_on)}
                    </td>
                    <td className="px-5 py-3.5 font-medium text-foreground">{tx.description}</td>
                    <td className="px-5 py-3.5 text-right tabular-nums font-semibold whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1 ${isIn ? 'text-ok' : 'text-bad'}`}>
                        {isIn ? (
                          <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {formatRs(cents)}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-xs text-muted-foreground whitespace-nowrap">
                      {fmtColombo(tx.created_at)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}

export default function AccountsPage() {
  const { data, loading, error, reload } = usePolling<{ accounts: Account[] }>('/api/admin/accounts')

  const [selectedId, setSelectedId] = useState('')
  const [ledgerVersion, setLedgerVersion] = useState(0)

  const [acctOpen, setAcctOpen] = useState(false)
  const [acctName, setAcctName] = useState('')
  const [acctError, setAcctError] = useState('')

  const [txOpen, setTxOpen] = useState(false)
  const [txAccountId, setTxAccountId] = useState('')
  const [direction, setDirection] = useState<'in' | 'out'>('in')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [occurredOn, setOccurredOn] = useState('')
  const [txError, setTxError] = useState('')

  const [busy, setBusy] = useState(false)
  const [toast, say] = useToast()

  const accounts = useMemo(() => data?.accounts ?? [], [data])
  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === selectedId) ?? accounts[0] ?? null,
    [accounts, selectedId],
  )

  const openTxModal = (presetAccountId?: string) => {
    setTxAccountId(presetAccountId ?? activeAccount?.id ?? accounts[0]?.id ?? '')
    setDirection('in')
    setAmount('')
    setDescription('')
    setOccurredOn(colomboDate(new Date()))
    setTxError('')
    setTxOpen(true)
  }

  const createAccount = async () => {
    setBusy(true)
    setAcctError('')
    try {
      const created = await adminFetch<{ success: boolean; id: string }>('/api/admin/accounts', {
        method: 'POST',
        body: JSON.stringify({ name: acctName }),
      })
      setAcctOpen(false)
      setAcctName('')
      setSelectedId(created.id)
      say('Account created')
      reload()
    } catch (e) {
      setAcctError(e instanceof Error ? e.message : 'Could not create the account')
    } finally {
      setBusy(false)
    }
  }

  const recordTransaction = async () => {
    if (!txAccountId) return
    setBusy(true)
    setTxError('')
    try {
      await adminFetch(`/api/admin/accounts/${encodeURIComponent(txAccountId)}/transactions`, {
        method: 'POST',
        body: JSON.stringify({
          direction,
          amount,
          description,
          occurredOn: occurredOn || undefined,
        }),
      })
      setTxOpen(false)
      setSelectedId(txAccountId)
      setLedgerVersion((v) => v + 1)
      say('Transaction recorded')
      reload()
    } catch (e) {
      setTxError(e instanceof Error ? e.message : 'Could not record the transaction')
    } finally {
      setBusy(false)
    }
  }

  if (loading && !data) return <Spinner />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />

  return (
    <Page>
      <PageHeader
        title="Accounts"
        sub="Balances are computed from append-only transactions. Correct mistakes with an opposite entry."
      >
        <Button
          variant="secondary"
          icon={Landmark}
          onClick={() => {
            setAcctName('')
            setAcctError('')
            setAcctOpen(true)
          }}
        >
          New account
        </Button>
        <Button icon={Plus} disabled={accounts.length === 0} onClick={() => openTxModal()}>
          Record transaction
        </Button>
      </PageHeader>

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
        <StatCard
          hero
          label="Total across accounts"
          value={sumBalances(accounts)}
          sub={`${accounts.length} ${accounts.length === 1 ? 'account' : 'accounts'}`}
          icon={Wallet}
        />
        <StatCard
          label="Selected account"
          value={activeAccount ? fmtMoney(activeAccount.balance) : '—'}
          sub={activeAccount ? activeAccount.name : 'No accounts yet'}
          icon={Landmark}
        />
        <StatCard
          label="Expense & payment link"
          value="Auto-linked"
          sub="Expense approvals & invoice payments post here"
          icon={ArrowDownLeft}
        />
      </div>

      <div className="grid gap-3 sm:gap-4 xl:grid-cols-12">
        <Card className="overflow-hidden xl:col-span-4">
          <CardHeader title="Accounts" sub="Select an account to view its ledger" className="p-5 pb-3" />
          {accounts.length === 0 ? (
            <EmptyState icon={Landmark}>No accounts yet. Create one with the button above.</EmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {accounts.map((acct) => {
                const selected = activeAccount?.id === acct.id
                const cents = fromDbNumeric(acct.balance)
                return (
                  <li key={acct.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(acct.id)}
                      className={`flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors ${
                        selected ? 'bg-accent-soft/80' : 'hover:bg-accent-soft/40'
                      }`}
                    >
                      <span className={`font-medium ${selected ? 'text-accent' : 'text-foreground'}`}>
                        {acct.name}
                      </span>
                      <span
                        className={`tabular-nums text-sm font-semibold ${
                          cents < BigInt(0) ? 'text-bad' : 'text-foreground'
                        }`}
                      >
                        {formatRs(cents)}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        <AccountLedger
          key={activeAccount?.id ?? 'none'}
          account={activeAccount}
          version={ledgerVersion}
          onRecord={() => openTxModal()}
        />
      </div>

      <Modal open={acctOpen} onClose={() => setAcctOpen(false)} title="New account">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void createAccount()
          }}
        >
          <Field label="Account name">
            <Input value={acctName} onChange={setAcctName} placeholder="e.g. Cash Drawer or Commercial Bank" autoFocus />
          </Field>
          {acctError && (
            <p role="alert" className="text-sm text-bad">
              {acctError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setAcctOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !acctName.trim()}>
              {busy ? 'Saving…' : 'Create account'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={txOpen} onClose={() => setTxOpen(false)} title="Record account transaction">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void recordTransaction()
          }}
        >
          <Field label="Account">
            <Select value={txAccountId} onChange={setTxAccountId}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({fmtMoney(a.balance)})
                </option>
              ))}
            </Select>
          </Field>
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-muted-foreground">Direction</p>
            <Segmented
              id="tx-direction"
              label="Transaction direction"
              value={direction}
              onChange={setDirection}
              options={[
                { id: 'in', label: 'Money in' },
                { id: 'out', label: 'Money out' },
              ]}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount (Rs.)" hint='Positive text such as "15,000.00"'>
              <Input value={amount} onChange={setAmount} placeholder="15,000.00" autoFocus />
            </Field>
            <Field label="Date" hint="Sri Lanka date (YYYY-MM-DD)">
              <Input type="date" value={occurredOn} onChange={setOccurredOn} />
            </Field>
          </div>
          <Field label="Description">
            <Input value={description} onChange={setDescription} placeholder="e.g. Customer cash deposit" />
          </Field>
          {txError && (
            <p role="alert" className="text-sm text-bad">
              {txError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setTxOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !txAccountId || !amount.trim() || !description.trim()}>
              {busy ? 'Saving…' : 'Record transaction'}
            </Button>
          </div>
        </form>
      </Modal>

      <Toast toast={toast} />
    </Page>
  )
}
