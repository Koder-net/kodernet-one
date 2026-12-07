'use client'

// The quotation screen (QT6): catalog tiles on the left, tapped like a POS, and
// the customer and amounts on the right. Tapping a tile again adds one more.
import { useState } from 'react'
import { ArrowLeft, Minus, Plus, Trash2 } from 'lucide-react'
import { Button, Card, Field, Input, Page, PageHeader, Select } from '@/components/ui'
import {
  CatalogTilePicker,
  MobileBuilderSummaryBar,
  type CatalogItemOption,
} from '@/components/CatalogTilePicker'
import { ProductThumb } from '@/components/ProductThumb'
import { fmtMoney } from '@/lib/format.ts'
import { colomboDate } from '@/lib/input.ts'
import { formatRs, fromDbNumeric, toDbNumeric } from '@/lib/money.ts'
import {
  calculateQuote,
  parseOptionalAmount,
  parseQuoteDiscount,
  type QuoteDiscountInput,
} from '@/lib/sales/quotation.ts'

export type { CatalogItemOption }

export interface QuotationPayload {
  customerName: string
  customerPhone?: string
  customerEmail?: string
  businessType?: string
  validUntil?: string
  discount: QuoteDiscountInput
  deliveryCharge: string
  advanceAmount: string
  taxRate: string
  notes?: string
  lines: { itemId: string; quantity: number; discount: QuoteDiscountInput }[]
  issueNow: boolean
}

export interface EditableQuotation {
  id: string
  customerName: string
  customerPhone: string | null
  customerEmail: string | null
  businessType: string | null
  validUntil: string | null
  discount: QuoteDiscountInput
  deliveryCharge: string
  advanceAmount: string
  taxRate: string
  notes: string | null
  lines: { itemId: string; quantity: number; discount: QuoteDiscountInput }[]
}

type DiscountKind = 'none' | 'percent' | 'fixed'

interface CartLine {
  key: string
  itemId: string
  quantity: string
  discountKind: DiscountKind
  discountValue: string
}

function toDiscountPayload(kind: DiscountKind, value: string): QuoteDiscountInput {
  if (kind === 'percent') return { kind: 'percent', percent: value.trim() }
  if (kind === 'fixed') return { kind: 'fixed', amount: value.trim() }
  return { kind: 'none' }
}

function discountValueOf(discount: QuoteDiscountInput): string {
  if (discount.kind === 'percent') return discount.percent
  if (discount.kind === 'fixed') return discount.amount
  return ''
}

/** An empty box rather than "0.00" for an amount that was never given. */
function amountText(value: string | undefined): string {
  return !value || value === '0.00' ? '' : value
}

function defaultValidUntil(): string {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + 14)
  return colomboDate(date)
}

/** The same calculation the server runs, so the screen shows what will be saved. */
function previewTotals(
  itemById: Map<string, CatalogItemOption>,
  lines: CartLine[],
  discount: QuoteDiscountInput,
  delivery: string,
  advance: string,
  taxRate: string
) {
  const quoteDiscount = parseQuoteDiscount(discount, 'Discount')
  if (!quoteDiscount.ok) return quoteDiscount
  const deliveryCents = parseOptionalAmount(delivery, 'Delivery charge')
  if (!deliveryCents.ok) return deliveryCents
  const advanceCents = parseOptionalAmount(advance, 'Advance payment')
  if (!advanceCents.ok) return advanceCents

  const inputs = []
  for (const line of lines) {
    const item = itemById.get(line.itemId)
    if (!item) return { ok: false as const, reason: 'An item on this quotation is not in the catalog' }
    const lineDiscount = parseQuoteDiscount(
      toDiscountPayload(line.discountKind, line.discountValue),
      `${item.name} discount`
    )
    if (!lineDiscount.ok) return lineDiscount
    inputs.push({
      unitPriceCents: fromDbNumeric(item.price),
      quantity: Number(line.quantity),
      discount: lineDiscount.value,
    })
  }
  return calculateQuote(inputs, {
    quoteDiscount: quoteDiscount.value,
    taxRate,
    deliveryCents: deliveryCents.value,
    advanceCents: advanceCents.value,
  })
}

export function QuotationBuilder({
  editing,
  catalog,
  busy,
  onClose,
  onSubmit,
}: {
  editing: EditableQuotation | null
  catalog: CatalogItemOption[]
  busy: boolean
  onClose: () => void
  onSubmit: (payload: QuotationPayload, editingId: string | null) => Promise<void>
}) {
  const itemById = new Map(catalog.map((item) => [item.id, item]))

  const [lines, setLines] = useState<CartLine[]>(() =>
    (editing?.lines ?? []).map((line, index) => ({
      key: `saved-${index}`,
      itemId: line.itemId,
      quantity: String(line.quantity),
      discountKind: line.discount.kind,
      discountValue: discountValueOf(line.discount),
    }))
  )
  const [customerName, setCustomerName] = useState(editing?.customerName ?? '')
  const [customerPhone, setCustomerPhone] = useState(editing?.customerPhone ?? '')
  const [businessType, setBusinessType] = useState(editing?.businessType ?? '')
  const [customerEmail, setCustomerEmail] = useState(editing?.customerEmail ?? '')
  const [validUntil, setValidUntil] = useState(editing?.validUntil ?? defaultValidUntil())
  const [notes, setNotes] = useState(editing?.notes ?? '')
  const [delivery, setDelivery] = useState(amountText(editing?.deliveryCharge))
  const [advance, setAdvance] = useState(amountText(editing?.advanceAmount))
  const [discountKind, setDiscountKind] = useState<DiscountKind>(
    editing && editing.discount.kind !== 'none' ? editing.discount.kind : 'fixed'
  )
  const [discountValue, setDiscountValue] = useState(editing ? discountValueOf(editing.discount) : '')
  const [more, setMore] = useState(Boolean(editing?.customerEmail || editing?.notes))
  const [error, setError] = useState('')
  const [touched, setTouched] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false)

  const taxRate = editing?.taxRate ?? '0'
  const quoteDiscount = discountValue.trim() ? toDiscountPayload(discountKind, discountValue) : { kind: 'none' as const }
  const preview = lines.length ? previewTotals(itemById, lines, quoteDiscount, delivery, advance, taxRate) : null

  const countOf = (itemId: string) =>
    lines.reduce((sum, line) => (line.itemId === itemId ? sum + (Number(line.quantity) || 0) : sum), 0)

  function change(next: CartLine[]) {
    setLines(next)
    setTouched(true)
    setError('')
  }

  function add(itemId: string) {
    const picked = itemById.get(itemId)
    if (picked?.kind === 'package' && picked.packageItems && picked.packageItems.length > 0) {
      let nextLines = [...lines]
      let retailCents = BigInt(0)
      for (const sub of picked.packageItems) {
        const subItem = itemById.get(sub.itemId)
        if (!subItem) continue
        retailCents += fromDbNumeric(subItem.price) * BigInt(sub.quantity)
        const existing = nextLines.find((line) => line.itemId === sub.itemId)
        if (existing) {
          nextLines = nextLines.map((line) =>
            line.key === existing.key
              ? { ...line, quantity: String((Number(line.quantity) || 0) + sub.quantity) }
              : line,
          )
        } else {
          nextLines.push({
            key: sub.itemId,
            itemId: sub.itemId,
            quantity: String(sub.quantity),
            discountKind: 'none',
            discountValue: '',
          })
        }
      }
      const pkgCents = fromDbNumeric(picked.price)
      if (retailCents > pkgCents && discountKind === 'fixed') {
        const currentDisc = parseOptionalAmount(discountValue, 'Discount')
        const baseDisc = currentDisc.ok ? currentDisc.value : BigInt(0)
        setDiscountValue(toDbNumeric(baseDisc + (retailCents - pkgCents)))
      }
      change(nextLines)
      return
    }
    const existing = lines.find((line) => line.itemId === itemId)
    if (existing) return step(existing.key, 1)
    change([...lines, { key: itemId, itemId, quantity: '1', discountKind: 'none', discountValue: '' }])
  }

  function update(key: string, patch: Partial<CartLine>) {
    change(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)))
  }

  /** One more or one fewer. Going below one takes the line off. */
  function step(key: string, by: 1 | -1) {
    const line = lines.find((entry) => entry.key === key)
    if (!line) return
    const next = (Number(line.quantity) || 0) + by
    if (next < 1) change(lines.filter((entry) => entry.key !== key))
    else update(key, { quantity: String(next) })
  }

  function leave() {
    if (touched && !confirmLeave) setConfirmLeave(true)
    else onClose()
  }

  async function submit(issueNow: boolean) {
    if (!customerName.trim()) return setError('Enter the customer name')
    if (!preview) return setError('Tap at least one item to add it')
    if (!preview.ok) return setError(preview.reason)
    setError('')
    await onSubmit(
      {
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim() || undefined,
        customerEmail: customerEmail.trim() || undefined,
        businessType: businessType.trim() || undefined,
        validUntil: validUntil.trim() || undefined,
        discount: quoteDiscount,
        deliveryCharge: delivery.trim(),
        advanceAmount: advance.trim(),
        taxRate,
        notes: notes.trim() || undefined,
        lines: lines.map((line) => ({
          itemId: line.itemId,
          quantity: Number(line.quantity),
          discount: toDiscountPayload(line.discountKind, line.discountValue),
        })),
        issueNow,
      },
      editing?.id ?? null
    )
  }

  const totals = preview?.ok ? preview.value : null
  const zero = BigInt(0)
  const totalUnits = lines.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0)

  return (
    <Page>
      <PageHeader title={editing ? 'Edit draft quotation' : 'New quotation'} sub="Tap an item to add it. Tap again for one more.">
        <Button variant={confirmLeave ? 'danger' : 'secondary'} icon={ArrowLeft} onClick={leave} disabled={busy}>
          {confirmLeave ? 'Discard changes?' : 'Back'}
        </Button>
      </PageHeader>

      <MobileBuilderSummaryBar
        totalUnits={totalUnits}
        totalText={totals ? formatRs(totals.balanceCents) : 'Check amounts'}
        actionLabel="Review quote"
        targetId="quote-summary"
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start xl:grid-cols-[minmax(0,1fr)_400px]">
        <CatalogTilePicker
          id="builder-kind"
          catalog={catalog}
          countOf={countOf}
          onAdd={(item) => add(item.id)}
        />

        <div id="quote-summary" className="scroll-mt-4">
        <Card className="space-y-4 p-4 sm:p-5">
          <div className="grid gap-3">
            <Field label="Customer name">
              <Input value={customerName} onChange={(v) => { setCustomerName(v); setTouched(true) }} placeholder="Mr. Priyantha" />
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Contact number">
                <Input type="tel" value={customerPhone} onChange={setCustomerPhone} placeholder="074 123 4567" />
              </Field>
              <Field label="Business type">
                <Input value={businessType} onChange={setBusinessType} placeholder="Bookshop" />
              </Field>
            </div>
            <button
              type="button"
              aria-expanded={more}
              onClick={() => setMore(!more)}
              className="min-h-[36px] justify-self-start text-xs font-medium text-accent hover:underline"
            >
              {more ? 'Fewer details' : 'Email, valid until, notes'}
            </button>
            {more && (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Email">
                    <Input type="email" value={customerEmail} onChange={setCustomerEmail} placeholder="shop@example.com" />
                  </Field>
                  <Field label="Valid until">
                    <Input type="date" value={validUntil} onChange={setValidUntil} />
                  </Field>
                </div>
                <Field label="Notes">
                  <Input value={notes} onChange={setNotes} placeholder="Printed under the payment details" />
                </Field>
              </>
            )}
          </div>

          <div className="border-t border-border pt-3">
            {lines.length === 0 ? (
              <p className="py-3 text-center text-sm text-muted-foreground">No items yet.</p>
            ) : (
              <ul className="divide-y divide-border">
                {lines.map((line, index) => {
                  const item = itemById.get(line.itemId)
                  const name = item?.name ?? 'Item no longer in the catalog'
                  return (
                    <li key={line.key} className="space-y-2 py-2.5">
                      <div className="flex items-start justify-between gap-3 text-sm">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <ProductThumb name={name} kind={item?.kind} size="xs" hideIfMissing />
                          <span className="min-w-0 font-medium leading-snug">{name}</span>
                        </div>
                        <span className="flex-none font-semibold tabular-nums">
                          {totals ? formatRs(totals.lines[index].netCents) : item ? fmtMoney(item.price) : '—'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button variant="secondary" size="sm" onClick={() => step(line.key, -1)} className="h-10 sm:h-8">
                          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="sr-only">One fewer {name}</span>
                        </Button>
                        <Input
                          value={line.quantity}
                          onChange={(v) => update(line.key, { quantity: v.replace(/\D/g, '') })}
                          ariaLabel={`Quantity of ${name}`}
                          className="h-10! sm:h-8! w-14 text-center tabular-nums"
                        />
                        <Button variant="secondary" size="sm" onClick={() => step(line.key, 1)} className="h-10 sm:h-8">
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="sr-only">One more {name}</span>
                        </Button>
                        <span className="ml-auto" />
                        {line.discountKind === 'none' && (
                          <Button variant="ghost" size="sm" onClick={() => update(line.key, { discountKind: 'fixed' })} className="h-10 sm:h-8">
                            Discount
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" onClick={() => change(lines.filter((entry) => entry.key !== line.key))} className="h-10 sm:h-8">
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="sr-only">Remove {name}</span>
                        </Button>
                      </div>
                      {line.discountKind !== 'none' && (
                        <div className="flex items-center gap-1.5">
                          <Select
                            value={line.discountKind}
                            ariaLabel={`Discount type for ${name}`}
                            onChange={(v) => update(line.key, { discountKind: v as DiscountKind, discountValue: v === 'none' ? '' : line.discountValue })}
                            className="h-10! sm:h-8!"
                          >
                            <option value="fixed">Rs. off</option>
                            <option value="percent">% off</option>
                            <option value="none">No discount</option>
                          </Select>
                          <Input
                            value={line.discountValue}
                            onChange={(v) => update(line.key, { discountValue: v })}
                            ariaLabel={`Discount for ${name}`}
                            placeholder="0"
                            className="h-10! sm:h-8! w-full"
                          />
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-border pt-3 sm:grid-cols-2">
            <Field label="Delivery charge (Rs.)">
              <Input value={delivery} onChange={(v) => { setDelivery(v); setTouched(true) }} placeholder="0" />
            </Field>
            <Field label="Advance payment (Rs.)">
              <Input value={advance} onChange={(v) => { setAdvance(v); setTouched(true) }} placeholder="0" />
            </Field>
            <Field label="Discount type">
              <Select value={discountKind} onChange={(v) => setDiscountKind(v as DiscountKind)}>
                <option value="fixed">Rs. off</option>
                <option value="percent">% off</option>
              </Select>
            </Field>
            <Field label={discountKind === 'percent' ? 'Discount (%)' : 'Discount (Rs.)'}>
              <Input value={discountValue} onChange={(v) => { setDiscountValue(v); setTouched(true) }} placeholder="0" />
            </Field>
          </div>

          {preview && !preview.ok && <p className="text-xs font-medium text-bad">{preview.reason}</p>}
          {totals && (
            <dl className="space-y-1 rounded-2xl bg-surface p-4 text-sm tabular-nums">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Total amount</dt>
                <dd>{formatRs(totals.linesGrossCents + totals.deliveryCents)}</dd>
              </div>
              {totals.lineDiscountsCents + totals.quoteDiscountCents > zero && (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Discount</dt>
                  <dd>-{formatRs(totals.lineDiscountsCents + totals.quoteDiscountCents)}</dd>
                </div>
              )}
              {totals.taxCents > zero && (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Tax ({totals.taxRate}%)</dt>
                  <dd>{formatRs(totals.taxCents)}</dd>
                </div>
              )}
              {totals.advanceCents > zero && (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Advance payment</dt>
                  <dd>-{formatRs(totals.advanceCents)}</dd>
                </div>
              )}
              <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
                <dt>Balance</dt>
                <dd>{formatRs(totals.balanceCents)}</dd>
              </div>
            </dl>
          )}

          {error && (
            <p role="alert" className="text-xs font-medium text-bad">
              {error}
            </p>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => void submit(false)} disabled={busy}>
              {busy ? 'Saving…' : 'Save draft'}
            </Button>
            <Button onClick={() => void submit(true)} disabled={busy}>
              {busy ? 'Saving…' : 'Issue quotation'}
            </Button>
          </div>
        </Card>
        </div>
      </div>
    </Page>
  )
}
