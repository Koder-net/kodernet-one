'use client'

import { useMemo, useState } from 'react'
import { usePolling } from '@/components/hooks'
import {
  CheckCircle2,
  ClipboardList,
  Clock3,
  Download,
  Edit3,
  FileCheck2,
  Plus,
  Send,
  Trash2,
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
import { formatRs, fromDbNumeric } from '@/lib/money.ts'
import {
  MAX_MESSAGE_ATTEMPTS,
  type DeliveryMode,
  type RequestedChannel,
  type SendAttemptSummary,
} from '@/lib/comms/messaging.ts'
import {
  calculateQuote,
  parseQuoteDiscount,
  type QuotationStatus,
  type QuoteDiscountInput,
} from '@/lib/sales/quotation.ts'

interface CatalogItemOption {
  id: string
  code: string
  kind: 'software' | 'hardware'
  name: string
  item_condition: 'new' | 'used' | null
  price: string
}

interface QuotationSummaryRow {
  id: string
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

interface DraftLineState {
  key: number
  itemId: string
  quantity: string
  discountKind: 'none' | 'percent' | 'fixed'
  discountValue: string
}

function toDiscountPayload(kind: 'none' | 'percent' | 'fixed', value: string): QuoteDiscountInput {
  if (kind === 'percent') return { kind: 'percent', percent: value.trim() }
  if (kind === 'fixed') return { kind: 'fixed', amount: value.trim() }
  return { kind: 'none' }
}

function fromDiscountInput(discount: QuoteDiscountInput): {
  kind: 'none' | 'percent' | 'fixed'
  value: string
} {
  if (discount.kind === 'percent') return { kind: 'percent', value: discount.percent }
  if (discount.kind === 'fixed') return { kind: 'fixed', value: discount.amount }
  return { kind: 'none', value: '' }
}

function defaultValidUntil(): string {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + 14)
  return colomboDate(date)
}

function computeFormPreview(
  itemById: Map<string, CatalogItemOption>,
  lines: DraftLineState[],
  quoteDiscKind: 'none' | 'percent' | 'fixed',
  quoteDiscValue: string,
  taxRate: string
) {
  const qDisc = parseQuoteDiscount(toDiscountPayload(quoteDiscKind, quoteDiscValue), 'Quotation discount')
  if (!qDisc.ok) return { ok: false as const, reason: qDisc.reason }

  const inputs = []
  for (const [idx, line] of lines.entries()) {
    const item = itemById.get(line.itemId)
    if (!item) return { ok: false as const, reason: `Line ${idx + 1}: select a catalog item` }
    const qty = Number(line.quantity)
    if (!Number.isInteger(qty) || qty < 1) {
      return { ok: false as const, reason: `Line ${idx + 1}: quantity must be >= 1` }
    }
    const lineDisc = parseQuoteDiscount(
      toDiscountPayload(line.discountKind, line.discountValue),
      `Line ${idx + 1} discount`
    )
    if (!lineDisc.ok) return { ok: false as const, reason: lineDisc.reason }
    inputs.push({
      unitPriceCents: fromDbNumeric(item.price),
      quantity: qty,
      discount: lineDisc.value,
    })
  }

  return calculateQuote(inputs, {
    quoteDiscount: qDisc.value,
    taxRate: taxRate.trim() === '' ? '0' : taxRate.trim(),
  })
}

function QuotationDetailModal({
  quotationId,
  busy,
  onClose,
  onDownloadPdf,
  onOpenSend,
  onEditDraft,
  onChangeStatus,
}: {
  quotationId: string
  busy: boolean
  onClose: () => void
  onDownloadPdf: (id: string) => void
  onOpenSend: (quote: QuotationSummaryRow) => void
  onEditDraft: (detail: QuotationDetailRow) => void
  onChangeStatus: (id: string, nextStatus: QuotationStatus) => void
}) {
  const { data, loading, error, reload } = usePolling<{ quotation: QuotationDetailRow }>(
    `/api/admin/quotations/${encodeURIComponent(quotationId)}`
  )
  const detail = data?.quotation

  return (
    <Modal open onClose={onClose} title="Quotation details" width="max-w-3xl">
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

          <div className="overflow-hidden rounded-2xl border border-border">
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
                    <td className="px-4 py-3 text-foreground">{line.itemName}</td>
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
              <div className="flex justify-between border-t border-border pt-2 text-sm font-semibold">
                <span className="text-foreground">Total</span>
                <span className="tabular-nums text-foreground">{fmtMoney(detail.total)}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button variant="secondary" icon={Download} disabled={busy} onClick={() => onDownloadPdf(detail.id)}>
              Download PDF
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

function QuotationFormModal({
  editing,
  catalog,
  busy,
  onClose,
  onSubmit,
}: {
  editing: QuotationDetailRow | null
  catalog: CatalogItemOption[]
  busy: boolean
  onClose: () => void
  onSubmit: (
    payload: {
      customerName: string
      customerPhone?: string
      customerEmail?: string
      validUntil?: string
      discount: QuoteDiscountInput
      taxRate: string
      notes?: string
      lines: { itemId: string; quantity: number; discount: QuoteDiscountInput }[]
      issueNow: boolean
    },
    editingId: string | null
  ) => Promise<void>
}) {
  const itemById = new Map(catalog.map((item) => [item.id, item]))

  const initialQuoteDisc = editing ? fromDiscountInput(editing.discount) : { kind: 'none' as const, value: '' }

  const [customerName, setCustomerName] = useState(editing?.customerName ?? '')
  const [customerPhone, setCustomerPhone] = useState(editing?.customerPhone ?? '')
  const [customerEmail, setCustomerEmail] = useState(editing?.customerEmail ?? '')
  const [validUntil, setValidUntil] = useState(editing?.validUntil ?? defaultValidUntil())
  const [quoteDiscKind, setQuoteDiscKind] = useState<'none' | 'percent' | 'fixed'>(initialQuoteDisc.kind)
  const [quoteDiscValue, setQuoteDiscValue] = useState(initialQuoteDisc.value)
  const [taxRate, setTaxRate] = useState(editing?.taxRate ?? '0')
  const [notes, setNotes] = useState(editing?.notes ?? '')
  const [nextKey, setNextKey] = useState(100)
  const [lines, setLines] = useState<DraftLineState[]>(() => {
    if (editing && editing.lines.length > 0) {
      return editing.lines.map((line, index) => {
        const d = fromDiscountInput(line.discount)
        return {
          key: index + 1,
          itemId: line.itemId,
          quantity: String(line.quantity),
          discountKind: d.kind,
          discountValue: d.value,
        }
      })
    }
    return [
      {
        key: 1,
        itemId: catalog[0]?.id ?? '',
        quantity: '1',
        discountKind: 'none',
        discountValue: '',
      },
    ]
  })
  const [localError, setLocalError] = useState<string | null>(null)

  const preview = computeFormPreview(itemById, lines, quoteDiscKind, quoteDiscValue, taxRate)

  function addLine() {
    setLines((prev) => [
      ...prev,
      {
        key: nextKey,
        itemId: catalog[0]?.id ?? '',
        quantity: '1',
        discountKind: 'none',
        discountValue: '',
      },
    ])
    setNextKey((k) => k + 1)
  }

  function updateLine(key: number, patch: Partial<DraftLineState>) {
    setLines((prev) => prev.map((line) => (line.key === key ? { ...line, ...patch } : line)))
  }

  function removeLine(key: number) {
    setLines((prev) => (prev.length > 1 ? prev.filter((line) => line.key !== key) : prev))
  }

  async function submitForm(issueNow: boolean) {
    setLocalError(null)
    if (!customerName.trim()) {
      setLocalError('Customer name is required')
      return
    }
    const builtLines: { itemId: string; quantity: number; discount: QuoteDiscountInput }[] = []
    for (const [idx, line] of lines.entries()) {
      const qty = Number(line.quantity)
      if (!line.itemId || !Number.isInteger(qty) || qty < 1) {
        setLocalError(`Line ${idx + 1} needs an item and a positive whole quantity`)
        return
      }
      builtLines.push({
        itemId: line.itemId,
        quantity: qty,
        discount: toDiscountPayload(line.discountKind, line.discountValue),
      })
    }
    if (!preview.ok) {
      setLocalError(preview.reason)
      return
    }

    await onSubmit(
      {
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim() || undefined,
        customerEmail: customerEmail.trim() || undefined,
        validUntil: validUntil.trim() || undefined,
        discount: toDiscountPayload(quoteDiscKind, quoteDiscValue),
        taxRate: taxRate.trim() === '' ? '0' : taxRate.trim(),
        notes: notes.trim() || undefined,
        lines: builtLines,
        issueNow,
      },
      editing?.id ?? null
    )
  }

  return (
    <Modal open onClose={onClose} title={editing ? 'Edit draft quotation' : 'New quotation'} width="max-w-3xl">
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Customer name">
            <Input
              value={customerName}
              onChange={setCustomerName}
              placeholder="e.g. City Mart Colombo"
            />
          </Field>
          <Field label="Valid until">
            <Input type="date" value={validUntil} onChange={setValidUntil} />
          </Field>
          <Field label="WhatsApp / phone (optional)">
            <Input
              value={customerPhone}
              onChange={setCustomerPhone}
              placeholder="+94 77 123 4567"
            />
          </Field>
          <Field label="Email (optional)">
            <Input
              value={customerEmail}
              onChange={setCustomerEmail}
              placeholder="shop@example.com"
            />
          </Field>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Catalog items</p>
            <Button variant="secondary" size="sm" icon={Plus} onClick={addLine} disabled={catalog.length === 0}>
              Add line
            </Button>
          </div>
          {catalog.length === 0 ? (
            <p className="rounded-xl bg-surface p-3 text-xs text-muted-foreground">
              Catalog has no items yet. Sync prices from Google Sheets in Catalog first.
            </p>
          ) : (
            <div className="space-y-2">
              {lines.map((line) => (
                <div key={line.key} className="grid gap-2 rounded-2xl bg-surface p-3 sm:grid-cols-12 sm:items-end">
                  <div className="sm:col-span-5">
                    <Field label="Item">
                      <Select
                        value={line.itemId}
                        onChange={(v) => updateLine(line.key, { itemId: v })}
                      >
                        {catalog.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name} — {fmtMoney(item.price)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field label="Qty">
                      <Input
                        type="number"
                        min={1}
                        max={100000}
                        value={line.quantity}
                        onChange={(v) => updateLine(line.key, { quantity: v })}
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field label="Discount">
                      <Select
                        value={line.discountKind}
                        onChange={(v) =>
                          updateLine(line.key, {
                            discountKind: v as 'none' | 'percent' | 'fixed',
                            discountValue: v === 'none' ? '' : line.discountValue,
                          })
                        }
                      >
                        <option value="none">None</option>
                        <option value="percent">% off</option>
                        <option value="fixed">Rs. off</option>
                      </Select>
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    {line.discountKind !== 'none' && (
                      <Field label={line.discountKind === 'percent' ? '%' : 'Rs.'}>
                        <Input
                          value={line.discountValue}
                          onChange={(v) => updateLine(line.key, { discountValue: v })}
                          placeholder={line.discountKind === 'percent' ? '10' : '500.00'}
                        />
                      </Field>
                    )}
                  </div>
                  <div className="flex justify-end sm:col-span-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={Trash2}
                      disabled={lines.length === 1}
                      onClick={() => removeLine(line.key)}
                    >
                      <span className="sr-only">Remove line</span>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Overall discount">
            <Select
              value={quoteDiscKind}
              onChange={(v) => {
                const nextKind = v as 'none' | 'percent' | 'fixed'
                setQuoteDiscKind(nextKind)
                if (nextKind === 'none') setQuoteDiscValue('')
              }}
            >
              <option value="none">None</option>
              <option value="percent">% off subtotal</option>
              <option value="fixed">Rs. off subtotal</option>
            </Select>
          </Field>
          {quoteDiscKind !== 'none' && (
            <Field label={quoteDiscKind === 'percent' ? 'Discount %' : 'Discount Rs.'}>
              <Input
                value={quoteDiscValue}
                onChange={setQuoteDiscValue}
                placeholder={quoteDiscKind === 'percent' ? '5' : '2500.00'}
              />
            </Field>
          )}
          <Field label="Tax rate % (D12: 0% default)">
            <Input value={taxRate} onChange={setTaxRate} placeholder="0" />
          </Field>
        </div>

        <Field label="Notes (optional)">
          <Input
            value={notes}
            onChange={setNotes}
            placeholder="Delivery timeframe, warranty, payment terms..."
          />
        </Field>

        <div className="rounded-2xl bg-surface p-4 text-xs">
          {preview.ok ? (
            <div className="grid gap-1 sm:grid-cols-2">
              <div className="text-muted-foreground">
                Subtotal: <span className="font-medium text-foreground">{formatRs(preview.value.subtotalCents)}</span>
                {' · '}Quote disc:{' '}
                <span className="font-medium text-foreground">-{formatRs(preview.value.quoteDiscountCents)}</span>
                {' · '}Tax ({preview.value.taxRate}%):{' '}
                <span className="font-medium text-foreground">{formatRs(preview.value.taxCents)}</span>
              </div>
              <div className="text-right text-sm font-semibold text-foreground">
                Estimated total: {formatRs(preview.value.totalCents)}
              </div>
            </div>
          ) : (
            <p className="text-bad">{preview.reason}</p>
          )}
        </div>

        {localError && <p className="text-xs font-medium text-bad">{localError}</p>}

        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="secondary" onClick={() => void submitForm(false)} disabled={busy || catalog.length === 0}>
            {busy ? 'Saving…' : 'Save draft'}
          </Button>
          <Button onClick={() => void submitForm(true)} disabled={busy || catalog.length === 0}>
            {busy ? 'Issuing…' : 'Issue quotation'}
          </Button>
        </div>
      </div>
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
        (item.customerEmail ?? '').toLowerCase().includes(q)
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

  async function saveQuotation(
    payload: {
      customerName: string
      customerPhone?: string
      customerEmail?: string
      validUntil?: string
      discount: QuoteDiscountInput
      taxRate: string
      notes?: string
      lines: { itemId: string; quantity: number; discount: QuoteDiscountInput }[]
      issueNow: boolean
    },
    editingId: string | null
  ) {
    setBusy(true)
    try {
      const path = editingId ? `/api/admin/quotations/${encodeURIComponent(editingId)}` : '/api/admin/quotations'
      const method = editingId ? 'PATCH' : 'POST'
      await adminFetch<{ success: boolean }>(path, {
        method,
        body: JSON.stringify(payload),
      })
      say(payload.issueNow ? 'Quotation issued' : 'Draft saved')
      setFormOpen(false)
      setEditingQuote(null)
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

  function downloadPdf(id: string) {
    window.open(`/api/admin/quotations/${encodeURIComponent(id)}/pdf`, '_blank', 'noopener,noreferrer')
  }

  function rowActions(q: QuotationSummaryRow): RowAction[] {
    const actions: RowAction[] = [
      { label: 'View details', onSelect: () => setViewingId(q.id) },
      { label: 'Download PDF', onSelect: () => downloadPdf(q.id) },
    ]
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

  return (
    <Page>
      <PageHeader
        title="Quotations"
        sub="Draft and issue price-snapshotted customer quotations from the synced catalog (0% tax under D12)."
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
        <StatCard label="Accepted value" value={formatRs(stats.acceptedCents)} icon={FileCheck2} />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 p-5 pb-4">
          <CardHeader title="All quotations" sub={`${filtered.length} of ${quotations.length}`} />
          <div className="flex flex-wrap items-center gap-2.5">
            <SearchInput value={search} onChange={setSearch} placeholder="Search customer…" className="w-60" />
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
          <div className={tableCls.wrap}>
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
        )}
      </Card>

      {formOpen && (
        <QuotationFormModal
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
      )}

      {viewingId && (
        <QuotationDetailModal
          quotationId={viewingId}
          busy={busy}
          onClose={() => setViewingId(null)}
          onDownloadPdf={downloadPdf}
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
