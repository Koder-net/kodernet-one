'use client'

import { useMemo, useState } from 'react'
import { usePolling } from '@/components/hooks'
import { CheckCircle2, Clock3, Layers, Package, PackageCheck, Plus, Trash2 } from 'lucide-react'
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
import type { PoStatus } from '@/lib/hardware/purchase-order.ts'
import { ProductThumb } from '@/components/ProductThumb'

interface SupplierOption {
  id: string
  name: string
}

interface CatalogItemOption {
  id: string
  code: string
  kind: 'software' | 'hardware'
  name: string
  item_condition: 'new' | 'used' | null
  price: string
}

interface PurchaseOrderRow {
  id: string
  supplierId: string
  supplierName: string
  status: PoStatus
  orderedOn: string
  notes: string | null
  lineCount: number
  orderedUnits: number
  receivedUnits: number
  totalCost: string
  createdBy: string
  createdAt: string
  updatedAt: string
}

interface PurchaseOrderLineRow {
  id: string
  lineNo: number
  itemId: string
  itemName: string
  itemCondition: string | null
  orderedQty: number
  receivedQty: number
  unitCost: string
  lineTotal: string
}

interface GoodsReceiptRow {
  id: string
  receivedOn: string
  reference: string | null
  receivedBy: string
  createdAt: string
  items: {
    id: string
    poLineId: string
    itemId: string
    itemName: string
    qty: number
    remainingQty: number
    unitCost: string
  }[]
}

interface PurchaseOrderDetailResponse {
  purchaseOrder: PurchaseOrderRow
  lines: PurchaseOrderLineRow[]
  receipts: GoodsReceiptRow[]
}

interface HardwareStockSummaryRow {
  itemId: string
  code: string
  name: string
  itemCondition: string | null
  sellingPrice: string
  onHandQty: number
  fifoValue: string
  activeBatches: number
}

interface StockMovementRow {
  id: string
  itemId: string
  itemName: string
  itemCondition: string | null
  kind: 'receipt' | 'sale' | 'adjustment_out'
  qtyDelta: number
  unitCost: string
  totalCost: string
  referenceType: string
  referenceId: string | null
  notes: string | null
  movedOn: string
  createdAt: string
}

const PO_BADGE: Record<PoStatus, { label: string; style: string }> = {
  open: { label: 'Open', style: 'bg-accent/15 text-accent ring-1 ring-inset ring-accent/30' },
  partial: { label: 'Partial', style: 'bg-warn/15 text-warn ring-1 ring-inset ring-warn/30' },
  received: { label: 'Received', style: 'bg-good/15 text-good ring-1 ring-inset ring-good/30' },
  cancelled: { label: 'Cancelled', style: 'bg-surface-2 text-muted-foreground ring-1 ring-inset ring-border' },
}

interface PoDraftLine {
  key: number
  itemId: string
  orderedQty: string
  unitCost: string
}

function CreatePoModal({
  suppliers,
  hardwareItems,
  onClose,
  onCreated,
}: {
  suppliers: SupplierOption[]
  hardwareItems: CatalogItemOption[]
  onClose: () => void
  onCreated: () => void
}) {
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? '')
  const [orderedOn, setOrderedOn] = useState(colomboDate(new Date()))
  const [notes, setNotes] = useState('')
  const [nextKey, setNextKey] = useState(10)
  const [lines, setLines] = useState<PoDraftLine[]>([
    { key: 1, itemId: hardwareItems[0]?.id ?? '', orderedQty: '1', unitCost: '' },
  ])
  const [busy, setBusy] = useState(false)
  const [errMsg, setErrMsg] = useState('')

  function addLine() {
    setLines((prev) => [...prev, { key: nextKey, itemId: hardwareItems[0]?.id ?? '', orderedQty: '1', unitCost: '' }])
    setNextKey((k) => k + 1)
  }

  function updateLine(key: number, patch: Partial<PoDraftLine>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  }

  async function submitPo() {
    setBusy(true)
    setErrMsg('')
    try {
      const payloadLines = lines.map((l) => ({
        itemId: l.itemId,
        orderedQty: Number.parseInt(l.orderedQty, 10),
        unitCost: l.unitCost,
      }))
      await adminFetch('/api/admin/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({ supplierId, orderedOn, notes: notes.trim() || undefined, lines: payloadLines }),
      })
      onCreated()
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Failed to create purchase order')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="New purchase order" width="max-w-2xl">
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Supplier">
            <Select value={supplierId} onChange={setSupplierId}>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Order date (Sri Lanka)">
            <Input type="date" value={orderedOn} onChange={setOrderedOn} />
          </Field>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Hardware items</p>
            <Button size="sm" variant="secondary" icon={Plus} onClick={addLine} disabled={hardwareItems.length === 0}>
              Add line
            </Button>
          </div>
          {lines.map((line) => {
            const selectedItem = hardwareItems.find((item) => item.id === line.itemId)
            return (
              <div key={line.key} className="grid gap-2.5 rounded-2xl bg-surface p-3 sm:grid-cols-12 sm:items-end">
                <div className="sm:col-span-6">
                  <div className="flex items-end gap-2.5">
                    {selectedItem && <ProductThumb name={selectedItem.name} kind="hardware" size="sm" />}
                    <Field label="Item" className="min-w-0 flex-1">
                      <Select value={line.itemId} onChange={(v) => updateLine(line.key, { itemId: v })}>
                        {hardwareItems.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.item_condition ? `${item.name} (${item.item_condition})` : item.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:contents">
                  <div className="sm:col-span-2">
                    <Field label="Qty">
                      <Input
                        type="number"
                        min={1}
                        max={100000}
                        value={line.orderedQty}
                        onChange={(v) => updateLine(line.key, { orderedQty: v })}
                      />
                    </Field>
                  </div>
                  <div className="sm:col-span-3">
                    <Field label="Unit cost (Rs.)">
                      <Input
                        value={line.unitCost}
                        onChange={(v) => updateLine(line.key, { unitCost: v })}
                        placeholder="9,500.00"
                      />
                    </Field>
                  </div>
                </div>
                <div className="flex justify-end sm:col-span-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={Trash2}
                    disabled={lines.length === 1}
                    onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
                  >
                    <span className="sr-only">Remove line</span>
                  </Button>
                </div>
              </div>
            )
          })}
        </div>

        <Field label="Notes (optional)">
          <Input value={notes} onChange={setNotes} placeholder="Supplier ref or delivery note" />
        </Field>

        {errMsg && (
          <p role="alert" className="text-xs font-medium text-bad">
            {errMsg}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void submitPo()} disabled={busy || !supplierId || hardwareItems.length === 0}>
            {busy ? 'Creating…' : 'Create PO'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function PoDetailAndReceiveModal({
  poId,
  onClose,
  onChanged,
}: {
  poId: string
  onClose: () => void
  onChanged: (msg: string) => void
}) {
  const { data, loading, error, reload } = usePolling<PurchaseOrderDetailResponse>(
    `/api/admin/purchase-orders/${encodeURIComponent(poId)}`
  )
  const [receivingOn, setReceivingOn] = useState(colomboDate(new Date()))
  const [reference, setReference] = useState('')
  const [qtyByLine, setQtyByLine] = useState<Record<string, string>>({})
  const [costByLine, setCostByLine] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [errMsg, setErrMsg] = useState('')

  const po = data?.purchaseOrder
  const lines = data?.lines ?? []
  const receipts = data?.receipts ?? []
  const openLines = lines.filter((l) => l.orderedQty > l.receivedQty)

  async function submitReceipt() {
    if (!po) return
    setBusy(true)
    setErrMsg('')
    try {
      const items = openLines
        .map((l) => {
          const remaining = l.orderedQty - l.receivedQty
          const rawQty = qtyByLine[l.id] !== undefined ? qtyByLine[l.id] : String(remaining)
          const qty = Number.parseInt(rawQty, 10)
          const unitCost = costByLine[l.id]?.trim()
          return { poLineId: l.id, qty, unitCost: unitCost || undefined }
        })
        .filter((entry) => Number.isInteger(entry.qty) && entry.qty > 0)

      if (items.length === 0) {
        setErrMsg('Enter at least 1 quantity to receive')
        return
      }

      await adminFetch(`/api/admin/purchase-orders/${encodeURIComponent(po.id)}/receive`, {
        method: 'POST',
        body: JSON.stringify({ receivedOn: receivingOn, reference: reference.trim() || undefined, items }),
      })
      onChanged('Goods receipt recorded and FIFO batch added to stock')
      reload()
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Failed to record receipt')
    } finally {
      setBusy(false)
    }
  }

  async function cancelPo() {
    if (!po) return
    setBusy(true)
    setErrMsg('')
    try {
      await adminFetch(`/api/admin/purchase-orders/${encodeURIComponent(po.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'cancel' }),
      })
      onChanged('Purchase order cancelled')
      reload()
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Failed to cancel PO')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="Purchase order details" width="max-w-3xl">
      {loading && !po ? (
        <RowsLoading rows={5} />
      ) : error && !po ? (
        <ErrorState message={error} onRetry={reload} />
      ) : po ? (
        <div className="space-y-5 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl bg-surface p-4">
            <div>
              <p className="text-xs text-muted-foreground">Supplier</p>
              <p className="text-base font-semibold text-foreground">{po.supplierName}</p>
              <p className="mt-1 text-xs text-muted-foreground">Ordered {fmtDate(po.orderedOn)}</p>
              {po.notes && <p className="mt-1 text-xs text-muted-foreground">{po.notes}</p>}
            </div>
            <div className="text-right">
              <Badge className={PO_BADGE[po.status].style}>{PO_BADGE[po.status].label}</Badge>
              <p className="mt-2 text-xs text-muted-foreground">Order Total</p>
              <p className="text-lg font-semibold tabular-nums text-foreground">{fmtMoney(po.totalCost)}</p>
            </div>
          </div>

          <div className="space-y-2 sm:hidden">
            {lines.map((l) => (
              <div key={l.id} className="flex items-center gap-3 rounded-2xl bg-surface p-3">
                <ProductThumb name={l.itemName} kind="hardware" size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="font-medium leading-snug text-foreground">
                    {l.itemCondition ? `${l.itemName} (${l.itemCondition})` : l.itemName}
                  </p>
                  <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                    Rec {l.receivedQty} / {l.orderedQty} · {fmtMoney(l.unitCost)}
                  </p>
                </div>
                <span className="flex-none font-semibold tabular-nums text-foreground">{fmtMoney(l.lineTotal)}</span>
              </div>
            ))}
          </div>

          <div className={`hidden sm:block overflow-hidden rounded-2xl border border-border ${tableCls.wrap}`}>
            <table className={tableCls.table}>
              <thead className={tableCls.head}>
                <tr>
                  <th className={tableCls.th}>Item</th>
                  <th className={`${tableCls.th} text-right`}>Ordered</th>
                  <th className={`${tableCls.th} text-right`}>Received</th>
                  <th className={`${tableCls.th} text-right`}>PO Unit cost</th>
                  <th className={`${tableCls.th} text-right`}>Line total</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id} className={tableCls.row}>
                    <td className="px-4 py-3 text-foreground">
                      <div className="flex items-center gap-3">
                        <ProductThumb name={l.itemName} kind="hardware" size="xs" />
                        <span className="min-w-0">
                          {l.itemCondition ? `${l.itemName} (${l.itemCondition})` : l.itemName}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{l.orderedQty}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-muted-foreground">{l.receivedQty}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{fmtMoney(l.unitCost)}</td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums">{fmtMoney(l.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {po.status !== 'cancelled' && openLines.length > 0 && (
            <div className="space-y-3 rounded-2xl border border-border p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Record goods receipt (creates FIFO cost batch)
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Received date">
                  <Input type="date" value={receivingOn} onChange={setReceivingOn} />
                </Field>
                <Field label="GRN / Supplier invoice ref (optional)">
                  <Input value={reference} onChange={setReference} placeholder="INV-8821" />
                </Field>
              </div>
              <div className="space-y-2">
                {openLines.map((l) => {
                  const remaining = l.orderedQty - l.receivedQty
                  return (
                    <div key={l.id} className="grid gap-2 rounded-xl bg-surface p-3 sm:grid-cols-12 sm:items-end">
                      <div className="flex items-center gap-3 sm:col-span-6 text-xs">
                        <ProductThumb name={l.itemName} kind="hardware" size="xs" />
                        <div className="min-w-0">
                          <p className="font-medium text-foreground">{l.itemName}</p>
                          <p className="text-muted-foreground">{remaining} remaining of {l.orderedQty}</p>
                        </div>
                      </div>
                      <div className="sm:col-span-3">
                        <Field label="Receive qty">
                          <Input
                            type="number"
                            min={0}
                            max={remaining}
                            value={qtyByLine[l.id] ?? String(remaining)}
                            onChange={(v) => setQtyByLine((prev) => ({ ...prev, [l.id]: v }))}
                          />
                        </Field>
                      </div>
                      <div className="sm:col-span-3">
                        <Field label="Actual unit cost">
                          <Input
                            value={costByLine[l.id] ?? l.unitCost}
                            onChange={(v) => setCostByLine((prev) => ({ ...prev, [l.id]: v }))}
                          />
                        </Field>
                      </div>
                    </div>
                  )
                })}
              </div>
              {errMsg && <p className="text-xs font-medium text-bad">{errMsg}</p>}
              <div className="flex justify-end gap-2">
                {po.status === 'open' && (
                  <Button variant="danger" onClick={() => void cancelPo()} disabled={busy}>
                    Cancel PO
                  </Button>
                )}
                <Button icon={PackageCheck} onClick={() => void submitReceipt()} disabled={busy}>
                  {busy ? 'Recording…' : 'Receive goods'}
                </Button>
              </div>
            </div>
          )}

          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Goods receipts ({receipts.length})
            </p>
            {receipts.length === 0 ? (
              <p className="text-xs text-muted-foreground">No goods received yet.</p>
            ) : (
              <div className="space-y-2">
                {receipts.map((r) => (
                  <div key={r.id} className="rounded-2xl bg-surface p-3 text-xs">
                    <div className="flex justify-between font-medium text-foreground">
                      <span>Received {fmtDate(r.receivedOn)}{r.reference ? ` · Ref ${r.reference}` : ''}</span>
                      <span className="text-muted-foreground">{fmtColombo(r.createdAt)}</span>
                    </div>
                    <ul className="mt-2 space-y-1.5 text-muted-foreground">
                      {r.items.map((item) => (
                        <li key={item.id} className="flex items-center gap-2">
                          <ProductThumb name={item.itemName} kind="hardware" size="xs" />
                          <span>
                            {item.itemName}: +{item.qty} @ {fmtMoney(item.unitCost)} ({item.remainingQty} remaining in batch)
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  )
}

function StockIssueModal({
  stockSummary,
  onClose,
  onIssued,
}: {
  stockSummary: HardwareStockSummaryRow[]
  onClose: () => void
  onIssued: (msg: string) => void
}) {
  const available = stockSummary.filter((s) => s.onHandQty > 0)
  const [itemId, setItemId] = useState(available[0]?.itemId ?? stockSummary[0]?.itemId ?? '')
  const [kind, setKind] = useState<'sale' | 'adjustment_out'>('sale')
  const [quantity, setQuantity] = useState('1')
  const [movedOn, setMovedOn] = useState(colomboDate(new Date()))
  const [referenceId, setReferenceId] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [errMsg, setErrMsg] = useState('')

  async function submitIssue() {
    setBusy(true)
    setErrMsg('')
    try {
      const res = await adminFetch<{ totalCost: string }>('/api/admin/stock', {
        method: 'POST',
        body: JSON.stringify({
          itemId,
          kind,
          quantity: Number.parseInt(quantity, 10),
          movedOn,
          referenceId: referenceId.trim() || undefined,
          notes: notes.trim() || undefined,
        }),
      })
      onIssued(`Stock ${kind === 'sale' ? 'sale' : 'write-off'} recorded · FIFO cost ${fmtMoney(res.totalCost)}`)
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Failed to record stock movement')
    } finally {
      setBusy(false)
    }
  }

  const selectedStock = stockSummary.find((s) => s.itemId === itemId) ?? null

  return (
    <Modal open onClose={onClose} title="Issue or adjust stock (FIFO)" width="max-w-lg">
      <div className="space-y-4">
        <div className="flex items-end gap-3">
          {selectedStock && <ProductThumb name={selectedStock.name} kind="hardware" size="md" />}
          <Field label="Hardware item" className="min-w-0 flex-1">
            <Select value={itemId} onChange={setItemId}>
              {stockSummary.map((s) => (
                <option key={s.itemId} value={s.itemId}>
                  {s.itemCondition ? `${s.name} (${s.itemCondition})` : s.name} — {s.onHandQty} in stock
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Movement type">
            <Select value={kind} onChange={(v) => setKind(v as 'sale' | 'adjustment_out')}>
              <option value="sale">Sale</option>
              <option value="adjustment_out">Adjustment out</option>
            </Select>
          </Field>
          <Field label="Quantity">
            <Input type="number" min={1} max={100000} value={quantity} onChange={setQuantity} />
          </Field>
          <Field label="Date">
            <Input type="date" value={movedOn} onChange={setMovedOn} />
          </Field>
        </div>
        <Field label="Invoice / Reference ID (optional)">
          <Input value={referenceId} onChange={setReferenceId} placeholder="KN-2026-0001" />
        </Field>
        <Field label="Notes (optional)">
          <Input value={notes} onChange={setNotes} placeholder="Delivered with POS setup" />
        </Field>
        {errMsg && (
          <p role="alert" className="text-xs font-medium text-bad">
            {errMsg}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void submitIssue()} disabled={busy || !itemId}>
            {busy ? 'Recording…' : 'Record movement'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

export default function PurchasesPage() {
  const poRes = usePolling<{ purchaseOrders: PurchaseOrderRow[]; stockSummary: HardwareStockSummaryRow[] }>(
    '/api/admin/purchase-orders'
  )
  const stockRes = usePolling<{ movements: StockMovementRow[] }>('/api/admin/stock')
  const supRes = usePolling<{ suppliers: SupplierOption[] }>('/api/admin/suppliers')
  const catRes = usePolling<{ items: CatalogItemOption[] }>('/api/admin/catalog')

  const [filter, setFilter] = useState<'all' | PoStatus>('all')
  const [search, setSearch] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [issueOpen, setIssueOpen] = useState(false)
  const [selectedPoId, setSelectedPoId] = useState<string | null>(null)
  const [toast, say] = useToast()

  const purchaseOrders = useMemo(() => poRes.data?.purchaseOrders ?? [], [poRes.data])
  const stockSummary = useMemo(() => poRes.data?.stockSummary ?? [], [poRes.data])
  const movements = useMemo(() => stockRes.data?.movements ?? [], [stockRes.data])
  const suppliers = useMemo(() => supRes.data?.suppliers ?? [], [supRes.data])
  const hardwareItems = useMemo(
    () => (catRes.data?.items ?? []).filter((item) => item.kind === 'hardware'),
    [catRes.data]
  )

  const filteredPos = useMemo(() => {
    const q = search.trim().toLowerCase()
    return purchaseOrders.filter((po) => {
      if (filter !== 'all' && po.status !== filter) return false
      if (!q) return true
      return po.supplierName.toLowerCase().includes(q) || (po.notes ?? '').toLowerCase().includes(q)
    })
  }, [purchaseOrders, filter, search])

  const stats = useMemo(() => {
    let openCount = 0
    let unitsOnHand = 0
    let fifoValueCents = BigInt(0)
    for (const po of purchaseOrders) {
      if (po.status === 'open' || po.status === 'partial') openCount += 1
    }
    for (const s of stockSummary) {
      unitsOnHand += s.onHandQty
      fifoValueCents += fromDbNumeric(s.fifoValue)
    }
    return { totalPos: purchaseOrders.length, openCount, unitsOnHand, fifoValueCents }
  }, [purchaseOrders, stockSummary])

  function poActions(po: PurchaseOrderRow): RowAction[] {
    return [
      {
        label: po.status === 'open' || po.status === 'partial' ? 'View & receive goods' : 'View details',
        onSelect: () => setSelectedPoId(po.id),
      },
    ]
  }

  if (poRes.loading && !poRes.data) return <Spinner />
  if (poRes.error && !poRes.data) return <ErrorState message={poRes.error} onRetry={poRes.reload} />

  return (
    <Page>
      <PageHeader
        title="Purchases & stock"
        sub="Hardware purchase orders, goods receipts, and FIFO batch costing (D10)."
      >
        <Button icon={Plus} onClick={() => setCreateOpen(true)} disabled={suppliers.length === 0 || hardwareItems.length === 0}>
          New purchase order
        </Button>
      </PageHeader>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard hero label="FIFO stock value" value={formatRs(stats.fifoValueCents)} icon={Layers} />
        <StatCard label="Units on hand" value={stats.unitsOnHand} icon={Package} />
        <StatCard label="Open / partial POs" value={stats.openCount} icon={Clock3} />
        <StatCard label="Total POs" value={stats.totalPos} icon={CheckCircle2} />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 p-5 pb-4">
          <CardHeader title="Purchase orders" sub={`${filteredPos.length} of ${purchaseOrders.length}`} />
          <div className="flex w-full flex-wrap items-center gap-2.5 sm:w-auto">
            <SearchInput value={search} onChange={setSearch} placeholder="Search supplier…" className="w-full sm:w-56" />
            <Segmented
              id="po-status"
              label="Filter POs"
              value={filter}
              onChange={setFilter}
              options={[
                { id: 'all', label: 'All' },
                { id: 'open', label: 'Open' },
                { id: 'partial', label: 'Partial' },
                { id: 'received', label: 'Received' },
                { id: 'cancelled', label: 'Cancelled' },
              ]}
            />
          </div>
        </div>

        {purchaseOrders.length === 0 ? (
          <EmptyState icon={Package}>
            No purchase orders yet. Add suppliers in Suppliers first, then raise a purchase order.
          </EmptyState>
        ) : filteredPos.length === 0 ? (
          <EmptyState icon={Package}>No purchase orders match these filters.</EmptyState>
        ) : (
          <>
            <ul className="space-y-2.5 px-4 pb-4 md:hidden">
              {filteredPos.map((po) => (
                <li key={po.id} className="rounded-2xl bg-surface p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => setSelectedPoId(po.id)}
                        className="text-left font-medium text-foreground hover:underline"
                      >
                        {po.supplierName}
                      </button>
                      <p className="mt-0.5 text-xs text-muted-foreground">Ordered {fmtDate(po.orderedOn)}</p>
                      {po.notes && <p className="mt-0.5 text-xs text-muted-foreground">{po.notes}</p>}
                    </div>
                    <RowMenu label={`Actions for ${po.supplierName}`} actions={poActions(po)} />
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge className={PO_BADGE[po.status].style}>{PO_BADGE[po.status].label}</Badge>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {po.receivedUnits} / {po.orderedUnits} units
                      </span>
                    </div>
                    <span className="font-semibold tabular-nums text-foreground">{fmtMoney(po.totalCost)}</span>
                  </div>
                </li>
              ))}
            </ul>
            <div className={`hidden md:block ${tableCls.wrap}`}>
              <table className={tableCls.table}>
                <thead className={tableCls.head}>
                  <tr>
                    <th className={tableCls.th}>Supplier</th>
                    <th className={tableCls.th}>Status</th>
                    <th className={tableCls.th}>Ordered on</th>
                    <th className={`${tableCls.th} text-right`}>Received / Ordered</th>
                    <th className={`${tableCls.th} text-right`}>Order total</th>
                    <th className={tableCls.th}>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPos.map((po) => (
                    <tr key={po.id} className={tableCls.row}>
                      <td className="px-5 py-3.5">
                        <button
                          type="button"
                          onClick={() => setSelectedPoId(po.id)}
                          className="text-left font-medium text-foreground hover:underline"
                        >
                          {po.supplierName}
                        </button>
                        {po.notes && <p className="mt-0.5 text-xs text-muted-foreground">{po.notes}</p>}
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge className={PO_BADGE[po.status].style}>{PO_BADGE[po.status].label}</Badge>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-muted-foreground whitespace-nowrap">
                        {fmtDate(po.orderedOn)}
                      </td>
                      <td className="px-5 py-3.5 text-right tabular-nums text-muted-foreground">
                        {po.receivedUnits} / {po.orderedUnits}
                      </td>
                      <td className="px-5 py-3.5 text-right font-semibold tabular-nums whitespace-nowrap">
                        {fmtMoney(po.totalCost)}
                      </td>
                      <td className="px-3 py-3.5 text-right">
                        <RowMenu label={`Actions for ${po.supplierName}`} actions={poActions(po)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 p-5 pb-4">
          <CardHeader title="Hardware stock & FIFO valuation" sub={`${stockSummary.length} hardware SKUs`} />
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setIssueOpen(true)}
            disabled={stockSummary.every((s) => s.onHandQty === 0)}
          >
            Issue / adjust stock
          </Button>
        </div>
        {stockSummary.length === 0 ? (
          <EmptyState icon={Layers}>No hardware items in the catalog yet.</EmptyState>
        ) : (
          <>
            <ul className="space-y-2.5 px-4 pb-4 md:hidden">
              {stockSummary.map((item) => (
                <li key={item.itemId} className="rounded-2xl bg-surface p-3.5">
                  <div className="flex items-start gap-3">
                    <ProductThumb name={item.name} kind="hardware" size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium leading-snug text-foreground">
                        {item.itemCondition ? `${item.name} (${item.itemCondition})` : item.name}
                      </p>
                      <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <span className="text-muted-foreground">On hand: </span>
                          <span className="font-semibold tabular-nums text-foreground">{item.onHandQty}</span>
                          <span className="text-muted-foreground"> ({item.activeBatches} {item.activeBatches === 1 ? 'batch' : 'batches'})</span>
                        </div>
                        <div className="text-right">
                          <span className="text-muted-foreground">Sell: </span>
                          <span className="tabular-nums text-foreground">{fmtMoney(item.sellingPrice)}</span>
                        </div>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        FIFO cost value:{' '}
                        <span className="font-semibold tabular-nums text-foreground">{fmtMoney(item.fifoValue)}</span>
                      </p>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <div className={`hidden md:block ${tableCls.wrap}`}>
              <table className={tableCls.table}>
                <thead className={tableCls.head}>
                  <tr>
                    <th className={tableCls.th}>Hardware item</th>
                    <th className={`${tableCls.th} text-right`}>Selling price</th>
                    <th className={`${tableCls.th} text-right`}>On hand</th>
                    <th className={`${tableCls.th} text-right`}>Active batches</th>
                    <th className={`${tableCls.th} text-right`}>FIFO cost value</th>
                  </tr>
                </thead>
                <tbody>
                  {stockSummary.map((item) => (
                    <tr key={item.itemId} className={tableCls.row}>
                      <td className="px-5 py-3 text-foreground font-medium">
                        <div className="flex items-center gap-3">
                          <ProductThumb name={item.name} kind="hardware" size="sm" />
                          <span className="min-w-0">
                            {item.itemCondition ? `${item.name} (${item.itemCondition})` : item.name}
                          </span>
                        </div>
                      </td>
                      <td className="px-5 py-3 text-right tabular-nums text-muted-foreground">
                        {fmtMoney(item.sellingPrice)}
                      </td>
                      <td className="px-5 py-3 text-right font-semibold tabular-nums">{item.onHandQty}</td>
                      <td className="px-5 py-3 text-right tabular-nums text-muted-foreground">{item.activeBatches}</td>
                      <td className="px-5 py-3 text-right font-semibold tabular-nums">{fmtMoney(item.fifoValue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      <Card className="overflow-hidden">
        <div className="p-5 pb-4">
          <CardHeader title="Stock movement ledger" sub={`Latest ${movements.length} append-only rows`} />
        </div>
        {movements.length === 0 ? (
          <EmptyState icon={Layers}>No stock movements recorded yet.</EmptyState>
        ) : (
          <>
            <ul className="space-y-2.5 px-4 pb-4 md:hidden">
              {movements.map((m) => (
                <li key={m.id} className="rounded-2xl bg-surface p-3.5">
                  <div className="flex items-start gap-3">
                    <ProductThumb name={m.itemName} kind="hardware" size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-medium leading-snug text-foreground">
                          {m.itemCondition ? `${m.itemName} (${m.itemCondition})` : m.itemName}
                        </p>
                        <span className={`flex-none font-semibold tabular-nums ${m.qtyDelta > 0 ? 'text-good' : 'text-foreground'}`}>
                          {m.qtyDelta > 0 ? `+${m.qtyDelta}` : m.qtyDelta}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                        <Badge
                          className={
                            m.qtyDelta > 0
                              ? 'bg-good/15 text-good ring-1 ring-inset ring-good/30'
                              : 'bg-warn/15 text-warn ring-1 ring-inset ring-warn/30'
                          }
                        >
                          {m.kind.replace('_', ' ')}
                        </Badge>
                        <span className="text-xs tabular-nums text-foreground">
                          {fmtMoney(m.totalCost)} ({fmtDate(m.movedOn)})
                        </span>
                      </div>
                      {(m.referenceId || m.notes) && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {[m.referenceId, m.notes].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <div className={`hidden md:block ${tableCls.wrap}`}>
              <table className={tableCls.table}>
                <thead className={tableCls.head}>
                  <tr>
                    <th className={tableCls.th}>Date</th>
                    <th className={tableCls.th}>Item</th>
                    <th className={tableCls.th}>Kind</th>
                    <th className={`${tableCls.th} text-right`}>Qty change</th>
                    <th className={`${tableCls.th} text-right`}>Unit cost</th>
                    <th className={`${tableCls.th} text-right`}>FIFO value</th>
                    <th className={tableCls.th}>Ref / notes</th>
                  </tr>
                </thead>
                <tbody>
                  {movements.map((m) => (
                    <tr key={m.id} className={tableCls.row}>
                      <td className="px-5 py-3 text-xs text-muted-foreground whitespace-nowrap">{fmtDate(m.movedOn)}</td>
                      <td className="px-5 py-3 text-foreground font-medium">
                        <div className="flex items-center gap-3">
                          <ProductThumb name={m.itemName} kind="hardware" size="xs" />
                          <span className="min-w-0">
                            {m.itemCondition ? `${m.itemName} (${m.itemCondition})` : m.itemName}
                          </span>
                        </div>
                      </td>
                      <td className="px-5 py-3">
                        <Badge
                          className={
                            m.qtyDelta > 0
                              ? 'bg-good/15 text-good ring-1 ring-inset ring-good/30'
                              : 'bg-warn/15 text-warn ring-1 ring-inset ring-warn/30'
                          }
                        >
                          {m.kind.replace('_', ' ')}
                        </Badge>
                      </td>
                      <td className={`px-5 py-3 text-right font-semibold tabular-nums ${m.qtyDelta > 0 ? 'text-good' : 'text-foreground'}`}>
                        {m.qtyDelta > 0 ? `+${m.qtyDelta}` : m.qtyDelta}
                      </td>
                      <td className="px-5 py-3 text-right tabular-nums text-muted-foreground">{fmtMoney(m.unitCost)}</td>
                      <td className="px-5 py-3 text-right tabular-nums text-foreground">{fmtMoney(m.totalCost)}</td>
                      <td className="px-5 py-3 text-xs text-muted-foreground">
                        {[m.referenceId, m.notes].filter(Boolean).join(' · ') || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      {createOpen && (
        <CreatePoModal
          suppliers={suppliers}
          hardwareItems={hardwareItems}
          onClose={() => setCreateOpen(false)}
          onCreated={() => {
            setCreateOpen(false)
            say('Purchase order created')
            poRes.reload()
            stockRes.reload()
          }}
        />
      )}

      {issueOpen && (
        <StockIssueModal
          stockSummary={stockSummary}
          onClose={() => setIssueOpen(false)}
          onIssued={(msg) => {
            setIssueOpen(false)
            say(msg)
            poRes.reload()
            stockRes.reload()
          }}
        />
      )}

      {selectedPoId && (
        <PoDetailAndReceiveModal
          key={selectedPoId}
          poId={selectedPoId}
          onClose={() => setSelectedPoId(null)}
          onChanged={(msg) => {
            say(msg)
            poRes.reload()
            stockRes.reload()
          }}
        />
      )}

      <Toast toast={toast} />
    </Page>
  )
}
