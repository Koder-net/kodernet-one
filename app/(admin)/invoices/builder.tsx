'use client'

// POS-style invoice builder: catalog tiles on the left, tapped to add or
// increment quantity, and customer/totals/lines on the right.
import { useState } from 'react'
import { ArrowLeft, Minus, Plus, Trash2 } from 'lucide-react'
import { Button, Card, Field, Input, Page, PageHeader } from '@/components/ui'
import {
  CatalogTilePicker,
  MobileBuilderSummaryBar,
  type CatalogItemOption,
} from '@/components/CatalogTilePicker'
import { ProductThumb } from '@/components/ProductThumb'
import { formatRs, parseRupees, type Cents } from '@/lib/money.ts'
import { parseOptionalAmount } from '@/lib/sales/quotation.ts'

export interface InvoiceBuilderPayload {
  customerName: string
  customerPhone?: string
  customerEmail?: string
  businessType?: string
  notes?: string
  deliveryCharge: string
  discount: string
  lines: { description: string; unitPrice: string; quantity: number }[]
}

interface InvoiceCartLine {
  key: string
  itemId: string | null
  kind: 'software' | 'hardware' | 'package' | null
  description: string
  unitPrice: string
  quantity: string
  isCustom: boolean
}

function previewInvoiceTotals(
  lines: InvoiceCartLine[],
  delivery: string,
  discount: string,
):
  | {
      ok: true
      linesGrossCents: Cents
      deliveryCents: Cents
      discountCents: Cents
      totalCents: Cents
      lineTotals: Cents[]
    }
  | { ok: false; reason: string } {
  const deliveryParsed = parseOptionalAmount(delivery, 'Delivery charge')
  if (!deliveryParsed.ok) return deliveryParsed
  const discountParsed = parseOptionalAmount(discount, 'Discount')
  if (!discountParsed.ok) return discountParsed

  let linesGrossCents = BigInt(0)
  const lineTotals: Cents[] = []
  for (const [index, line] of lines.entries()) {
    if (!line.description.trim()) {
      return { ok: false, reason: `Enter a description for line ${index + 1}` }
    }
    const price = parseRupees(line.unitPrice)
    if (!price.ok) return { ok: false, reason: `Line ${index + 1}: ${price.reason}` }
    const qty = Number(line.quantity)
    if (!Number.isInteger(qty) || qty < 1) {
      return { ok: false, reason: `Enter a valid quantity for ${line.description || `line ${index + 1}`}` }
    }
    const lineCents = price.cents * BigInt(qty)
    lineTotals.push(lineCents)
    linesGrossCents += lineCents
  }

  const grossWithDelivery = linesGrossCents + deliveryParsed.value
  if (discountParsed.value > grossWithDelivery) {
    return { ok: false, reason: 'Discount cannot exceed the invoice total' }
  }

  return {
    ok: true,
    linesGrossCents,
    deliveryCents: deliveryParsed.value,
    discountCents: discountParsed.value,
    totalCents: grossWithDelivery - discountParsed.value,
    lineTotals,
  }
}

export function InvoiceBuilder({
  catalog,
  busy,
  onClose,
  onSubmit,
}: {
  catalog: CatalogItemOption[]
  busy: boolean
  onClose: () => void
  onSubmit: (payload: InvoiceBuilderPayload) => Promise<void>
}) {
  const [lines, setLines] = useState<InvoiceCartLine[]>([])
  const [nextCustomKey, setNextCustomKey] = useState(1)
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [businessType, setBusinessType] = useState('')
  const [customerEmail, setCustomerEmail] = useState('')
  const [notes, setNotes] = useState('')
  const [delivery, setDelivery] = useState('')
  const [discount, setDiscount] = useState('')
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const [touched, setTouched] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false)

  const preview = lines.length > 0 ? previewInvoiceTotals(lines, delivery, discount) : null

  const countOf = (itemId: string): number =>
    lines.reduce((sum, line) => (line.itemId === itemId ? sum + (Number(line.quantity) || 0) : sum), 0)

  function change(next: InvoiceCartLine[]) {
    setLines(next)
    setTouched(true)
    setConfirmLeave(false)
    setError('')
  }

  function addCatalogItem(item: CatalogItemOption) {
    const existing = lines.find((line) => line.itemId === item.id)
    if (existing) {
      step(existing.key, 1)
      return
    }
    const description = item.item_condition ? `${item.name} (${item.item_condition})` : item.name
    change([
      ...lines,
      {
        key: `cat-${item.id}`,
        itemId: item.id,
        kind: item.kind,
        description,
        unitPrice: item.price,
        quantity: '1',
        isCustom: false,
      },
    ])
  }

  function addCustomLine() {
    change([
      ...lines,
      {
        key: `custom-${nextCustomKey}`,
        itemId: null,
        kind: null,
        description: '',
        unitPrice: '',
        quantity: '1',
        isCustom: true,
      },
    ])
    setNextCustomKey((n) => n + 1)
  }

  function update(key: string, patch: Partial<InvoiceCartLine>) {
    change(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)))
  }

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

  async function submit() {
    if (!customerName.trim()) {
      setError('Enter the customer name')
      return
    }
    if (!preview) {
      setError('Tap at least one item to add it')
      return
    }
    if (!preview.ok) {
      setError(preview.reason)
      return
    }
    setError('')
    await onSubmit({
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim() || undefined,
      customerEmail: customerEmail.trim() || undefined,
      businessType: businessType.trim() || undefined,
      notes: notes.trim() || undefined,
      deliveryCharge: delivery.trim(),
      discount: discount.trim(),
      lines: lines.map((line) => ({
        description: line.description.trim(),
        unitPrice: line.unitPrice.trim(),
        quantity: Number(line.quantity),
      })),
    })
  }

  const totals = preview?.ok ? preview : null
  const zero = BigInt(0)
  const totalUnits = lines.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0)

  return (
    <Page>
      <PageHeader
        title="New invoice"
        sub="Tap an item to add it. Tap again for one more. Invoices cannot be edited once issued."
      >
        <Button variant={confirmLeave ? 'danger' : 'secondary'} icon={ArrowLeft} onClick={leave} disabled={busy}>
          {confirmLeave ? 'Discard changes?' : 'Back'}
        </Button>
      </PageHeader>

      <MobileBuilderSummaryBar
        totalUnits={totalUnits}
        totalText={totals ? formatRs(totals.totalCents) : 'Check amounts'}
        actionLabel="Review invoice"
        targetId="invoice-summary"
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start xl:grid-cols-[minmax(0,1fr)_400px]">
        <CatalogTilePicker
          id="invoice-builder-kind"
          catalog={catalog}
          countOf={countOf}
          onAdd={addCatalogItem}
        />

        <div id="invoice-summary" className="scroll-mt-4">
          <Card className="space-y-4 p-4 sm:p-5">
            <div className="grid gap-3">
              <Field label="Customer name">
                <Input
                  value={customerName}
                  onChange={(v) => {
                    setCustomerName(v)
                    setTouched(true)
                  }}
                  placeholder="City Mart (Pvt) Ltd"
                />
              </Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Contact number">
                  <Input
                    type="tel"
                    value={customerPhone}
                    onChange={(v) => {
                      setCustomerPhone(v)
                      setTouched(true)
                    }}
                    placeholder="074 123 4567"
                  />
                </Field>
                <Field label="Business type">
                  <Input
                    value={businessType}
                    onChange={(v) => {
                      setBusinessType(v)
                      setTouched(true)
                    }}
                    placeholder="Bookshop"
                  />
                </Field>
              </div>
              <button
                type="button"
                aria-expanded={more}
                onClick={() => setMore(!more)}
                className="min-h-[36px] justify-self-start text-xs font-medium text-accent hover:underline"
              >
                {more ? 'Fewer details' : 'Email, notes'}
              </button>
              {more && (
                <>
                  <Field label="Email">
                    <Input
                      type="email"
                      value={customerEmail}
                      onChange={(v) => {
                        setCustomerEmail(v)
                        setTouched(true)
                      }}
                      placeholder="shop@example.com"
                    />
                  </Field>
                  <Field label="Notes">
                    <Input
                      value={notes}
                      onChange={(v) => {
                        setNotes(v)
                        setTouched(true)
                      }}
                      placeholder="Printed under the payment details"
                    />
                  </Field>
                </>
              )}
            </div>

            <div className="border-t border-border pt-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  Invoice lines ({lines.length})
                </span>
                <Button size="sm" variant="ghost" icon={Plus} onClick={addCustomLine} className="h-9 px-2.5">
                  Custom item
                </Button>
              </div>

              {lines.length === 0 ? (
                <p className="py-3 text-center text-sm text-muted-foreground">No items yet.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {lines.map((line, index) => {
                    const lineCents = totals?.lineTotals[index]
                    return (
                      <li key={line.key} className="space-y-2 py-2.5">
                        <div className="flex items-start justify-between gap-3 text-sm">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <ProductThumb name={line.description} kind={line.kind} size="xs" hideIfMissing />
                            <span className="min-w-0 font-medium leading-snug">
                              {line.description.trim() || 'Custom item'}
                            </span>
                          </div>
                          <span className="flex-none font-semibold tabular-nums">
                            {lineCents !== undefined ? formatRs(lineCents) : '—'}
                          </span>
                        </div>

                        {line.isCustom && (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <Input
                              value={line.description}
                              onChange={(v) => update(line.key, { description: v })}
                              ariaLabel={`Description for line ${index + 1}`}
                              placeholder="Item description"
                              className="h-10! sm:h-8!"
                            />
                            <Input
                              value={line.unitPrice}
                              onChange={(v) => update(line.key, { unitPrice: v })}
                              ariaLabel={`Unit price for line ${index + 1}`}
                              placeholder="Unit price (Rs.)"
                              className="h-10! sm:h-8!"
                            />
                          </div>
                        )}

                        <div className="flex items-center gap-1.5">
                          <Button variant="secondary" size="sm" onClick={() => step(line.key, -1)} className="h-10 sm:h-8">
                            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="sr-only">One fewer {line.description || 'item'}</span>
                          </Button>
                          <Input
                            value={line.quantity}
                            onChange={(v) => update(line.key, { quantity: v.replace(/\D/g, '') })}
                            ariaLabel={`Quantity of ${line.description || `line ${index + 1}`}`}
                            className="h-10! sm:h-8! w-14 text-center tabular-nums"
                          />
                          <Button variant="secondary" size="sm" onClick={() => step(line.key, 1)} className="h-10 sm:h-8">
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="sr-only">One more {line.description || 'item'}</span>
                          </Button>
                          <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                            {!line.isCustom && line.unitPrice ? `@ Rs. ${line.unitPrice}` : ''}
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => change(lines.filter((entry) => entry.key !== line.key))}
                            className="h-10 sm:h-8"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="sr-only">Remove {line.description || 'item'}</span>
                          </Button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 border-t border-border pt-3 sm:grid-cols-2">
              <Field label="Delivery charge (Rs.)">
                <Input
                  value={delivery}
                  onChange={(v) => {
                    setDelivery(v)
                    setTouched(true)
                  }}
                  placeholder="0"
                />
              </Field>
              <Field label="Discount (Rs.)">
                <Input
                  value={discount}
                  onChange={(v) => {
                    setDiscount(v)
                    setTouched(true)
                  }}
                  placeholder="0"
                />
              </Field>
            </div>

            {preview && !preview.ok && <p className="text-xs font-medium text-bad">{preview.reason}</p>}
            {totals && (
              <dl className="space-y-1 rounded-2xl bg-surface p-4 text-sm tabular-nums">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Items total</dt>
                  <dd>{formatRs(totals.linesGrossCents)}</dd>
                </div>
                {totals.deliveryCents > zero && (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Delivery</dt>
                    <dd>{formatRs(totals.deliveryCents)}</dd>
                  </div>
                )}
                {totals.discountCents > zero && (
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Discount</dt>
                    <dd>-{formatRs(totals.discountCents)}</dd>
                  </div>
                )}
                <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
                  <dt>Invoice total (no tax)</dt>
                  <dd>{formatRs(totals.totalCents)}</dd>
                </div>
              </dl>
            )}

            {error && (
              <p role="alert" className="text-xs font-medium text-bad">
                {error}
              </p>
            )}

            <Button className="w-full" onClick={() => void submit()} disabled={busy}>
              {busy ? 'Issuing…' : 'Issue invoice'}
            </Button>
          </Card>
        </div>
      </div>
    </Page>
  )
}
