'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { downloadDocument, openGoogleDoc as openRecordDoc } from '@/components/documents'
import { usePolling } from '@/components/hooks'
import {
  CheckCircle2,
  ClipboardList,
  Clock3,
  Download,
  Edit3,
  FileCheck2,
  FileText,
  Plus,
  Send,
  XCircle,
} from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  Field,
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
import { formatRs, fromDbNumeric } from '@/lib/money.ts'
import {
  MAX_MESSAGE_ATTEMPTS,
  type DeliveryMode,
  type RequestedChannel,
  type SendAttemptSummary,
} from '@/lib/comms/messaging.ts'
import { type QuotationStatus, type QuoteDiscountInput } from '@/lib/sales/quotation.ts'
import { QuotationBuilder, type CatalogItemOption, type QuotationPayload } from './builder'
import { ConvertModal } from './convert'
import { ProductThumb } from '@/components/ProductThumb'

interface QuotationSummaryRow {
  id: string
  number: number | null
  businessType: string | null
  deliveryCharge: string
  advanceAmount: string
  balanceDue: string
  googleDocId: string | null
  status: QuotationStatus
  customerName: string
  customerPhone: string | null
  customerEmail: string | null
  validUntil: string | null
  discount: QuoteDiscountInput
  taxRate: string
  notes: string | null
  createdBy: string
  issuedAt: string | null
  createdAt: string
  updatedAt: string
  lineCount: number
  linesGross: string
  lineDiscounts: string
  subtotal: string
  quoteDiscount: string
  taxableAmount: string
  taxAmount: string
  total: string
}

interface QuotationLineRow {
  lineNo: number
  itemId: string
  itemName: string
  unitPrice: string
  quantity: number
  discount: QuoteDiscountInput
  grossAmount: string
  discountAmount: string
  netAmount: string
}

interface QuotationDetailRow extends QuotationSummaryRow {
  lines: QuotationLineRow[]
}

interface QuotationSendRow {
  id: string
  quotationId: string
  channel: 'whatsapp' | 'email'
  status: 'sent' | 'failed'
  attemptCount: number
  provider: string
  externalId: string | null
  errorReason: string | null
  sentBy: string
  createdAt: string
}

const STATUS_BADGE: Record<QuotationStatus, { label: string; style: string }> = {
  draft: { label: 'Draft', style: 'bg-surface-2 text-muted-foreground ring-1 ring-inset ring-border' },
  issued: { label: 'Issued', style: 'bg-accent/15 text-accent ring-1 ring-inset ring-accent/30' },
  accepted: { label: 'Accepted', style: 'bg-good/15 text-good ring-1 ring-inset ring-good/30' },
  declined: { label: 'Declined', style: 'bg-bad/15 text-bad ring-1 ring-inset ring-bad/25' },
  expired: { label: 'Expired', style: 'bg-warn/15 text-warn ring-1 ring-inset ring-warn/30' },
}

/** A declined or expired quotation cannot become an invoice. */
function canConvert(status: QuotationStatus): boolean {
  return status !== 'declined' && status !== 'expired'
}

function QuotationDetailModal({
  quotationId,
  busy,
  onClose,
  onDownloadPdf,
  onDownloadWord,
  onOpenDoc,
  onOpenSend,
  onEditDraft,
  onChangeStatus,
  onConvert,
}: {
  quotationId: string
  busy: boolean
  onClose: () => void
  onDownloadPdf: (id: string) => void
  onDownloadWord: (id: string) => void
  onOpenDoc: (id: string) => void
  onOpenSend: (quote: QuotationSummaryRow) => void
  onEditDraft: (detail: QuotationDetailRow) => void
  onChangeStatus: (id: string, nextStatus: QuotationStatus) => void
  onConvert: (quote: QuotationSummaryRow) => void
}) {
  const { data, loading, error, reload } = usePolling<{ quotation: QuotationDetailRow }>(
    `/api/admin/quotations/${encodeURIComponent(quotationId)}`
  )
  const detail = data?.quotation

  return (
    <Modal
      open
      onClose={onClose}
      title={detail?.number ? `Quotation ${detail.number}` : 'Quotation details'}
      width="max-w-3xl"
    >
      {loading && !detail ? (
        <RowsLoading rows={5} />
      ) : error && !detail ? (
        <ErrorState message={error} onRetry={reload} />
      ) : detail ? (
        <div className="space-y-5 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl bg-surface p-4">
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">Customer</p>
              <p className="text-base font-semibold text-foreground">{detail.customerName}</p>
              <p className="text-xs text-muted-foreground">
                {detail.customerPhone ? `WhatsApp/Phone: ${detail.customerPhone}` : 'No phone'}
                {detail.customerEmail ? ` · Email: ${detail.customerEmail}` : ''}
                {detail.businessType ? ` · ${detail.businessType}` : ''}
              </p>
              <p className="text-xs text-muted-foreground">
                {detail.issuedAt ? `Issued ${fmtColombo(detail.issuedAt)}` : `Draft updated ${fmtColombo(detail.updatedAt)}`}
                {detail.validUntil ? ` · Valid until ${fmtDate(detail.validUntil)}` : ''}
              </p>
            </div>
            <div className="text-right">
              <Badge className={STATUS_BADGE[detail.status].style}>
                {STATUS_BADGE[detail.status].label}
              </Badge>
              <p className="mt-2 text-xs text-muted-foreground">Quote Total</p>
              <p className="text-lg font-semibold tabular-nums text-foreground">{fmtMoney(detail.total)}</p>
            </div>
          </div>

          <div className="space-y-2 sm:hidden">
            {detail.lines.map((line) => (
              <div key={line.lineNo} className="flex items-center gap-3 rounded-2xl bg-surface p-3">
                <ProductThumb name={line.itemName} size="sm" hideIfMissing />
                <div className="min-w-0 flex-1">
                  <p className="font-medium leading-snug text-foreground">{line.itemName}</p>
                  <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                    {line.quantity} × {fmtMoney(line.unitPrice)}
                    {line.discount.kind !== 'none' && ` · Disc ${fmtMoney(line.discountAmount)}`}
                  </p>
                </div>
                <span className="flex-none font-semibold tabular-nums text-foreground">{fmtMoney(line.netAmount)}</span>
              </div>
            ))}
          </div>

          <div className={`hidden sm:block overflow-hidden rounded-2xl border border-border ${tableCls.wrap}`}>
            <table className={tableCls.table}>
              <thead className={tableCls.head}>
                <tr>
                  <th className={tableCls.th}>Item</th>
                  <th className={`${tableCls.th} text-right`}>Unit price</th>
                  <th className={`${tableCls.th} text-right`}>Qty</th>
                  <th className={`${tableCls.th} text-right`}>Discount</th>
                  <th className={`${tableCls.th} text-right`}>Net</th>
                </tr>
              </thead>
              <tbody>
                {detail.lines.map((line) => (
                  <tr key={line.lineNo} className={tableCls.row}>
                    <td className="px-4 py-3 text-foreground">
                      <div className="flex items-center gap-3">
                        <ProductThumb name={line.itemName} size="xs" hideIfMissing />
                        <span className="min-w-0">{line.itemName}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                      {fmtMoney(line.unitPrice)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{line.quantity}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">
                      {line.discount.kind === 'none'
                        ? '—'
                        : line.discount.kind === 'percent'
                          ? `${line.discount.percent}% (${fmtMoney(line.discountAmount)})`
                          : fmtMoney(line.discountAmount)}
                    </td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums">{fmtMoney(line.netAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl bg-surface p-4 text-xs text-muted-foreground">
              <p className="font-semibold uppercase tracking-wide">Notes</p>
              <p className="mt-1 whitespace-pre-wrap text-foreground">{detail.notes || 'No notes attached.'}</p>
            </div>
            <div className="space-y-1.5 rounded-2xl bg-surface p-4 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Lines gross</span>
                <span className="tabular-nums text-foreground">{fmtMoney(detail.linesGross)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Line discounts</span>
                <span className="tabular-nums text-muted-foreground">-{fmtMoney(detail.lineDiscounts)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span className="tabular-nums text-foreground">{fmtMoney(detail.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Quote discount</span>
                <span className="tabular-nums text-muted-foreground">-{fmtMoney(detail.quoteDiscount)}</span>
              </div>
              {detail.taxRate !== '0' && detail.taxRate !== '0.00' && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Tax ({detail.taxRate}%)</span>
                  <span className="tabular-nums text-foreground">{fmtMoney(detail.taxAmount)}</span>
                </div>
              )}
              {detail.deliveryCharge !== '0.00' && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Delivery</span>
                  <span className="tabular-nums text-foreground">{fmtMoney(detail.deliveryCharge)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-border pt-2 text-sm font-semibold">
                <span className="text-foreground">Total</span>
                <span className="tabular-nums text-foreground">{fmtMoney(detail.total)}</span>
              </div>
              {detail.advanceAmount !== '0.00' && (
                <>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Advance payment</span>
                    <span className="tabular-nums text-muted-foreground">-{fmtMoney(detail.advanceAmount)}</span>
                  </div>
                  <div className="flex justify-between font-semibold">
                    <span className="text-foreground">Balance</span>
                    <span className="tabular-nums text-foreground">{fmtMoney(detail.balanceDue)}</span>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {canConvert(detail.status) && (
              <Button icon={FileCheck2} disabled={busy} onClick={() => onConvert(detail)}>
                Convert to invoice
              </Button>
            )}
            <Button variant="secondary" icon={FileText} disabled={busy} onClick={() => onOpenDoc(detail.id)}>
              {detail.googleDocId ? 'Open Google Doc' : 'Create Google Doc'}
            </Button>
            <Button variant="secondary" icon={Download} disabled={busy} onClick={() => onDownloadPdf(detail.id)}>
              PDF
            </Button>
            <Button variant="secondary" icon={Download} disabled={busy} onClick={() => onDownloadWord(detail.id)}>
              Word
            </Button>
            {detail.status !== 'draft' && (
              <Button variant="secondary" icon={Send} disabled={busy} onClick={() => onOpenSend(detail)}>
                Send quote
              </Button>
            )}
            {detail.status === 'draft' && (
              <>
                <Button variant="secondary" icon={Edit3} disabled={busy} onClick={() => onEditDraft(detail)}>
                  Edit draft
                </Button>
                <Button icon={Send} disabled={busy} onClick={() => onChangeStatus(detail.id, 'issued')}>
                  Issue quote
                </Button>
              </>
            )}
            {detail.status === 'issued' && (
              <>
                <Button variant="secondary" icon={CheckCircle2} disabled={busy} onClick={() => onChangeStatus(detail.id, 'accepted')}>
                  Mark accepted
                </Button>
                <Button variant="secondary" icon={XCircle} disabled={busy} onClick={() => onChangeStatus(detail.id, 'declined')}>
                  Mark declined
                </Button>
                <Button variant="secondary" icon={Clock3} disabled={busy} onClick={() => onChangeStatus(detail.id, 'expired')}>
                  Mark expired
                </Button>
              </>
            )}
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  )
}

function SendQuotationModal({
  quote,
  onClose,
  onNotified,
}: {
  quote: QuotationSummaryRow
  onClose: () => void
  onNotified: (message: string) => void
}) {
  const { data, reload } = usePolling<{ sends: QuotationSendRow[] }>(
    `/api/admin/quotations/${encodeURIComponent(quote.id)}/send`
  )
  const [channel, setChannel] = useState<RequestedChannel>('auto')
  const [mode, setMode] = useState<DeliveryMode>('manual')
  const [sending, setSending] = useState(false)
  const [errMsg, setErrMsg] = useState('')
  const [shareUrls, setShareUrls] = useState<{ channel: string; url: string }[]>([])

  const sends = data?.sends ?? []

  async function submitSend() {
    setSending(true)
    setErrMsg('')
    setShareUrls([])
    try {
      const res = await adminFetch<{
        success: boolean
        results: SendAttemptSummary[]
      }>(`/api/admin/quotations/${encodeURIComponent(quote.id)}/send`, {
        method: 'POST',
        body: JSON.stringify({ channel, mode }),
      })
      const links = res.results
        .filter((r) => typeof r.shareUrl === 'string' && r.shareUrl.length > 0)
        .map((r) => ({ channel: r.channel, url: r.shareUrl! }))
      setShareUrls(links)
      for (const link of links) {
        window.open(link.url, '_blank', 'noopener,noreferrer')
      }
      onNotified(`Logged send via ${res.results.map((r) => r.channel).join(' + ')}`)
      reload()
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Failed to send quotation')
      reload()
    } finally {
      setSending(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={`Send quotation to ${quote.customerName}`} width="max-w-2xl">
      <div className="space-y-4 text-sm">
        <div className="rounded-2xl bg-surface p-3.5 text-xs text-muted-foreground">
          <p>
            WhatsApp/Phone: <strong className="text-foreground">{quote.customerPhone || 'Not set'}</strong>
            {' · '}Email: <strong className="text-foreground">{quote.customerEmail || 'Not set'}</strong>
          </p>
          <p className="mt-1">
            Default (D13): sends to WhatsApp first and Email as secondary when available. Automated API retries transient
            errors up to {MAX_MESSAGE_ATTEMPTS} attempts.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Channel (D13)">
            <Select value={channel} onChange={(v) => setChannel(v as RequestedChannel)}>
              <option value="auto">Auto (WhatsApp primary + Email secondary)</option>
              <option value="whatsapp">WhatsApp only</option>
              <option value="email">Email only</option>
              <option value="both">Both WhatsApp and Email</option>
            </Select>
          </Field>
          <Field label="Delivery method">
            <Select value={mode} onChange={(v) => setMode(v as DeliveryMode)}>
              <option value="manual">Open WhatsApp / Email app & log</option>
              <option value="api">Automated gateway API (retry up to {MAX_MESSAGE_ATTEMPTS}x)</option>
            </Select>
          </Field>
        </div>

        {shareUrls.length > 0 && (
          <div className="space-y-1.5 rounded-2xl bg-good/10 p-3 text-xs text-good ring-1 ring-inset ring-good/25">
            <p className="font-semibold">Share links prepared and logged:</p>
            <div className="flex flex-wrap gap-2">
              {shareUrls.map((l) => (
                <a
                  key={l.channel}
                  href={l.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline font-medium"
                >
                  Open {l.channel}
                </a>
              ))}
            </div>
          </div>
        )}

        {errMsg && (
          <p role="alert" className="text-xs font-medium text-bad">
            {errMsg}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={sending}>
            Close
          </Button>
          <Button icon={Send} onClick={() => void submitSend()} disabled={sending}>
            {sending ? 'Sending…' : 'Send & log'}
          </Button>
        </div>

        <div className="border-t border-border pt-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Send log ({sends.length})
          </p>
          {sends.length === 0 ? (
            <p className="text-xs text-muted-foreground">No sends recorded yet.</p>
          ) : (
            <div className="max-h-56 overflow-y-auto rounded-2xl border border-border">
              <table className={tableCls.table}>
                <thead className={tableCls.head}>
                  <tr>
                    <th className={tableCls.th}>Channel</th>
                    <th className={tableCls.th}>Status</th>
                    <th className={tableCls.th}>Attempts</th>
                    <th className={tableCls.th}>Provider</th>
                    <th className={tableCls.th}>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {sends.map((s) => (
                    <tr key={s.id} className={tableCls.row}>
                      <td className="px-3 py-2 text-xs font-medium capitalize text-foreground">{s.channel}</td>
                      <td className="px-3 py-2 text-xs">
                        <Badge
                          className={
                            s.status === 'sent'
                              ? 'bg-good/15 text-good ring-1 ring-inset ring-good/30'
                              : 'bg-bad/15 text-bad ring-1 ring-inset ring-bad/25'
                          }
                        >
                          {s.status}
                        </Badge>
                        {s.errorReason && (
                          <p className="mt-0.5 text-[11px] text-bad">{s.errorReason}</p>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs tabular-nums text-muted-foreground">
                        {s.attemptCount} / {MAX_MESSAGE_ATTEMPTS}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">{s.provider}</td>
                      <td className="px-3 py-2 text-xs text-muted-foreground whitespace-nowrap">
                        {fmtColombo(s.createdAt)}
                      </td>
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

export default function QuotationsPage() {
  const { data, loading, error, reload } = usePolling<{ quotations: QuotationSummaryRow[] }>(
    '/api/admin/quotations'
  )
  const { data: catalogData } = usePolling<{ items: CatalogItemOption[] }>('/api/admin/catalog')

  const [filter, setFilter] = useState<'all' | QuotationStatus>('all')
  const [search, setSearch] = useState('')
  const [viewingId, setViewingId] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editingQuote, setEditingQuote] = useState<QuotationDetailRow | null>(null)
  const [sendingQuote, setSendingQuote] = useState<QuotationSummaryRow | null>(null)
  const [convertingQuote, setConvertingQuote] = useState<QuotationSummaryRow | null>(null)
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [toast, say] = useToast()

  const quotations = useMemo(() => data?.quotations ?? [], [data])
  const catalog = useMemo(() => catalogData?.items ?? [], [catalogData])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return quotations.filter((item) => {
      if (filter !== 'all' && item.status !== filter) return false
      if (!q) return true
      return (
        item.customerName.toLowerCase().includes(q) ||
        (item.customerPhone ?? '').toLowerCase().includes(q) ||
        (item.customerEmail ?? '').toLowerCase().includes(q) ||
        String(item.number ?? '').includes(q)
      )
    })
  }, [quotations, filter, search])

  const stats = useMemo(() => {
    let drafts = 0
    let issued = 0
    let acceptedCents = BigInt(0)
    for (const q of quotations) {
      if (q.status === 'draft') drafts += 1
      if (q.status === 'issued') issued += 1
      if (q.status === 'accepted') acceptedCents += fromDbNumeric(q.total)
    }
    return { total: quotations.length, drafts, issued, acceptedCents }
  }, [quotations])

  async function saveQuotation(payload: QuotationPayload, editingId: string | null) {
    setBusy(true)
    try {
      const path = editingId ? `/api/admin/quotations/${encodeURIComponent(editingId)}` : '/api/admin/quotations'
      const method = editingId ? 'PATCH' : 'POST'
      const saved = await adminFetch<{ id?: string }>(path, { method, body: JSON.stringify(payload) })
      say(payload.issueNow ? 'Quotation issued' : 'Draft saved')
      setFormOpen(false)
      setEditingQuote(null)
      // Straight to the saved quotation, where the document buttons are.
      setViewingId(editingId ?? saved.id ?? null)
      reload()
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not save quotation')
    } finally {
      setBusy(false)
    }
  }

  async function changeStatus(id: string, nextStatus: QuotationStatus) {
    setBusy(true)
    try {
      await adminFetch(`/api/admin/quotations/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      })
      say(`Quotation marked ${nextStatus}`)
      reload()
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not update status')
    } finally {
      setBusy(false)
    }
  }

  async function openEditForRow(id: string) {
    setBusy(true)
    try {
      const res = await adminFetch<{ quotation: QuotationDetailRow }>(
        `/api/admin/quotations/${encodeURIComponent(id)}`
      )
      setEditingQuote(res.quotation)
      setViewingId(null)
      setFormOpen(true)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not load draft quotation')
    } finally {
      setBusy(false)
    }
  }

  const apiPath = (id: string) => `/api/admin/quotations/${encodeURIComponent(id)}`
  const downloadPdf = (id: string) => downloadDocument(apiPath(id), 'pdf')
  const downloadWord = (id: string) => downloadDocument(apiPath(id), 'word')

  async function openGoogleDoc(id: string) {
    setBusy(true)
    try {
      const { created } = await openRecordDoc(apiPath(id))
      if (created) say('Google Doc created in your Drive')
      reload()
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not create the Google Doc')
    } finally {
      setBusy(false)
    }
  }

  function rowActions(q: QuotationSummaryRow): RowAction[] {
    const actions: RowAction[] = [
      { label: 'View details', onSelect: () => setViewingId(q.id) },
      { label: 'Open in Google Docs', onSelect: () => void openGoogleDoc(q.id) },
      { label: 'Download PDF', onSelect: () => downloadPdf(q.id) },
      { label: 'Download Word', onSelect: () => downloadWord(q.id) },
    ]
    if (canConvert(q.status)) {
      actions.push({ label: 'Convert to invoice', tone: 'ok', onSelect: () => setConvertingQuote(q) })
    }
    if (q.status !== 'draft') {
      actions.push({ label: 'Send quote (WhatsApp / Email)', onSelect: () => setSendingQuote(q) })
    }
    if (q.status === 'draft') {
      actions.push({ label: 'Edit draft', onSelect: () => void openEditForRow(q.id) })
      actions.push({ label: 'Issue quotation', tone: 'ok', onSelect: () => void changeStatus(q.id, 'issued') })
    }
    if (q.status === 'issued') {
      actions.push({ label: 'Mark accepted', tone: 'ok', onSelect: () => void changeStatus(q.id, 'accepted') })
      actions.push({ label: 'Mark declined', tone: 'bad', onSelect: () => void changeStatus(q.id, 'declined') })
      actions.push({ label: 'Mark expired', onSelect: () => void changeStatus(q.id, 'expired') })
    }
    return actions
  }

  if (loading && !data) return <Spinner />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />

  if (formOpen) {
    return (
      <>
        <QuotationBuilder
          key={editingQuote?.id ?? 'new'}
          editing={editingQuote}
          catalog={catalog}
          busy={busy}
          onClose={() => {
            setFormOpen(false)
            setEditingQuote(null)
          }}
          onSubmit={saveQuotation}
        />
        <Toast toast={toast} />
      </>
    )
  }

  return (
    <Page>
      <PageHeader
        title="Quotations"
        sub="Tap catalog items to build a quotation. Converting one moves it to Invoices."
      >
        <Button
          icon={Plus}
          onClick={() => {
            setEditingQuote(null)
            setFormOpen(true)
          }}
        >
          New quotation
        </Button>
      </PageHeader>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard hero label="Total quotes" value={stats.total} icon={ClipboardList} />
        <StatCard label="Drafts" value={stats.drafts} icon={Edit3} />
        <StatCard label="Open issued" value={stats.issued} icon={Send} />
        <StatCard label="Accepted, not invoiced" value={formatRs(stats.acceptedCents)} icon={FileCheck2} />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 p-5 pb-4">
          <CardHeader title="All quotations" sub={`${filtered.length} of ${quotations.length}`} />
          <div className="flex w-full flex-wrap items-center gap-2.5 sm:w-auto">
            <SearchInput value={search} onChange={setSearch} placeholder="Search customer…" className="w-full sm:w-60" />
            <Segmented
              id="quotation-status"
              label="Filter quotations"
              value={filter}
              onChange={setFilter}
              options={[
                { id: 'all', label: 'All' },
                { id: 'draft', label: 'Draft' },
                { id: 'issued', label: 'Issued' },
                { id: 'accepted', label: 'Accepted' },
                { id: 'declined', label: 'Declined' },
                { id: 'expired', label: 'Expired' },
              ]}
            />
          </div>
        </div>

        {quotations.length === 0 ? (
          <EmptyState icon={ClipboardList}>
            No quotations created yet. Click &ldquo;New quotation&rdquo; to build one from the catalog.
          </EmptyState>
        ) : filtered.length === 0 ? (
          <EmptyState icon={ClipboardList}>No quotations match these filters.</EmptyState>
        ) : (
          <>
            <ul className="space-y-2.5 px-4 pb-4 md:hidden">
              {filtered.map((q) => (
                <li key={q.id} className="rounded-2xl bg-surface p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => setViewingId(q.id)}
                        className="text-left font-medium text-foreground hover:underline"
                      >
                        {q.customerName}
                      </button>
                      {q.number && <span className="ml-2 text-xs tabular-nums text-faint">#{q.number}</span>}
                      {(q.customerPhone || q.customerEmail) && (
                        <p className="mt-0.5 text-xs text-muted-foreground truncate">
                          {[q.customerPhone, q.customerEmail].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                    <RowMenu label={`Actions for ${q.customerName}`} actions={rowActions(q)} />
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className={STATUS_BADGE[q.status].style}>{STATUS_BADGE[q.status].label}</Badge>
                      <span className="text-xs text-muted-foreground">
                        {q.lineCount} {q.lineCount === 1 ? 'line' : 'lines'}
                        {q.validUntil ? ` · Valid ${fmtDate(q.validUntil)}` : ''}
                      </span>
                    </div>
                    <span className="font-semibold tabular-nums text-foreground">{fmtMoney(q.total)}</span>
                  </div>
                </li>
              ))}
            </ul>
            <div className={`hidden md:block ${tableCls.wrap}`}>
              <table className={tableCls.table}>
                <thead className={tableCls.head}>
                  <tr>
                    <th className={tableCls.th}>Customer</th>
                    <th className={tableCls.th}>Status</th>
                    <th className={tableCls.th}>Lines</th>
                    <th className={tableCls.th}>Valid until</th>
                    <th className={`${tableCls.th} text-right`}>Total</th>
                    <th className={tableCls.th}>Updated</th>
                    <th className={tableCls.th}>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((q) => (
                    <tr key={q.id} className={tableCls.row}>
                      <td className="px-5 py-3.5 max-w-[260px]">
                        <button
                          type="button"
                          onClick={() => setViewingId(q.id)}
                          className="text-left font-medium text-foreground hover:underline"
                        >
                          {q.customerName}
                        </button>
                        {q.number && <span className="ml-2 text-xs tabular-nums text-faint">#{q.number}</span>}
                        {(q.customerPhone || q.customerEmail) && (
                          <p className="mt-0.5 text-xs text-muted-foreground truncate">
                            {[q.customerPhone, q.customerEmail].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge className={STATUS_BADGE[q.status].style}>{STATUS_BADGE[q.status].label}</Badge>
                      </td>
                      <td className="px-5 py-3.5 tabular-nums text-muted-foreground">{q.lineCount}</td>
                      <td className="px-5 py-3.5 text-xs text-muted-foreground whitespace-nowrap">
                        {q.validUntil ? fmtDate(q.validUntil) : '—'}
                      </td>
                      <td className="px-5 py-3.5 text-right font-semibold tabular-nums whitespace-nowrap">
                        {fmtMoney(q.total)}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-muted-foreground whitespace-nowrap">
                        {fmtDate(q.issuedAt ?? q.updatedAt)}
                      </td>
                      <td className="px-3 py-3.5 text-right">
                        <RowMenu label={`Actions for ${q.customerName}`} actions={rowActions(q)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      {viewingId && (
        <QuotationDetailModal
          quotationId={viewingId}
          busy={busy}
          onClose={() => setViewingId(null)}
          onDownloadPdf={downloadPdf}
          onDownloadWord={downloadWord}
          onOpenDoc={(id) => void openGoogleDoc(id)}
          onOpenSend={(quote) => {
            setViewingId(null)
            setSendingQuote(quote)
          }}
          onEditDraft={(detail) => {
            setViewingId(null)
            setEditingQuote(detail)
            setFormOpen(true)
          }}
          onChangeStatus={(id, nextStatus) => void changeStatus(id, nextStatus)}
          onConvert={(quote) => {
            setViewingId(null)
            setConvertingQuote(quote)
          }}
        />
      )}

      {convertingQuote && (
        <ConvertModal
          key={convertingQuote.id}
          quotation={convertingQuote}
          onClose={() => setConvertingQuote(null)}
          onConverted={(invoiceNumber) => {
            setConvertingQuote(null)
            say(`Created invoice ${invoiceNumber}`)
            router.push('/invoices')
          }}
        />
      )}

      {sendingQuote && (
        <SendQuotationModal
          key={sendingQuote.id}
          quote={sendingQuote}
          onClose={() => setSendingQuote(null)}
          onNotified={(msg) => {
            say(msg)
            reload()
          }}
        />
      )}

      <Toast toast={toast} />
    </Page>
  )
}
