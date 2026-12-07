'use client'

// POS-style purchase order builder: hardware tiles on the left, tapped to add or
// increment quantity, and supplier/order/cost lines on the right.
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
import { formatRs, parseRupees, type Cents } from '@/lib/money.ts'

export interface SupplierOption {
  id: string
  name: string
}

export interface PurchaseOrderPayload {
  supplierId: string
  orderedOn: string
  notes?: string
  lines: { itemId: string; orderedQty: number; unitCost: string }[]
}

interface PoCartLine {
  key: string
  itemId: string
  orderedQty: string
  unitCost: string
}

function previewPoTotals(
  itemById: Map<string, CatalogItemOption>,
  lines: PoCartLine[],
):
  | { ok: true; totalUnits: number; totalCostCents: Cents; lineTotals: (Cents | null)[] }
  | { ok: false; reason: string } {
  let totalUnits = 0
  let totalCostCents = BigInt(0)
  const lineTotals: (Cents | null)[] = []

  for (const [index, line] of lines.entries()) {
    const item = itemById.get(line.itemId)
    const label = item?.name ?? `line ${index + 1}`
    const qty = Number(line.orderedQty)
    if (!Number.isInteger(qty) || qty < 1) {
      return { ok: false, reason: `Enter a valid quantity for ${label}` }
    }
    totalUnits += qty
    if (!line.unitCost.trim()) {
      return { ok: false, reason: `Enter the supplier unit cost for ${label}` }
    }
    const cost = parseRupees(line.unitCost)
    if (!cost.ok) return { ok: false, reason: `${label}: ${cost.reason}` }
    const lineCents = cost.cents * BigInt(qty)
    lineTotals.push(lineCents)
    totalCostCents += lineCents
  }

  return { ok: true, totalUnits, totalCostCents, lineTotals }
}

export function PurchaseOrderBuilder({
  suppliers,
  hardwareItems,
  busy,
  onClose,
  onSubmit,
}: {
  suppliers: SupplierOption[]
  hardwareItems: CatalogItemOption[]
  busy: boolean
  onClose: () => void
  onSubmit: (payload: PurchaseOrderPayload) => Promise<void>
}) {
  const itemById = new Map(hardwareItems.map((item) => [item.id, item]))

  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? '')
  const [orderedOn, setOrderedOn] = useState(() => colomboDate(new Date()))
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<PoCartLine[]>([])
  const [error, setError] = useState('')
  const [touched, setTouched] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false)

  const preview = lines.length > 0 ? previewPoTotals(itemById, lines) : null
  const totals = preview?.ok ? preview : null
  const totalUnits = lines.reduce((sum, line) => sum + (Number(line.orderedQty) || 0), 0)

  const countOf = (itemId: string): number =>
    lines.reduce((sum, line) => (line.itemId === itemId ? sum + (Number(line.orderedQty) || 0) : sum), 0)

  function change(next: PoCartLine[]) {
    setLines(next)
    setTouched(true)
    setConfirmLeave(false)
    setError('')
  }

  function addItem(item: CatalogItemOption) {
    const existing = lines.find((line) => line.itemId === item.id)
    if (existing) {
      step(existing.key, 1)
      return
    }
    change([...lines, { key: item.id, itemId: item.id, orderedQty: '1', unitCost: '' }])
  }

  function update(key: string, patch: Partial<PoCartLine>) {
    change(lines.map((line) => (line.key === key ? { ...line, ...patch } : line)))
  }

  function step(key: string, by: 1 | -1) {
    const line = lines.find((entry) => entry.key === key)
    if (!line) return
    const next = (Number(line.orderedQty) || 0) + by
    if (next < 1) change(lines.filter((entry) => entry.key !== key))
    else update(key, { orderedQty: String(next) })
  }

  function leave() {
    if (touched && !confirmLeave) setConfirmLeave(true)
    else onClose()
  }

  async function submit() {
    if (!supplierId) {
      setError('Select a supplier')
      return
    }
    if (!preview) {
      setError('Tap at least one hardware item to add it')
      return
    }
    if (!preview.ok) {
      setError(preview.reason)
      return
    }
    setError('')
    await onSubmit({
      supplierId,
      orderedOn,
      notes: notes.trim() || undefined,
      lines: lines.map((line) => ({
        itemId: line.itemId,
        orderedQty: Number(line.orderedQty),
        unitCost: line.unitCost.trim(),
      })),
    })
  }

  return (
    <Page>
      <PageHeader
        title="New purchase order"
        sub="Tap hardware items to add them. Tap again for one more, then enter supplier unit costs."
      >
        <Button variant={confirmLeave ? 'danger' : 'secondary'} icon={ArrowLeft} onClick={leave} disabled={busy}>
          {confirmLeave ? 'Discard changes?' : 'Back'}
        </Button>
      </PageHeader>

      <MobileBuilderSummaryBar
        totalUnits={totalUnits}
        totalText={totals ? formatRs(totals.totalCostCents) : 'Enter unit costs'}
        actionLabel="Review PO"
        targetId="po-summary"
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start xl:grid-cols-[minmax(0,1fr)_400px]">
        <CatalogTilePicker
          id="po-builder-kind"
          catalog={hardwareItems}
          countOf={countOf}
          onAdd={addItem}
          showKindFilter={false}
          emptyMessage="No hardware items in the catalog yet. Import prices in Catalog first."
        />

        <div id="po-summary" className="scroll-mt-4">
          <Card className="space-y-4 p-4 sm:p-5">
            <div className="grid gap-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Supplier">
                  <Select
                    value={supplierId}
                    onChange={(v) => {
                      setSupplierId(v)
                      setTouched(true)
                    }}
                  >
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Order date (Sri Lanka)">
                  <Input
                    type="date"
                    value={orderedOn}
                    onChange={(v) => {
                      setOrderedOn(v)
                      setTouched(true)
                    }}
                  />
                </Field>
              </div>
              <Field label="Notes (optional)">
                <Input
                  value={notes}
                  onChange={(v) => {
                    setNotes(v)
                    setTouched(true)
                  }}
                  placeholder="Supplier ref or delivery note"
                />
              </Field>
            </div>

            <div className="border-t border-border pt-3">
              {lines.length === 0 ? (
                <p className="py-3 text-center text-sm text-muted-foreground">No hardware items selected yet.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {lines.map((line) => {
                    const item = itemById.get(line.itemId)
                    const name = item?.name ?? 'Hardware item'
                    const fullName = item?.item_condition ? `${name} (${item.item_condition})` : name
                    const qty = Number(line.orderedQty)
                    const cost = parseRupees(line.unitCost)
                    const lineCents = cost.ok && Number.isInteger(qty) && qty > 0 ? cost.cents * BigInt(qty) : null
                    return (
                      <li key={line.key} className="space-y-2.5 py-2.5">
                        <div className="flex items-start justify-between gap-3 text-sm">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <ProductThumb name={name} kind="hardware" size="xs" />
                            <div className="min-w-0">
                              <p className="font-medium leading-snug text-foreground">{fullName}</p>
                              {item && (
                                <p className="text-[11px] tabular-nums text-muted-foreground">
                                  Sell {fmtMoney(item.price)}
                                </p>
                              )}
                            </div>
                          </div>
                          <span className="flex-none font-semibold tabular-nums">
                            {lineCents !== null ? formatRs(lineCents) : '—'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button variant="secondary" size="sm" onClick={() => step(line.key, -1)} className="h-10 sm:h-8">
                            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="sr-only">One fewer {name}</span>
                          </Button>
                          <Input
                            value={line.orderedQty}
                            onChange={(v) => update(line.key, { orderedQty: v.replace(/\D/g, '') })}
                            ariaLabel={`Quantity of ${name}`}
                            className="h-10! sm:h-8! w-14 text-center tabular-nums"
                          />
                          <Button variant="secondary" size="sm" onClick={() => step(line.key, 1)} className="h-10 sm:h-8">
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="sr-only">One more {name}</span>
                          </Button>
                          <Input
                            value={line.unitCost}
                            onChange={(v) => update(line.key, { unitCost: v })}
                            ariaLabel={`Unit cost for ${name}`}
                            placeholder="Unit cost (Rs.)"
                            className="h-10! sm:h-8! min-w-[120px] flex-1"
                          />
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => change(lines.filter((entry) => entry.key !== line.key))}
                            className="h-10 sm:h-8"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="sr-only">Remove {name}</span>
                          </Button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>

            {preview && !preview.ok && <p className="text-xs font-medium text-bad">{preview.reason}</p>}
            {totals && (
              <dl className="space-y-1 rounded-2xl bg-surface p-4 text-sm tabular-nums">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Total units</dt>
                  <dd>{totals.totalUnits}</dd>
                </div>
                <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
                  <dt>Order total</dt>
                  <dd>{formatRs(totals.totalCostCents)}</dd>
                </div>
              </dl>
            )}

            {error && (
              <p role="alert" className="text-xs font-medium text-bad">
                {error}
              </p>
            )}

            <Button className="w-full" onClick={() => void submit()} disabled={busy || !supplierId || hardwareItems.length === 0}>
              {busy ? 'Creating…' : 'Create PO'}
            </Button>
          </Card>
        </div>
      </div>
    </Page>
  )
}
