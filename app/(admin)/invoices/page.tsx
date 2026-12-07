'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { downloadDocument, openGoogleDoc } from '@/components/documents'
import { usePolling } from '@/components/hooks'
import { Ban, CheckCircle2, Clock3, CreditCard, Download, FileText, Plus, RotateCcw, Trash2 } from 'lucide-react'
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
  RowsLoading,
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
import { fmtColombo, fmtDate, fmtMoney } from '@/lib/format.ts'
import { colomboDate } from '@/lib/input.ts'
import { formatRs, fromDbNumeric, parseRupees } from '@/lib/money.ts'

interface InvoiceRow {
  id: string
  number: string
  customer_name: string
  issued_at: string
  voided_by: string | null
  voided_at: string | null
  void_reason: string | null
  total: string
  paid: string
  balance: string
  quotation_number: number | null
}

interface InvoiceLine {
  line_no: number
  description: string
  unit_price: string
  quantity: number
}

interface InvoicePayment {
  id: string
  amount: string
  method: string
  paid_on: string
  created_at: string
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

interface InvoiceDetail {
  invoice: {
    id: string
    number: string
    customer_name: string
    customer_phone: string | null
    business_type: string | null
    notes: string | null
    discount_amount: string
    issued_at: string
    voided_by: string | null
    voided_at: string | null
    void_reason: string | null
  }
  lines: InvoiceLine[]
  payments: InvoicePayment[]
}

interface CatalogItem {
  id: string
  name: string
  kind: 'software' | 'hardware'
  item_condition: 'new' | 'used' | null
  price: string
}

interface DraftLine {
  description: string
  unitPrice: string
  quantity: string
}

const EMPTY_LINE: DraftLine = { description: '', unitPrice: '', quantity: '1' }

function sumColumn(rows: InvoiceRow[], pick: (row: InvoiceRow) => string, onlyActive: boolean): string {
  let total = BigInt(0)
  for (const row of rows) {
    if (onlyActive && row.voided_at !== null) continue
    total += fromDbNumeric(pick(row))
  }
  return formatRs(total)
}

function invoiceStatus(row: InvoiceRow): { label: string; style: string } {
  if (row.voided_at !== null) return { label: 'Voided', style: 'text-bad bg-bad/12 ring-1 ring-bad/25' }
  const balance = fromDbNumeric(row.balance)
  if (balance === BigInt(0)) return { label: 'Paid', style: 'text-ok bg-ok/12 ring-1 ring-ok/25' }
  const paid = fromDbNumeric(row.paid)
  if (paid > BigInt(0)) return { label: 'Part paid', style: 'text-info bg-info/12 ring-1 ring-info/25' }
  return { label: 'Unpaid', style: 'text-warn bg-warn/12 ring-1 ring-warn/25' }
}

/** The server's own checks decide. This only shows what the form adds up to. */
function previewTotal(lines: DraftLine[], delivery: string, discount: string): string {
  let sum = BigInt(0)
  for (const line of lines) {
    const price = parseRupees(line.unitPrice)
    const qty = Number(line.quantity)
    if (price.ok && Number.isInteger(qty) && qty > 0) {
      sum += price.cents * BigInt(qty)
    }
  }
  const added = parseRupees(delivery)
  if (added.ok) sum += added.cents
  const off = parseRupees(discount)
  if (off.ok) sum -= off.cents
  return formatRs(sum)
}

const invoicePath = (id: string) => `/api/admin/invoices/${encodeURIComponent(id)}`

function InvoiceDetailModal({
  invoice,
  version,
  busy,
  onClose,
  onRecordPayment,
  onVoidInvoice,
  onReversePayment,
  onOpenDoc,
}: {
  invoice: InvoiceRow
  version: number
  busy: boolean
  onClose: () => void
  onRecordPayment: (inv: InvoiceRow) => void
  onVoidInvoice: (inv: InvoiceRow) => void
  onReversePayment: (inv: InvoiceRow, payment: InvoicePayment) => void
  onOpenDoc: (id: string) => void
}) {
  const { data, loading, error, reload } = usePolling<InvoiceDetail>(
    `/api/admin/invoices/${encodeURIComponent(invoice.id)}`,
  )

  useEffect(() => {
    if (version > 0) reload()
  }, [version, reload])

  const detail = data?.invoice
  const lines = data?.lines ?? []
  const payments = data?.payments ?? []
  const isVoided = (detail?.voided_at ?? invoice.voided_at) !== null
  const activePayments = payments.filter((p) => p.reversed_at === null)

  let lineSum = BigInt(0)
  for (const l of lines) {
    lineSum += fromDbNumeric(l.unit_price) * BigInt(l.quantity)
  }
  let paidSum = BigInt(0)
  for (const p of activePayments) {
    paidSum += fromDbNumeric(p.amount)
  }
  const discountCents = detail ? fromDbNumeric(detail.discount_amount) : BigInt(0)
  const totalCents = lineSum - discountCents
  const balanceCents = isVoided ? BigInt(0) : totalCents - paidSum

  return (
    <Modal open onClose={onClose} title={`Invoice ${invoice.number}`} width="max-w-2xl">
      {loading && !data ? (
        <RowsLoading rows={5} />
      ) : error && !data ? (
        <ErrorState message={error} onRetry={reload} />
      ) : (
        <div className="space-y-5 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl bg-surface p-4">
            <div>
              <p className="text-xs text-muted-foreground">Customer</p>
              <p className="text-base font-semibold text-foreground">{detail?.customer_name ?? invoice.customer_name}</p>
              {(detail?.customer_phone || detail?.business_type) && (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {[detail.customer_phone, detail.business_type].filter(Boolean).join(' · ')}
                </p>
              )}
              <p className="mt-1 text-xs text-muted-foreground">
                Issued {fmtColombo(detail?.issued_at ?? invoice.issued_at)}
                {invoice.quotation_number ? ` · From quotation ${invoice.quotation_number}` : ''}
              </p>
            </div>
            <div className="text-right">
              <Badge className={invoiceStatus({ ...invoice, voided_at: detail?.voided_at ?? invoice.voided_at }).style}>
                {invoiceStatus({ ...invoice, voided_at: detail?.voided_at ?? invoice.voided_at }).label}
              </Badge>
              {discountCents > BigInt(0) && (
                <p className="mt-2 text-xs text-muted-foreground">Discount -{formatRs(discountCents)}</p>
              )}
              <p className={`${discountCents > BigInt(0) ? '' : 'mt-2 '}text-xs text-muted-foreground`}>
                Total {formatRs(totalCents)}
              </p>
              <p className="font-semibold tabular-nums text-foreground">
                {isVoided ? 'Voided' : `Balance ${formatRs(balanceCents)}`}
              </p>
            </div>
          </div>

          {(detail?.void_reason ?? invoice.void_reason) && (
            <div className="rounded-2xl bg-bad/10 px-4 py-3 text-bad ring-1 ring-inset ring-bad/25">
              <p className="font-medium">Voided {fmtColombo(detail?.voided_at ?? invoice.voided_at)}</p>
              <p className="mt-0.5 text-xs">Reason: {detail?.void_reason ?? invoice.void_reason}</p>
            </div>
          )}

          <div>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Line items</h4>
            <div className="overflow-hidden rounded-2xl border border-border">
              <table className={tableCls.table}>
                <thead className={tableCls.head}>
                  <tr>
                    <th className={tableCls.th}>Description</th>
                    <th className={`${tableCls.th} text-right`}>Unit price</th>
                    <th className={`${tableCls.th} text-right`}>Qty</th>
                    <th className={`${tableCls.th} text-right`}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.line_no} className="border-t border-border">
                      <td className="px-5 py-2.5 text-foreground">{line.description}</td>
                      <td className="px-5 py-2.5 text-right tabular-nums text-muted-foreground">
                        {fmtMoney(line.unit_price)}
                      </td>
                      <td className="px-5 py-2.5 text-right tabular-nums text-muted-foreground">{line.quantity}</td>
                      <td className="px-5 py-2.5 text-right tabular-nums font-medium text-foreground">
                        {formatRs(fromDbNumeric(line.unit_price) * BigInt(line.quantity))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Payments</h4>
              {!isVoided && balanceCents > BigInt(0) && (
                <Button size="sm" variant="secondary" icon={CreditCard} disabled={busy} onClick={() => onRecordPayment(invoice)}>
                  Record payment
                </Button>
              )}
            </div>
            {payments.length === 0 ? (
              <p className="rounded-2xl bg-surface px-4 py-3 text-xs text-muted-foreground">No payments recorded yet.</p>
            ) : (
              <div className="overflow-hidden rounded-2xl border border-border">
                <table className={tableCls.table}>
                  <thead className={tableCls.head}>
                    <tr>
                      <th className={tableCls.th}>Paid on</th>
                      <th className={tableCls.th}>Method</th>
                      <th className={tableCls.th}>Account</th>
                      <th className={`${tableCls.th} text-right`}>Amount</th>
                      <th className={tableCls.th}>Status</th>
                      <th className={tableCls.th}>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.map((p) => {
                      const reversed = p.reversed_at !== null
                      return (
                        <tr key={p.id} className="border-t border-border">
                          <td className="px-5 py-2.5 whitespace-nowrap text-muted-foreground">{fmtDate(p.paid_on)}</td>
                          <td className="px-5 py-2.5 capitalize text-foreground">{p.method}</td>
                          <td className="px-5 py-2.5 text-xs text-muted-foreground">{p.account_name ?? '—'}</td>
                          <td
                            className={`px-5 py-2.5 text-right tabular-nums font-medium ${
                              reversed ? 'line-through text-faint' : 'text-foreground'
                            }`}
                          >
                            {fmtMoney(p.amount)}
                          </td>
                          <td className="px-5 py-2.5">
                            {reversed ? (
                              <div>
                                <Badge className="text-bad bg-bad/12">Reversed</Badge>
                                {p.reversal_reason && (
                                  <p className="mt-0.5 text-xs text-muted-foreground">{p.reversal_reason}</p>
                                )}
                              </div>
                            ) : (
                              <Badge className="text-ok bg-ok/12">Recorded</Badge>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            {!reversed && !isVoided && (
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => onReversePayment(invoice, p)}
                              >
                                Reverse
                              </Button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {detail?.notes && (
            <p className="whitespace-pre-wrap rounded-2xl bg-surface px-4 py-3 text-xs text-muted-foreground">{detail.notes}</p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button icon={FileText} disabled={busy} onClick={() => onOpenDoc(invoice.id)}>
              Open in Google Docs
            </Button>
            <Button variant="secondary" icon={Download} onClick={() => downloadDocument(invoicePath(invoice.id), 'pdf')}>
              PDF
            </Button>
            <Button variant="secondary" icon={Download} onClick={() => downloadDocument(invoicePath(invoice.id), 'word')}>
              Word
            </Button>
          </div>

          <div className="flex flex-wrap justify-between gap-2 pt-1">
            <div>
              {!isVoided && activePayments.length === 0 && (
                <Button variant="danger" icon={Ban} disabled={busy} onClick={() => onVoidInvoice(invoice)}>
                  Void invoice
                </Button>
              )}
              {!isVoided && activePayments.length > 0 && (
                <p className="text-xs text-muted-foreground">Reverse active payments before voiding this invoice.</p>
              )}
            </div>
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      )}
    </Modal>
  )
}

export default function InvoicesPage() {
  const { data, loading, error, reload } = usePolling<{ invoices: InvoiceRow[] }>('/api/admin/invoices')
  const catalogRes = usePolling<{ items: CatalogItem[] }>('/api/admin/catalog')
  const accountsRes = usePolling<{ accounts: AccountOption[] }>('/api/admin/accounts')

  const [statusFilter, setStatusFilter] = useState<'all' | 'unpaid' | 'paid' | 'voided'>('all')
  const [search, setSearch] = useState('')

  const [selected, setSelected] = useState<InvoiceRow | null>(null)
  const [detailVersion, setDetailVersion] = useState(0)

  const [issueOpen, setIssueOpen] = useState(false)
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [businessType, setBusinessType] = useState('')
  const [delivery, setDelivery] = useState('')
  const [discount, setDiscount] = useState('')
  const [draftLines, setDraftLines] = useState<DraftLine[]>([{ ...EMPTY_LINE }])
  const [issueError, setIssueError] = useState('')

  const [paying, setPaying] = useState<InvoiceRow | null>(null)
  const [payAmount, setPayAmount] = useState('')
  const [payMethod, setPayMethod] = useState('cash')
  const [payAccountId, setPayAccountId] = useState('')
  const [payDate, setPayDate] = useState('')
  const [payError, setPayError] = useState('')

  const [voiding, setVoiding] = useState<InvoiceRow | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [voidError, setVoidError] = useState('')

  const [reversingPay, setReversingPay] = useState<{ invoice: InvoiceRow; payment: InvoicePayment } | null>(null)
  const [reverseReason, setReverseReason] = useState('')
  const [reverseError, setReverseError] = useState('')

  const [busy, setBusy] = useState(false)
  const [toast, say] = useToast()

  const invoices = useMemo(() => data?.invoices ?? [], [data])
  const catalogItems = useMemo(() => catalogRes.data?.items ?? [], [catalogRes.data])
  const accounts = useMemo(() => accountsRes.data?.accounts ?? [], [accountsRes.data])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return invoices.filter((inv) => {
      const isVoided = inv.voided_at !== null
      const isPaid = !isVoided && fromDbNumeric(inv.balance) === BigInt(0)
      if (statusFilter === 'voided' && !isVoided) return false
      if (statusFilter === 'paid' && !isPaid) return false
      if (statusFilter === 'unpaid' && (isVoided || isPaid)) return false
      if (!q) return true
      return (
        inv.number.toLowerCase().includes(q) ||
        inv.customer_name.toLowerCase().includes(q) ||
        String(inv.quotation_number ?? '').includes(q)
      )
    })
  }, [invoices, statusFilter, search])

  const counts = useMemo(() => {
    let unpaid = 0
    let paid = 0
    let voided = 0
    for (const inv of invoices) {
      if (inv.voided_at !== null) voided++
      else if (fromDbNumeric(inv.balance) === BigInt(0)) paid++
      else unpaid++
    }
    return { unpaid, paid, voided }
  }, [invoices])

  const openIssue = () => {
    setCustomerName('')
    setCustomerPhone('')
    setBusinessType('')
    setDelivery('')
    setDiscount('')
    setDraftLines([{ ...EMPTY_LINE }])
    setIssueError('')
    setIssueOpen(true)
  }

  const openPayment = (inv: InvoiceRow) => {
    setPaying(inv)
    setPayAmount(inv.balance)
    setPayMethod('cash')
    setPayAccountId(accounts[0]?.id ?? '')
    setPayDate(colomboDate(new Date()))
    setPayError('')
  }

  const openVoid = (inv: InvoiceRow) => {
    setVoiding(inv)
    setVoidReason('')
    setVoidError('')
  }

  const updateLine = (idx: number, patch: Partial<DraftLine>) => {
    setDraftLines((prev) => prev.map((line, i) => (i === idx ? { ...line, ...patch } : line)))
  }

  const issueInvoice = async () => {
    setBusy(true)
    setIssueError('')
    try {
      const lines = draftLines.map((line) => ({
        description: line.description,
        unitPrice: line.unitPrice,
        quantity: Number.parseInt(line.quantity, 10),
      }))
      const created = await adminFetch<{ success: boolean; id: string; number: string }>('/api/admin/invoices', {
        method: 'POST',
        body: JSON.stringify({ customerName, customerPhone, businessType, deliveryCharge: delivery, discount, lines }),
      })
      setIssueOpen(false)
      say(`Issued ${created.number}`)
      reload()
    } catch (e) {
      setIssueError(e instanceof Error ? e.message : 'Could not issue the invoice')
    } finally {
      setBusy(false)
    }
  }

  const recordPayment = async () => {
    if (!paying) return
    setBusy(true)
    setPayError('')
    try {
      await adminFetch(`/api/admin/invoices/${encodeURIComponent(paying.id)}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          amount: payAmount,
          method: payMethod,
          paidOn: payDate || undefined,
          accountId: payAccountId,
        }),
      })
      setPaying(null)
      setDetailVersion((v) => v + 1)
      say('Payment recorded and posted to account')
      reload()
      accountsRes.reload()
    } catch (e) {
      setPayError(e instanceof Error ? e.message : 'Could not record payment')
    } finally {
      setBusy(false)
    }
  }

  const confirmVoid = async () => {
    if (!voiding) return
    setBusy(true)
    setVoidError('')
    try {
      await adminFetch(`/api/admin/invoices/${encodeURIComponent(voiding.id)}/void`, {
        method: 'POST',
        body: JSON.stringify({ reason: voidReason }),
      })
      setVoiding(null)
      setDetailVersion((v) => v + 1)
      say(`Voided ${voiding.number}`)
      reload()
    } catch (e) {
      setVoidError(e instanceof Error ? e.message : 'Could not void invoice')
    } finally {
      setBusy(false)
    }
  }

  const confirmReversePayment = async () => {
    if (!reversingPay) return
    setBusy(true)
    setReverseError('')
    try {
      await adminFetch(
        `/api/admin/invoices/${encodeURIComponent(reversingPay.invoice.id)}/payments/${encodeURIComponent(reversingPay.payment.id)}/reverse`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: reverseReason }),
        },
      )
      setReversingPay(null)
      setReverseReason('')
      setDetailVersion((v) => v + 1)
      say('Payment reversed')
      reload()
      accountsRes.reload()
    } catch (e) {
      setReverseError(e instanceof Error ? e.message : 'Could not reverse payment')
    } finally {
      setBusy(false)
    }
  }

  const openDoc = async (id: string) => {
    setBusy(true)
    try {
      const { created } = await openGoogleDoc(invoicePath(id))
      if (created) say('Google Doc created in your Drive')
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not create the Google Doc')
    } finally {
      setBusy(false)
    }
  }

  if (loading && !data) return <Spinner />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />

  return (
    <Page>
      <PageHeader
        title="Invoices"
        sub="Gap-free KN invoices, payments, voids and reversals (no tax until D12). Payments and reversals update the selected account."
      >
        <Button icon={Plus} onClick={openIssue}>
          Issue invoice
        </Button>
      </PageHeader>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard
          hero
          label="Outstanding"
          value={sumColumn(invoices, (r) => r.balance, true)}
          sub={`${counts.unpaid} unpaid`}
          icon={Clock3}
        />
        <StatCard
          label="Collected"
          value={sumColumn(invoices, (r) => r.paid, true)}
          sub={`${counts.paid} paid in full`}
          icon={CheckCircle2}
        />
        <StatCard
          label="Invoiced"
          value={sumColumn(invoices, (r) => r.total, true)}
          sub={`${invoices.length - counts.voided} active`}
          icon={FileText}
        />
        <StatCard
          label="Voided"
          value={counts.voided}
          sub="Kept in sequence"
          icon={Ban}
        />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 p-5 pb-4">
          <CardHeader title="All invoices" sub={`${filtered.length} of ${invoices.length}`} />
          <div className="flex flex-wrap items-center gap-2.5">
            <SearchInput value={search} onChange={setSearch} placeholder="Search KN number or customer…" className="w-64" />
            <Segmented
              id="invoice-status"
              label="Filter invoices"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { id: 'all', label: 'All' },
                { id: 'unpaid', label: `Unpaid ${counts.unpaid}` },
                { id: 'paid', label: `Paid ${counts.paid}` },
                { id: 'voided', label: `Voided ${counts.voided}` },
              ]}
            />
          </div>
        </div>

        {invoices.length === 0 ? (
          <EmptyState icon={FileText}>No invoices issued yet. Click &ldquo;Issue invoice&rdquo; to create the first one.</EmptyState>
        ) : filtered.length === 0 ? (
          <EmptyState icon={FileText}>No invoices match these filters.</EmptyState>
        ) : (
          <div className={tableCls.wrap}>
            <table className={tableCls.table}>
              <thead className={tableCls.head}>
                <tr>
                  <th className={tableCls.th}>Number</th>
                  <th className={tableCls.th}>Customer</th>
                  <th className={tableCls.th}>Issued</th>
                  <th className={tableCls.th}>Status</th>
                  <th className={`${tableCls.th} text-right`}>Total</th>
                  <th className={`${tableCls.th} text-right`}>Paid</th>
                  <th className={`${tableCls.th} text-right`}>Balance</th>
                  <th className={tableCls.th}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((inv) => {
                  const st = invoiceStatus(inv)
                  const isVoided = inv.voided_at !== null
                  const balanceCents = fromDbNumeric(inv.balance)
                  const paidCents = fromDbNumeric(inv.paid)
                  const actions: RowAction[] = [
                    { label: 'View details & payments', onSelect: () => setSelected(inv) },
                    { label: 'Open in Google Docs', onSelect: () => void openDoc(inv.id) },
                    { label: 'Download PDF', onSelect: () => downloadDocument(invoicePath(inv.id), 'pdf') },
                    { label: 'Download Word', onSelect: () => downloadDocument(invoicePath(inv.id), 'word') },
                  ]
                  if (!isVoided && balanceCents > BigInt(0)) {
                    actions.push({ label: 'Record payment', tone: 'ok', onSelect: () => openPayment(inv) })
                  }
                  if (!isVoided && paidCents === BigInt(0)) {
                    actions.push({ label: 'Void invoice', tone: 'bad', onSelect: () => openVoid(inv) })
                  }

                  return (
                    <tr key={inv.id} className={tableCls.row}>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setSelected(inv)}
                          className="font-mono font-semibold text-accent hover:underline"
                        >
                          {inv.number}
                        </button>
                      </td>
                      <td className="px-5 py-3.5 max-w-[260px]">
                        <div className="font-medium text-foreground">{inv.customer_name}</div>
                        {inv.void_reason && (
                          <div className="mt-0.5 text-xs text-bad truncate" title={inv.void_reason}>
                            Voided: {inv.void_reason}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-muted-foreground whitespace-nowrap">
                        {fmtColombo(inv.issued_at)}
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge className={st.style}>{st.label}</Badge>
                      </td>
                      <td className="px-5 py-3.5 text-right tabular-nums text-muted-foreground whitespace-nowrap">
                        {fmtMoney(inv.total)}
                      </td>
                      <td className="px-5 py-3.5 text-right tabular-nums text-muted-foreground whitespace-nowrap">
                        {fmtMoney(inv.paid)}
                      </td>
                      <td className="px-5 py-3.5 text-right tabular-nums font-semibold whitespace-nowrap">
                        {fmtMoney(inv.balance)}
                      </td>
                      <td className="px-3 py-3.5 text-right">
                        <RowMenu label={`Actions for ${inv.number}`} actions={actions} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {selected && (
        <InvoiceDetailModal
          key={selected.id}
          invoice={invoices.find((i) => i.id === selected.id) ?? selected}
          version={detailVersion}
          busy={busy}
          onClose={() => setSelected(null)}
          onRecordPayment={(inv) => openPayment(inv)}
          onVoidInvoice={(inv) => openVoid(inv)}
          onOpenDoc={(id) => void openDoc(id)}
          onReversePayment={(inv, payment) => {
            setReversingPay({ invoice: inv, payment })
            setReverseReason('')
            setReverseError('')
          }}
        />
      )}

      <Modal open={issueOpen} onClose={() => setIssueOpen(false)} title="Issue invoice" width="max-w-2xl">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void issueInvoice()
          }}
        >
          <Field label="Customer name">
            <Input value={customerName} onChange={setCustomerName} placeholder="e.g. City Mart (Pvt) Ltd" autoFocus />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Contact number">
              <Input type="tel" value={customerPhone} onChange={setCustomerPhone} placeholder="074 123 4567" />
            </Field>
            <Field label="Business type">
              <Input value={businessType} onChange={setBusinessType} placeholder="Bookshop" />
            </Field>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-medium text-muted-foreground">Lines</p>
              <Button
                size="sm"
                variant="secondary"
                icon={Plus}
                onClick={() => setDraftLines((prev) => [...prev, { ...EMPTY_LINE }])}
              >
                Add line
              </Button>
            </div>

            {draftLines.map((line, idx) => (
              <div key={idx} className="space-y-2.5 rounded-2xl bg-surface p-3.5">
                {catalogItems.length > 0 && (
                  <Field label={`Catalog preset (optional, line ${idx + 1})`}>
                    <Select
                      value=""
                      onChange={(codeOrId) => {
                        const item = catalogItems.find((c) => c.id === codeOrId)
                        if (!item) return
                        updateLine(idx, {
                          description: item.item_condition ? `${item.name} (${item.item_condition})` : item.name,
                          unitPrice: item.price,
                        })
                      }}
                    >
                      <option value="">Choose a catalog item to fill…</option>
                      {catalogItems.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} — {fmtMoney(item.price)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
                <div className="grid gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-6">
                    <Field label="Description">
                      <Input
                        value={line.description}
                        onChange={(v) => updateLine(idx, { description: v })}
                        placeholder="Kodernet POS Pro Offline"
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-3">
                    <Field label="Unit price (Rs.)">
                      <Input
                        value={line.unitPrice}
                        onChange={(v) => updateLine(idx, { unitPrice: v })}
                        placeholder="80,000.00"
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field label="Qty">
                      <Input
                        type="number"
                        min={1}
                        max={100000}
                        value={line.quantity}
                        onChange={(v) => updateLine(idx, { quantity: v })}
                      />
                    </Field>
                  </div>
                  <div className="flex items-end justify-end sm:col-span-1">
                    {draftLines.length > 1 && (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={Trash2}
                        onClick={() => setDraftLines((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <span className="sr-only">Remove line</span>
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Delivery charge (Rs.)">
              <Input value={delivery} onChange={setDelivery} placeholder="0" />
            </Field>
            <Field label="Discount (Rs.)">
              <Input value={discount} onChange={setDiscount} placeholder="0" />
            </Field>
          </div>

          <div className="flex items-center justify-between rounded-2xl bg-accent-soft px-4 py-3 text-sm">
            <span className="font-medium text-foreground">Invoice total (no tax)</span>
            <span className="text-lg font-semibold tabular-nums text-foreground">
              {previewTotal(draftLines, delivery, discount)}
            </span>
          </div>

          {issueError && (
            <p role="alert" className="text-sm text-bad">
              {issueError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setIssueOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !customerName.trim()}>
              {busy ? 'Issuing…' : 'Issue invoice'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={paying !== null} onClose={() => setPaying(null)} title={`Record payment for ${paying?.number ?? ''}`}>
        {paying && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              void recordPayment()
            }}
          >
            <p className="text-sm text-muted-foreground">
              Remaining balance: <b className="tabular-nums text-foreground">{fmtMoney(paying.balance)}</b>
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Amount (Rs.)">
                <Input value={payAmount} onChange={setPayAmount} placeholder="40,000.00" autoFocus />
              </Field>
              <Field label="Method">
                <Select value={payMethod} onChange={setPayMethod}>
                  <option value="cash">Cash</option>
                  <option value="bank">Bank transfer</option>
                  <option value="card">Card</option>
                  <option value="cheque">Cheque</option>
                </Select>
              </Field>
            </div>
            {accounts.length === 0 ? (
              <p role="alert" className="rounded-2xl bg-warn/10 px-4 py-3 text-sm text-warn">
                No accounts exist yet.{' '}
                <Link href="/accounts" className="font-semibold underline">
                  Create an account
                </Link>{' '}
                first to record payments.
              </p>
            ) : (
              <Field label="Deposit to account">
                <Select value={payAccountId} onChange={setPayAccountId}>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({fmtMoney(a.balance)})
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Paid on" hint="Sri Lanka date (YYYY-MM-DD)">
              <Input type="date" value={payDate} onChange={setPayDate} />
            </Field>
            {payError && (
              <p role="alert" className="text-sm text-bad">
                {payError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setPaying(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !payAmount.trim() || !payAccountId}>
                {busy ? 'Saving…' : 'Record payment'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={voiding !== null} onClose={() => setVoiding(null)} title={`Void ${voiding?.number ?? ''}`}>
        {voiding && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              void confirmVoid()
            }}
          >
            <p className="text-sm text-muted-foreground">
              The number <b className="font-mono text-foreground">{voiding.number}</b> stays on record to preserve the
              gap-free sequence. This action is logged.
            </p>
            <Field label="Reason for voiding">
              <Input
                value={voidReason}
                onChange={setVoidReason}
                placeholder="e.g. Duplicate invoice or customer cancelled"
                autoFocus
              />
            </Field>
            {voidError && (
              <p role="alert" className="text-sm text-bad">
                {voidError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setVoiding(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" disabled={busy || !voidReason.trim()}>
                {busy ? 'Voiding…' : 'Void invoice'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={reversingPay !== null}
        onClose={() => setReversingPay(null)}
        title={`Reverse payment on ${reversingPay?.invoice.number ?? ''}`}
      >
        {reversingPay && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              void confirmReversePayment()
            }}
          >
            <p className="text-sm text-muted-foreground">
              Reversing the {reversingPay.payment.method} payment of{' '}
              <b className="tabular-nums text-foreground">{fmtMoney(reversingPay.payment.amount)}</b> keeps the row in
              the audit trail and restores the invoice balance.
            </p>
            <Field label="Reason for reversal">
              <Input
                value={reverseReason}
                onChange={setReverseReason}
                placeholder="e.g. Cheque bounced or posted to wrong invoice"
                autoFocus
              />
            </Field>
            {reverseError && (
              <p role="alert" className="text-sm text-bad">
                {reverseError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setReversingPay(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" icon={RotateCcw} disabled={busy || !reverseReason.trim()}>
                {busy ? 'Reversing…' : 'Reverse payment'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Toast toast={toast} />
    </Page>
  )
}
