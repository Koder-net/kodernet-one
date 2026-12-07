'use client'

// The quotation screen (QT6): catalog tiles on the left, tapped like a POS, and
// the customer and amounts on the right. Tapping a tile again adds one more.
import { useState } from 'react'
import { ArrowLeft, Minus, Package, Plus, Trash2 } from 'lucide-react'
import { Button, Card, EmptyState, Field, Input, Page, PageHeader, SearchInput, Segmented, Select } from '@/components/ui'
import { fmtMoney } from '@/lib/format.ts'
import { colomboDate } from '@/lib/input.ts'
import { formatRs, fromDbNumeric } from '@/lib/money.ts'
import {
  calculateQuote,
  parseOptionalAmount,
  parseQuoteDiscount,
  type QuoteDiscountInput,
} from '@/lib/sales/quotation.ts'

export interface CatalogItemOption {
  id: string
  code: string
  kind: 'software' | 'hardware'
  name: string
  item_condition: 'new' | 'used' | null
  price: string
}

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

type KindFilter = 'all' | 'software' | 'hardware'

const KIND_LABEL = { software: 'Software', hardware: 'Hardware' } as const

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

function ItemTile({ item, count, onAdd }: { item: CatalogItemOption; count: number; onAdd: () => void }) {
  return (
    <button
      type="button"
      onClick={onAdd}
      aria-label={`Add ${item.name}, ${fmtMoney(item.price)}${count ? `, ${count} added` : ''}`}
      className={`relative flex min-h-[112px] flex-col rounded-2xl bg-card p-3.5 text-left shadow-card ring-inset transition-[transform,box-shadow] duration-150 select-none active:scale-[0.96] ${
        count ? 'ring-2 ring-accent' : 'ring-1 ring-border hover:ring-accent'
      }`}
    >
      <span className="pr-7 text-[13px] font-medium leading-snug">{item.name}</span>
      {item.item_condition === 'used' && <span className="mt-1 text-[11px] font-semibold text-warn">Used</span>}
      <span className="mt-auto pt-2 text-sm font-semibold tabular-nums">{fmtMoney(item.price)}</span>
      {count > 0 && (
        <span className="btn-primary absolute right-2 top-2 grid h-6 min-w-6 place-items-center rounded-full px-1.5 text-xs font-semibold tabular-nums">
          {count}
        </span>
      )}
    </button>
  )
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
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<KindFilter>('all')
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

  const query = search.trim().toLowerCase()
  const shown = catalog.filter(
    (item) => (kind === 'all' || item.kind === kind) && (!query || item.name.toLowerCase().includes(query))
  )

  const countOf = (itemId: string) =>
    lines.reduce((sum, line) => (line.itemId === itemId ? sum + (Number(line.quantity) || 0) : sum), 0)

  function change(next: CartLine[]) {
    setLines(next)
    setTouched(true)
    setError('')
  }

  function add(itemId: string) {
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

  return (
    <Page>
      <PageHeader title={editing ? 'Edit draft quotation' : 'New quotation'} sub="Tap an item to add it. Tap again for one more.">
        <Button variant={confirmLeave ? 'danger' : 'secondary'} icon={ArrowLeft} onClick={leave} disabled={busy}>
          {confirmLeave ? 'Discard changes?' : 'Back'}
        </Button>
      </PageHeader>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <SearchInput value={search} onChange={setSearch} placeholder="Search items…" className="min-w-[220px] flex-1" />
            <Segmented
              id="builder-kind"
              label="Show items"
              value={kind}
              onChange={setKind}
              options={[
                { id: 'all', label: 'All' },
                { id: 'software', label: 'Software' },
                { id: 'hardware', label: 'Hardware' },
              ]}
            />
          </div>

          {catalog.length === 0 ? (
            <EmptyState icon={Package}>The catalog has no items yet. Import prices in Catalog first.</EmptyState>
          ) : shown.length === 0 ? (
            <EmptyState icon={Package}>No items match this search.</EmptyState>
          ) : (
            (['software', 'hardware'] as const).map((group) => {
              const items = shown.filter((item) => item.kind === group)
              if (items.length === 0) return null
              return (
                <section key={group} className="space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{KIND_LABEL[group]}</h2>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2.5">
                    {items.map((item) => (
                      <ItemTile key={item.id} item={item} count={countOf(item.id)} onAdd={() => add(item.id)} />
                    ))}
                  </div>
                </section>
              )
            })
          )}
        </div>

        <Card className="space-y-4 p-4 sm:p-5">
          <div className="grid gap-3">
            <Field label="Customer name">
              <Input value={customerName} onChange={(v) => { setCustomerName(v); setTouched(true) }} placeholder="Mr. Priyantha" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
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
              className="justify-self-start text-xs font-medium text-accent hover:underline"
            >
              {more ? 'Fewer details' : 'Email, valid until, notes'}
            </button>
            {more && (
              <>
                <div className="grid grid-cols-2 gap-3">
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
                        <span className="min-w-0 font-medium leading-snug">{name}</span>
                        <span className="flex-none font-semibold tabular-nums">
                          {totals ? formatRs(totals.lines[index].netCents) : item ? fmtMoney(item.price) : '—'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button variant="secondary" size="sm" onClick={() => step(line.key, -1)}>
                          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="sr-only">One fewer {name}</span>
                        </Button>
                        <Input
                          value={line.quantity}
                          onChange={(v) => update(line.key, { quantity: v.replace(/\D/g, '') })}
                          ariaLabel={`Quantity of ${name}`}
                          className="h-8! w-14 text-center tabular-nums"
                        />
                        <Button variant="secondary" size="sm" onClick={() => step(line.key, 1)}>
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="sr-only">One more {name}</span>
                        </Button>
                        <span className="ml-auto" />
                        {line.discountKind === 'none' && (
                          <Button variant="ghost" size="sm" onClick={() => update(line.key, { discountKind: 'fixed' })}>
                            Discount
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" onClick={() => change(lines.filter((entry) => entry.key !== line.key))}>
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
                            className="h-8!"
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
                            className="h-8! w-full"
                          />
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 border-t border-border pt-3">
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
    </Page>
  )
}
