'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { usePolling } from '@/components/hooks'
import { CheckCircle2, FilePenLine, Plus, Receipt, RotateCcw, Tag } from 'lucide-react'
import {
  Badge,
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
  RowMenu,
  SearchInput,
  Segmented,
  Select,
  Spinner,
  StatCard,
  Toast,
  adminFetch,
  tableCls,
  useToast,
  type RowAction,
} from '@/components/ui'
import { fmtDate, fmtMoney } from '@/lib/format.ts'
import { colomboDate } from '@/lib/input.ts'
import { formatRs, fromDbNumeric } from '@/lib/money.ts'

interface Category {
  id: string
  name: string
}

interface Expense {
  id: string
  category_id: string
  category: string
  description: string
  amount: string
  spent_on: string
  status: 'draft' | 'approved' | 'reversed'
  created_by: string
  approved_by: string | null
  approved_at: string | null
  reversed_by: string | null
  reversed_at: string | null
  reversal_reason: string | null
  account_id: string | null
  account_name: string | null
}

interface AccountOption {
  id: string
  name: string
  balance: string
}

const STATUS_STYLE: Record<Expense['status'], string> = {
  draft: 'text-warn bg-warn/12 ring-1 ring-warn/25',
  approved: 'text-ok bg-ok/12 ring-1 ring-ok/25',
  reversed: 'text-bad bg-bad/12 ring-1 ring-bad/25',
}

function sumAmounts(rows: Expense[], status: Expense['status']): string {
  let total = BigInt(0)
  for (const row of rows) {
    if (row.status === status) total += fromDbNumeric(row.amount)
  }
  return formatRs(total)
}

export default function ExpensesPage() {
  const { data, loading, error, reload } = usePolling<{ expenses: Expense[]; categories: Category[] }>(
    '/api/admin/expenses',
  )
  const accountsRes = usePolling<{ accounts: AccountOption[] }>('/api/admin/accounts')

  const [statusFilter, setStatusFilter] = useState<'all' | Expense['status']>('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [search, setSearch] = useState('')

  const [catOpen, setCatOpen] = useState(false)
  const [catName, setCatName] = useState('')
  const [catError, setCatError] = useState('')

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Expense | null>(null)
  const [categoryId, setCategoryId] = useState('')
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [spentOn, setSpentOn] = useState('')
  const [formError, setFormError] = useState('')

  const [approving, setApproving] = useState<Expense | null>(null)
  const [approveAccountId, setApproveAccountId] = useState('')
  const [approveError, setApproveError] = useState('')

  const [reversing, setReversing] = useState<Expense | null>(null)
  const [reversalReason, setReversalReason] = useState('')
  const [reverseError, setReverseError] = useState('')

  const [busy, setBusy] = useState(false)
  const [toast, say] = useToast()

  const expenses = useMemo(() => data?.expenses ?? [], [data])
  const categories = useMemo(() => data?.categories ?? [], [data])
  const accounts = useMemo(() => accountsRes.data?.accounts ?? [], [accountsRes.data])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return expenses.filter((e) => {
      if (statusFilter !== 'all' && e.status !== statusFilter) return false
      if (categoryFilter !== 'all' && e.category_id !== categoryFilter) return false
      if (!q) return true
      return e.description.toLowerCase().includes(q) || e.category.toLowerCase().includes(q)
    })
  }, [expenses, statusFilter, categoryFilter, search])

  const counts = useMemo(() => {
    let draft = 0
    let approved = 0
    let reversed = 0
    for (const e of expenses) {
      if (e.status === 'draft') draft++
      else if (e.status === 'approved') approved++
      else reversed++
    }
    return { draft, approved, reversed }
  }, [expenses])

  const openCreate = () => {
    setEditing(null)
    setCategoryId(categories[0]?.id ?? '')
    setDescription('')
    setAmount('')
    setSpentOn(colomboDate(new Date()))
    setFormError('')
    setFormOpen(true)
  }

  const openEdit = (expense: Expense) => {
    setEditing(expense)
    setCategoryId(expense.category_id)
    setDescription(expense.description)
    setAmount(expense.amount)
    setSpentOn(expense.spent_on)
    setFormError('')
    setFormOpen(true)
  }

  const createCategory = async () => {
    setBusy(true)
    setCatError('')
    try {
      await adminFetch('/api/admin/expenses/categories', {
        method: 'POST',
        body: JSON.stringify({ name: catName }),
      })
      setCatOpen(false)
      setCatName('')
      say('Category added')
      reload()
    } catch (e) {
      setCatError(e instanceof Error ? e.message : 'Could not add the category')
    } finally {
      setBusy(false)
    }
  }

  const saveExpense = async () => {
    setBusy(true)
    setFormError('')
    try {
      if (editing) {
        await adminFetch(`/api/admin/expenses/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            action: 'edit',
            categoryId,
            description,
            amount,
            spentOn: spentOn || undefined,
          }),
        })
        say('Draft updated')
      } else {
        await adminFetch('/api/admin/expenses', {
          method: 'POST',
          body: JSON.stringify({
            categoryId,
            description,
            amount,
            spentOn: spentOn || undefined,
          }),
        })
        say('Expense recorded as draft')
      }
      setFormOpen(false)
      reload()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not save the expense')
    } finally {
      setBusy(false)
    }
  }

  const openApprove = (expense: Expense) => {
    setApproving(expense)
    setApproveAccountId(accounts[0]?.id ?? '')
    setApproveError('')
  }

  const approveExpense = async () => {
    if (!approving) return
    setBusy(true)
    setApproveError('')
    try {
      await adminFetch(`/api/admin/expenses/${approving.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'approve', accountId: approveAccountId }),
      })
      setApproving(null)
      say('Expense approved and posted to account')
      reload()
      accountsRes.reload()
    } catch (e) {
      setApproveError(e instanceof Error ? e.message : 'Approval failed')
    } finally {
      setBusy(false)
    }
  }

  const reverseExpense = async () => {
    if (!reversing) return
    setBusy(true)
    setReverseError('')
    try {
      await adminFetch(`/api/admin/expenses/${reversing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'reverse', reason: reversalReason }),
      })
      setReversing(null)
      setReversalReason('')
      say('Expense reversed')
      reload()
      accountsRes.reload()
    } catch (e) {
      setReverseError(e instanceof Error ? e.message : 'Reversal failed')
    } finally {
      setBusy(false)
    }
  }

  if (loading && !data) return <Spinner />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />

  return (
    <Page>
      <PageHeader
        title="Expenses"
        sub="Draft, approve and reverse spending. Approving or reversing updates the selected account."
      >
        <Button
          variant="secondary"
          icon={Tag}
          onClick={() => {
            setCatName('')
            setCatError('')
            setCatOpen(true)
          }}
        >
          Add category
        </Button>
        <Button icon={Plus} disabled={categories.length === 0} onClick={openCreate}>
          New expense
        </Button>
      </PageHeader>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard
          hero
          label="Approved total"
          value={sumAmounts(expenses, 'approved')}
          sub={`${counts.approved} approved expenses`}
          icon={CheckCircle2}
        />
        <StatCard
          label="Draft total"
          value={sumAmounts(expenses, 'draft')}
          sub={`${counts.draft} waiting approval`}
          icon={FilePenLine}
        />
        <StatCard
          label="Reversed"
          value={counts.reversed}
          sub={`${sumAmounts(expenses, 'reversed')} reversed`}
          icon={RotateCcw}
        />
        <StatCard
          label="Categories"
          value={categories.length}
          sub={categories.length === 0 ? 'Add a category first' : 'Active categories'}
          icon={Tag}
        />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 p-5 pb-4">
          <CardHeader title="Expense register" sub={`${filtered.length} of ${expenses.length}`} />
          <div className="flex flex-wrap items-center gap-2.5">
            <SearchInput value={search} onChange={setSearch} placeholder="Search description or category…" className="w-64" />
            {categories.length > 0 && (
              <Select value={categoryFilter} onChange={setCategoryFilter} ariaLabel="Filter by category">
                <option value="all">All categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
            <Segmented
              id="expense-status"
              label="Filter by status"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { id: 'all', label: 'All' },
                { id: 'draft', label: `Draft ${counts.draft}` },
                { id: 'approved', label: `Approved ${counts.approved}` },
                { id: 'reversed', label: `Reversed ${counts.reversed}` },
              ]}
            />
          </div>
        </div>

        {expenses.length === 0 ? (
          <EmptyState icon={Receipt}>
            {categories.length === 0
              ? 'Add an expense category first, then record your first draft expense.'
              : 'No expenses recorded yet.'}
          </EmptyState>
        ) : filtered.length === 0 ? (
          <EmptyState icon={Receipt}>No expenses match these filters.</EmptyState>
        ) : (
          <div className={tableCls.wrap}>
            <table className={tableCls.table}>
              <thead className={tableCls.head}>
                <tr>
                  <th className={tableCls.th}>Spent</th>
                  <th className={tableCls.th}>Category</th>
                  <th className={tableCls.th}>Description</th>
                  <th className={tableCls.th}>Status</th>
                  <th className={`${tableCls.th} text-right`}>Amount</th>
                  <th className={tableCls.th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((expense) => {
                  const actions: RowAction[] = []
                  if (expense.status === 'draft') {
                    actions.push({ label: 'Edit draft', onSelect: () => openEdit(expense) })
                    actions.push({
                      label: 'Approve',
                      tone: 'ok',
                      disabled: busy,
                      onSelect: () => openApprove(expense),
                    })
                  } else if (expense.status === 'approved') {
                    actions.push({
                      label: 'Reverse',
                      tone: 'bad',
                      disabled: busy,
                      onSelect: () => {
                        setReversing(expense)
                        setReversalReason('')
                        setReverseError('')
                      },
                    })
                  }

                  return (
                    <tr key={expense.id} className={tableCls.row}>
                      <td className="px-5 py-3.5 whitespace-nowrap text-muted-foreground">
                        {fmtDate(expense.spent_on)}
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge className="bg-accent-soft text-accent">{expense.category}</Badge>
                      </td>
                      <td className="px-5 py-3.5 max-w-[360px]">
                        <div className="font-medium text-foreground">{expense.description}</div>
                        {expense.account_name && (
                          <div className="mt-0.5 text-xs text-muted-foreground">Account: {expense.account_name}</div>
                        )}
                        {expense.reversal_reason && (
                          <div className="mt-0.5 text-xs text-bad">Reversed: {expense.reversal_reason}</div>
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge className={`capitalize ${STATUS_STYLE[expense.status]}`}>{expense.status}</Badge>
                      </td>
                      <td className="px-5 py-3.5 text-right tabular-nums font-semibold whitespace-nowrap">
                        {fmtMoney(expense.amount)}
                      </td>
                      <td className="px-3 py-3.5 text-right">
                        <RowMenu label={`Actions for ${expense.description}`} actions={actions} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={catOpen} onClose={() => setCatOpen(false)} title="Add expense category">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void createCategory()
          }}
        >
          <Field label="Category name">
            <Input value={catName} onChange={setCatName} placeholder="e.g. Internet & Hosting" autoFocus />
          </Field>
          {catError && (
            <p role="alert" className="text-sm text-bad">
              {catError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCatOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !catName.trim()}>
              {busy ? 'Saving…' : 'Add category'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? 'Edit draft expense' : 'New draft expense'}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void saveExpense()
          }}
        >
          <Field label="Category">
            <Select value={categoryId} onChange={setCategoryId}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Description">
            <Input value={description} onChange={setDescription} placeholder="e.g. Aiven PostgreSQL monthly plan" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount (Rs.)" hint='Text such as "4,500" or "4,500.00"'>
              <Input value={amount} onChange={setAmount} placeholder="4,500.00" />
            </Field>
            <Field label="Date spent" hint="Sri Lanka date (YYYY-MM-DD)">
              <Input type="date" value={spentOn} onChange={setSpentOn} />
            </Field>
          </div>
          {formError && (
            <p role="alert" className="text-sm text-bad">
              {formError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !categoryId || !description.trim() || !amount.trim()}>
              {busy ? 'Saving…' : editing ? 'Save changes' : 'Save draft'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={approving !== null} onClose={() => setApproving(null)} title="Approve and post expense">
        {approving && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              void approveExpense()
            }}
          >
            <p className="text-sm text-muted-foreground">
              Approving <b className="text-foreground">{approving.description}</b> ({fmtMoney(approving.amount)}) posts
              a money-out transaction on the account you choose.
            </p>
            {accounts.length === 0 ? (
              <p role="alert" className="rounded-2xl bg-warn/10 px-4 py-3 text-sm text-warn">
                No accounts exist yet.{' '}
                <Link href="/accounts" className="font-semibold underline">
                  Create an account
                </Link>{' '}
                first to approve expenses.
              </p>
            ) : (
              <Field label="Pay from account">
                <Select value={approveAccountId} onChange={setApproveAccountId}>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({fmtMoney(a.balance)})
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {approveError && (
              <p role="alert" className="text-sm text-bad">
                {approveError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setApproving(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !approveAccountId}>
                {busy ? 'Approving…' : 'Approve & post'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={reversing !== null} onClose={() => setReversing(null)} title="Reverse approved expense">
        {reversing && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              void reverseExpense()
            }}
          >
            <p className="text-sm text-muted-foreground">
              Approved expenses are kept on record. Reversing <b className="text-foreground">{reversing.description}</b>{' '}
              ({fmtMoney(reversing.amount)}) marks it reversed with your reason.
            </p>
            <Field label="Reason">
              <Input
                value={reversalReason}
                onChange={setReversalReason}
                placeholder="e.g. Entered twice or refunded by vendor"
                autoFocus
              />
            </Field>
            {reverseError && (
              <p role="alert" className="text-sm text-bad">
                {reverseError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setReversing(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" disabled={busy || !reversalReason.trim()}>
                {busy ? 'Reversing…' : 'Reverse expense'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Toast toast={toast} />
    </Page>
  )
}
