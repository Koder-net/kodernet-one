'use client'

import { useMemo, useState } from 'react'
import { usePolling } from '@/components/hooks'
import {
  BookOpen,
  CheckCircle2,
  Download,
  History,
  Layers,
  ListChecks,
  Minus,
  PackagePlus,
  Plus,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import {
  Card,
  CardHeader,
  Badge,
  Button,
  Field,
  Input,
  Modal,
  RowMenu,
  SearchInput,
  Select,
  Spinner,
  RowsLoading,
  EmptyState,
  adminFetch,
  Page,
  PageHeader,
  ErrorState,
  Segmented,
  Toast,
  useToast,
  tableCls,
  type RowAction,
} from '@/components/ui'
import { fmtColombo, fmtMoney } from '@/lib/format.ts'
import { formatRs, fromDbNumeric, toDbNumeric } from '@/lib/money.ts'
import { computePackageRetailCents, formatPackageSummary } from '@/lib/catalog/packages.ts'
import { ProductThumb } from '@/components/ProductThumb'
import { downloadCatalogPriceListPdf } from '@/components/price-list-download'

interface SoftwareFeature {
  feature: string
  includes: string
}

interface PackageIncludedItem {
  itemId: string
  name: string
  kind: 'software' | 'hardware'
  itemCondition: 'new' | 'used' | null
  quantity: number
  unitPrice: string
}

interface Item {
  id: string
  code: string
  kind: 'software' | 'hardware' | 'package'
  name: string
  item_condition: 'new' | 'used' | null
  description: string
  features?: SoftwareFeature[]
  price: string
  updated_at: string
  packageItems?: PackageIncludedItem[]
}

interface HistoryRow {
  id: string
  item_id: string
  name: string
  old_price: string | null
  new_price: string
  changed_at: string
}

interface Issue {
  tab: string
  rowNumber: number
  reason: string
}

interface Catalog {
  items: Item[]
  history: HistoryRow[]
  lastRun: {
    items_seen: number
    items_added: number
    prices_changed: number
    issues: Issue[]
    created_at: string
  } | null
}

interface ImportAnswer {
  dryRun: boolean
  items: { code: string; name: string; price: string }[]
  issues: Issue[]
  changes: {
    added: string[]
    priceChanged: { code: string; from: string; to: string }[]
    detailsChanged: string[]
    unchanged: number
    notInSheet: string[]
  }
}

function kindBadgeClass(kind: Item['kind']): string {
  if (kind === 'package') return 'text-info bg-info/12'
  if (kind === 'software') return 'text-accent bg-accent-soft'
  return 'text-muted-foreground bg-faint/15'
}

/** Avoids repeating the auto-generated package summary when item chips are rendered below. */
function customDescriptionOf(item: Item): string {
  if (!item.description) return ''
  if (item.kind === 'package' && item.packageItems && item.packageItems.length > 0) {
    if (item.description.trim() === formatPackageSummary(item.packageItems).trim()) {
      return ''
    }
  }
  return item.description
}

function PackageItemList({
  items,
  surfaceClass,
}: {
  items: PackageIncludedItem[]
  surfaceClass: string
}) {
  if (items.length === 0) return null
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5">
      {items.map((sub) => (
        <li
          key={sub.itemId}
          className={`max-w-full rounded-lg px-2 py-1 text-[11px] leading-snug text-muted-foreground ${surfaceClass}`}
        >
          <span className="font-medium text-foreground">{sub.quantity}×</span> {sub.name}
        </li>
      ))}
    </ul>
  )
}

function IssueList({ issues }: { issues: Issue[] }) {
  if (issues.length === 0)
    return (
      <p className="flex items-center gap-2 text-sm text-ok">
        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
        No problems found.
      </p>
    )
  return (
    <ul className="space-y-2 text-sm">
      {issues.map((issue, index) => (
        <li key={index} className="flex gap-2.5 rounded-xl bg-warn/10 px-3 py-2">
          <TriangleAlert className="mt-0.5 h-4 w-4 flex-none text-warn" aria-hidden="true" />
          <span>
            <span className="font-medium text-foreground">
              {issue.tab}
              {issue.rowNumber > 0 && `, row ${issue.rowNumber}`}
            </span>
            <span className="block text-muted-foreground">{issue.reason}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}

function HistoryTable({ rows, showName }: { rows: HistoryRow[]; showName: boolean }) {
  if (rows.length === 0) return <EmptyState icon={History}>No price history yet.</EmptyState>
  return (
    <div className={tableCls.wrap}>
      <table className={tableCls.table}>
        <thead className={tableCls.head}>
          <tr>
            {showName && <th className={tableCls.th}>Item</th>}
            <th className={`${tableCls.th} text-right`}>From</th>
            <th className={`${tableCls.th} text-right`}>To</th>
            <th className={tableCls.th}>When</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-border">
              {showName && <td className="px-5 py-2 text-foreground">{row.name}</td>}
              <td className="px-5 py-2 text-right tabular-nums text-muted-foreground">
                {row.old_price === null ? 'new item' : fmtMoney(row.old_price)}
              </td>
              <td className="px-5 py-2 text-right tabular-nums font-medium">{fmtMoney(row.new_price)}</td>
              <td className="px-5 py-2 text-xs text-muted-foreground">{fmtColombo(row.changed_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ItemHistory({ item }: { item: Item }) {
  const { data, loading, error, reload } = usePolling<{
    history: HistoryRow[]
  }>(`/api/admin/catalog?item=${encodeURIComponent(item.id)}`)
  if (loading && !data) return <RowsLoading />
  if (error) return <ErrorState message={error} onRetry={reload} />
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3.5 rounded-2xl bg-surface p-3.5">
        <ProductThumb name={item.name} kind={item.kind} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge className={kindBadgeClass(item.kind)}>
              {item.item_condition ? `${item.kind}, ${item.item_condition}` : item.kind}
            </Badge>
            <span className="text-sm font-semibold tabular-nums text-foreground">{fmtMoney(item.price)}</span>
          </div>
          {item.description && <p className="mt-1 text-xs text-muted-foreground">{item.description}</p>}
        </div>
      </div>
      <div className="-mx-6">
        <HistoryTable rows={data?.history ?? []} showName={false} />
      </div>
    </div>
  )
}

function ItemDetailModal({
  item,
  onClose,
  onEdit,
}: {
  item: Item
  onClose: () => void
  onEdit: (item: Item) => void
}) {
  const features = item.features ?? []
  const packageItems = item.packageItems ?? []
  const isPackage = item.kind === 'package'
  const { data, loading, error, reload } = usePolling<{
    history: HistoryRow[]
  }>(isPackage ? null : `/api/admin/catalog?item=${encodeURIComponent(item.id)}`)

  const retailCents = isPackage
    ? computePackageRetailCents(
        packageItems.map((sub) => ({ unitPriceCents: fromDbNumeric(sub.unitPrice), quantity: sub.quantity })),
      )
    : BigInt(0)
  const desc = customDescriptionOf(item)

  return (
    <Modal open onClose={onClose} title={item.name} width="max-w-2xl">
      <div className="space-y-5">
        <div className="flex items-start gap-3.5 rounded-2xl bg-surface p-4">
          <ProductThumb name={item.name} kind={item.kind} size="md" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className={kindBadgeClass(item.kind)}>
                {item.item_condition ? `${item.kind}, ${item.item_condition}` : item.kind}
              </Badge>
              {features.length > 0 && (
                <Badge className="bg-accent-soft text-accent">
                  {features.length} {features.length === 1 ? 'feature' : 'features'}
                </Badge>
              )}
              <span className="ml-auto text-base font-semibold tabular-nums text-foreground">
                {fmtMoney(item.price)}
              </span>
            </div>
            {desc && <p className="mt-2 text-sm text-muted-foreground whitespace-pre-line">{desc}</p>}
            <p className="mt-2 text-xs text-faint">Updated {fmtColombo(item.updated_at)}</p>
          </div>
        </div>

        {features.length > 0 && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-foreground">Features &amp; What it includes</h4>
              <span className="text-xs text-muted-foreground">
                {features.length} {features.length === 1 ? 'item' : 'items'}
              </span>
            </div>

            <ul className="divide-y divide-border rounded-2xl ring-1 ring-inset ring-border sm:hidden">
              {features.map((row, idx) => (
                <li key={`${row.feature}-${idx}`} className="px-3.5 py-2.5 text-sm">
                  <p className="font-medium text-foreground">{row.feature}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{row.includes || '—'}</p>
                </li>
              ))}
            </ul>

            <div className="hidden overflow-hidden rounded-2xl ring-1 ring-inset ring-border sm:block">
              <table className="w-full text-sm">
                <thead className="bg-surface text-left text-xs font-medium text-muted-foreground">
                  <tr>
                    <th className="w-[34%] px-4 py-2.5 font-medium">Feature</th>
                    <th className="px-4 py-2.5 font-medium">What it includes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {features.map((row, idx) => (
                    <tr key={`${row.feature}-${idx}`} className="align-top">
                      <td className="px-4 py-2.5 font-medium text-foreground">{row.feature}</td>
                      <td className="px-4 py-2.5 text-muted-foreground leading-relaxed">{row.includes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {isPackage && packageItems.length > 0 && (
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-foreground">Included items</h4>
              {retailCents > BigInt(0) && (
                <span className="text-xs tabular-nums text-muted-foreground">
                  Items total: {formatRs(retailCents)}
                </span>
              )}
            </div>
            <ul className="divide-y divide-border rounded-2xl ring-1 ring-inset ring-border">
              {packageItems.map((sub) => (
                <li key={sub.itemId} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <ProductThumb name={sub.name} kind={sub.kind} size="xs" hideIfMissing />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">
                        {sub.quantity}× {sub.name}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {sub.kind}
                        {sub.itemCondition ? `, ${sub.itemCondition}` : ''}
                      </p>
                    </div>
                  </div>
                  <span className="flex-none text-xs font-medium tabular-nums text-muted-foreground">
                    {fmtMoney(sub.unitPrice)} each
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {!isPackage && (
          <section className="space-y-2">
            <h4 className="text-sm font-semibold text-foreground">Price history</h4>
            {loading && !data ? (
              <RowsLoading rows={2} />
            ) : error ? (
              <ErrorState message={error} onRetry={reload} />
            ) : (
              <div className="-mx-6">
                <HistoryTable rows={data?.history ?? []} showName={false} />
              </div>
            )}
          </section>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={() => onEdit(item)}>
            {isPackage ? 'Edit package' : 'Edit product'}
          </Button>
          <Button onClick={onClose}>Close</Button>
        </div>
      </div>
    </Modal>
  )
}

function ProductModal({
  editing,
  onClose,
  onSaved,
}: {
  editing: Item | null
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const [name, setName] = useState(editing?.name ?? '')
  const [kind, setKind] = useState<'software' | 'hardware'>(
    editing?.kind === 'software' ? 'software' : 'hardware',
  )
  const [itemCondition, setItemCondition] = useState<'new' | 'used'>(
    editing?.item_condition === 'used' ? 'used' : 'new',
  )
  const [price, setPrice] = useState(editing?.price ?? '')
  const [description, setDescription] = useState(editing?.description ?? '')
  const [busy, setBusy] = useState(false)
  const [errMsg, setErrMsg] = useState('')

  async function submit() {
    setBusy(true)
    setErrMsg('')
    try {
      const url = editing ? `/api/admin/catalog/items/${encodeURIComponent(editing.id)}` : '/api/admin/catalog/items'
      const method = editing ? 'PATCH' : 'POST'
      await adminFetch(url, {
        method,
        body: JSON.stringify({
          name,
          kind,
          itemCondition: kind === 'hardware' ? itemCondition : undefined,
          price,
          description,
        }),
      })
      onSaved(editing ? `Updated "${name.trim()}"` : `Added "${name.trim()}" to catalog`)
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Could not save product')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={editing ? 'Edit product' : 'New catalog product'} width="max-w-lg">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div className="flex items-center gap-3.5 rounded-2xl bg-surface p-3">
          <ProductThumb name={name || 'Product'} kind={kind} size="md" />
          <div className="min-w-0 flex-1 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">{name.trim() || 'Product preview'}</p>
            <p className="mt-0.5">
              {kind === 'hardware'
                ? 'Hardware images match automatically by product name.'
                : 'Software packages appear cleanly without a hardware photo.'}
            </p>
          </div>
        </div>

        <Field label="Product name">
          <Input value={name} onChange={setName} placeholder="e.g. Xprinter 80T Thermal Receipt Printer" autoFocus />
        </Field>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Kind">
            <Select value={kind} onChange={(v) => setKind(v as 'software' | 'hardware')}>
              <option value="hardware">Hardware</option>
              <option value="software">Software</option>
            </Select>
          </Field>
          {kind === 'hardware' ? (
            <Field label="Condition">
              <Select value={itemCondition} onChange={(v) => setItemCondition(v as 'new' | 'used')}>
                <option value="new">Brand New</option>
                <option value="used">Used</option>
              </Select>
            </Field>
          ) : (
            <div />
          )}
        </div>

        <Field label="Selling price (Rs.)">
          <Input value={price} onChange={setPrice} placeholder="12,500.00" />
        </Field>

        <Field label="Description (optional)">
          <Input value={description} onChange={setDescription} placeholder="Key specs or included features" />
        </Field>

        {editing && editing.kind === 'software' && (editing.features?.length ?? 0) > 0 && (
          <p className="rounded-xl bg-surface px-3 py-2 text-xs text-muted-foreground">
            Includes <b className="font-medium text-foreground">{editing.features!.length}</b> imported sheet
            features (kept intact on save; updated via Check the sheet).
          </p>
        )}

        {errMsg && (
          <p role="alert" className="text-xs font-medium text-bad">
            {errMsg}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !name.trim() || !price.trim()}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Add product'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function PackageModal({
  editing,
  catalogItems,
  onClose,
  onSaved,
}: {
  editing: Item | null
  catalogItems: Item[]
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const baseItems = useMemo(() => catalogItems.filter((i) => i.kind !== 'package'), [catalogItems])
  const itemById = useMemo(() => new Map(baseItems.map((i) => [i.id, i])), [baseItems])

  const [name, setName] = useState(editing?.name ?? '')
  const [description, setDescription] = useState(() => (editing ? customDescriptionOf(editing) : ''))
  const [price, setPrice] = useState(editing?.price ?? '')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<{ itemId: string; quantity: number }[]>(() =>
    (editing?.packageItems ?? []).map((sub) => ({ itemId: sub.itemId, quantity: sub.quantity })),
  )
  const [busy, setBusy] = useState(false)
  const [errMsg, setErrMsg] = useState('')

  const filteredBase = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return baseItems
    return baseItems.filter((item) => item.name.toLowerCase().includes(q))
  }, [baseItems, search])

  const retailCents = useMemo(
    () =>
      computePackageRetailCents(
        selected
          .map((s) => {
            const item = itemById.get(s.itemId)
            return item ? { unitPriceCents: fromDbNumeric(item.price), quantity: s.quantity } : null
          })
          .filter((entry): entry is { unitPriceCents: bigint; quantity: number } => entry !== null),
      ),
    [selected, itemById],
  )

  function toggleOrAdd(itemId: string) {
    setErrMsg('')
    setSelected((prev) => {
      const existing = prev.find((entry) => entry.itemId === itemId)
      if (existing) {
        return prev.map((entry) =>
          entry.itemId === itemId ? { ...entry, quantity: entry.quantity + 1 } : entry,
        )
      }
      return [...prev, { itemId, quantity: 1 }]
    })
  }

  function stepQty(itemId: string, delta: 1 | -1) {
    setErrMsg('')
    setSelected((prev) =>
      prev
        .map((entry) => (entry.itemId === itemId ? { ...entry, quantity: entry.quantity + delta } : entry))
        .filter((entry) => entry.quantity > 0),
    )
  }

  async function submit() {
    setBusy(true)
    setErrMsg('')
    try {
      const url = editing
        ? `/api/admin/catalog/packages/${encodeURIComponent(editing.id)}`
        : '/api/admin/catalog/packages'
      const method = editing ? 'PATCH' : 'POST'
      await adminFetch(url, {
        method,
        body: JSON.stringify({
          name,
          description,
          price,
          items: selected,
        }),
      })
      onSaved(editing ? `Updated package "${name.trim()}"` : `Package "${name.trim()}" added to catalog`)
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Could not save package')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={editing ? 'Edit catalog package' : 'Create catalog package'} width="max-w-2xl">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Package name">
            <Input value={name} onChange={setName} placeholder="e.g. Retail Starter Bundle" autoFocus />
          </Field>
          <Field
            label="Package price (Rs.)"
            hint={
              retailCents > BigInt(0) ? (
                <button
                  type="button"
                  onClick={() => setPrice(toDbNumeric(retailCents))}
                  className="text-left font-medium text-accent hover:underline"
                >
                  Use items total ({formatRs(retailCents)})
                </button>
              ) : (
                'Select items below to see their combined price'
              )
            }
          >
            <Input value={price} onChange={setPrice} placeholder="95,000.00" />
          </Field>
        </div>

        <Field label="Description (optional)" hint="Leave empty to list the included items automatically.">
          <Input value={description} onChange={setDescription} placeholder="Complete POS + thermal printer + cash drawer" />
        </Field>

        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] font-medium text-muted-foreground">
              Pick catalog items ({selected.length} selected)
            </p>
            <SearchInput value={search} onChange={setSearch} placeholder="Search items…" className="w-full sm:w-56" />
          </div>

          <div className="scroll-thin grid max-h-56 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
            {filteredBase.map((item) => {
              const picked = selected.find((s) => s.itemId === item.id)
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleOrAdd(item.id)}
                  className={`flex items-center gap-2.5 rounded-2xl p-2.5 text-left transition-colors ${
                    picked
                      ? 'bg-accent-soft ring-2 ring-inset ring-accent'
                      : 'bg-surface ring-1 ring-inset ring-border hover:ring-accent'
                  }`}
                >
                  <ProductThumb name={item.name} kind={item.kind} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-foreground">{item.name}</span>
                    <span className="block text-[11px] tabular-nums text-muted-foreground">
                      {fmtMoney(item.price)}
                      {item.item_condition ? ` · ${item.item_condition}` : ''}
                    </span>
                  </span>
                  {picked && (
                    <span className="btn-primary grid h-6 min-w-6 place-items-center rounded-full px-1.5 text-xs font-semibold tabular-nums">
                      {picked.quantity}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>

        {selected.length > 0 && (
          <ul className="divide-y divide-border rounded-2xl bg-surface px-3.5">
            {selected.map((entry) => {
              const item = itemById.get(entry.itemId)
              if (!item) return null
              return (
                <li key={entry.itemId} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <ProductThumb name={item.name} kind={item.kind} size="xs" hideIfMissing />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">{item.name}</p>
                      <p className="text-xs tabular-nums text-muted-foreground">
                        {fmtMoney(item.price)} each
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-none items-center gap-1">
                    <Button variant="secondary" size="sm" onClick={() => stepQty(entry.itemId, -1)} className="h-10 sm:h-8">
                      <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="sr-only">Decrease {item.name}</span>
                    </Button>
                    <span className="w-7 text-center text-xs font-semibold tabular-nums">{entry.quantity}</span>
                    <Button variant="secondary" size="sm" onClick={() => stepQty(entry.itemId, 1)} className="h-10 sm:h-8">
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="sr-only">Increase {item.name}</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setSelected((prev) => prev.filter((s) => s.itemId !== entry.itemId))}
                      className="h-10 sm:h-8"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="sr-only">Remove {item.name}</span>
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        {errMsg && (
          <p role="alert" className="text-xs font-medium text-bad">
            {errMsg}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" icon={PackagePlus} disabled={busy || !name.trim() || !price.trim() || selected.length === 0}>
            {busy ? 'Saving…' : editing ? 'Save package' : 'Create package'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function DeleteModal({
  item,
  onClose,
  onDeleted,
}: {
  item: Item
  onClose: () => void
  onDeleted: (name: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [errMsg, setErrMsg] = useState('')

  async function confirmDelete() {
    setBusy(true)
    setErrMsg('')
    try {
      const url =
        item.kind === 'package'
          ? `/api/admin/catalog/packages/${encodeURIComponent(item.id)}`
          : `/api/admin/catalog/items/${encodeURIComponent(item.id)}`
      await adminFetch(url, { method: 'DELETE' })
      onDeleted(item.name)
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Could not delete item')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={`Delete ${item.kind === 'package' ? 'package' : 'product'}`}>
      <div className="space-y-4 text-sm">
        <p className="text-muted-foreground">
          {item.kind === 'package' ? (
            <>
              Remove package <b className="text-foreground">{item.name}</b>? The individual catalog items inside it are kept.
            </>
          ) : (
            <>
              Remove <b className="text-foreground">{item.name}</b> from the catalog? Items already used in quotations,
              purchases, stock, supplier prices, or packages cannot be deleted.
            </>
          )}
        </p>
        {errMsg && (
          <p role="alert" className="text-xs font-medium text-bad">
            {errMsg}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" icon={Trash2} onClick={() => void confirmDelete()} disabled={busy}>
            {busy ? 'Deleting…' : 'Delete'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

export default function CatalogPage() {
  const { data, loading, error, reload } = usePolling<Catalog>('/api/admin/catalog')
  const [detailItem, setDetailItem] = useState<Item | null>(null)
  const [historyItem, setHistoryItem] = useState<Item | null>(null)
  const [preview, setPreview] = useState<ImportAnswer | null>(null)
  const [productModal, setProductModal] = useState<{ open: boolean; editing: Item | null }>({ open: false, editing: null })
  const [packageModal, setPackageModal] = useState<{ open: boolean; editing: Item | null }>({ open: false, editing: null })
  const [deletingItem, setDeletingItem] = useState<Item | null>(null)
  const [busy, setBusy] = useState(false)
  const [pdfBusy, setPdfBusy] = useState(false)
  const [kind, setKind] = useState<'all' | 'software' | 'hardware' | 'package'>('all')
  const [toast, say] = useToast()
  const allItems = useMemo(() => data?.items ?? [], [data])
  const shown = useMemo(() => allItems.filter((i) => kind === 'all' || i.kind === kind), [allItems, kind])

  const runImport = async (commit: boolean) => {
    setBusy(true)
    try {
      const answer = await adminFetch<ImportAnswer>('/api/admin/catalog/import', {
        method: 'POST',
        body: JSON.stringify({ commit }),
      })
      if (commit) {
        setPreview(null)
        say(
          `Imported ${answer.items.length} items: ${answer.changes.added.length} new, ` +
            `${answer.changes.priceChanged.length} price changes.`,
        )
        reload()
      } else {
        setPreview(answer)
      }
    } catch (e) {
      say(e instanceof Error ? e.message : 'Import failed')
    } finally {
      setBusy(false)
    }
  }

  const downloadPdf = async () => {
    setPdfBusy(true)
    try {
      await downloadCatalogPriceListPdf(allItems)
    } catch (e) {
      say(e instanceof Error ? e.message : 'Could not generate price list PDF')
    } finally {
      setPdfBusy(false)
    }
  }

  function itemActions(item: Item): RowAction[] {
    const actions: RowAction[] = [
      {
        label: item.features && item.features.length > 0 ? 'View features & details' : 'View details',
        onSelect: () => setDetailItem(item),
      },
      {
        label: item.kind === 'package' ? 'Edit package' : 'Edit product',
        onSelect: () => {
          if (item.kind === 'package') setPackageModal({ open: true, editing: item })
          else setProductModal({ open: true, editing: item })
        },
      },
    ]
    if (item.kind !== 'package') {
      actions.push({ label: 'Price history', onSelect: () => setHistoryItem(item) })
    }
    actions.push({
      label: 'Delete',
      tone: 'bad',
      onSelect: () => setDeletingItem(item),
    })
    return actions
  }

  if (loading && !data) return <Spinner />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />

  const items = allItems
  const lastRun = data?.lastRun ?? null
  const software = items.filter((i) => i.kind === 'software').length
  const hardware = items.filter((i) => i.kind === 'hardware').length
  const packages = items.filter((i) => i.kind === 'package').length

  return (
    <Page>
      <PageHeader title="Catalog" sub="Selling prices imported from the Google Sheet, plus custom products and packages.">
        <Button
          variant="secondary"
          icon={Download}
          disabled={items.length === 0 || pdfBusy}
          onClick={() => void downloadPdf()}
        >
          {pdfBusy ? 'Preparing PDF…' : 'Price list PDF'}
        </Button>
        <Button
          variant="secondary"
          icon={Plus}
          onClick={() => setProductModal({ open: true, editing: null })}
        >
          New product
        </Button>
        <Button
          variant="secondary"
          icon={PackagePlus}
          disabled={software + hardware === 0}
          onClick={() => setPackageModal({ open: true, editing: null })}
        >
          New package
        </Button>
        <Button icon={RefreshCw} onClick={() => runImport(false)} disabled={busy}>
          {busy ? 'Checking…' : 'Check the sheet'}
        </Button>
      </PageHeader>

      <div className="grid gap-3 sm:gap-4 xl:grid-cols-12">
        <Card className="overflow-hidden xl:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-3 p-5 pb-4">
            <CardHeader title="Items" sub={`${shown.length} of ${items.length}`} />
            <Segmented
              id="cat-kind"
              label="Filter by kind"
              value={kind}
              onChange={setKind}
              options={[
                { id: 'all', label: 'All' },
                { id: 'software', label: `Software ${software}` },
                { id: 'hardware', label: `Hardware ${hardware}` },
                { id: 'package', label: `Packages ${packages}` },
              ]}
            />
          </div>
          {items.length === 0 ? (
            <EmptyState icon={BookOpen}>No items yet. Add a product or import from the sheet.</EmptyState>
          ) : shown.length === 0 ? (
            <EmptyState icon={Layers}>No items in this category yet.</EmptyState>
          ) : (
            <>
              <ul className="space-y-2.5 px-4 pb-4 md:hidden">
                {shown.map((item) => {
                  const desc = customDescriptionOf(item)
                  const featureCount = item.features?.length ?? 0
                  return (
                    <li
                      key={item.id}
                      onClick={() => setDetailItem(item)}
                      className="cursor-pointer rounded-2xl bg-surface p-3.5 transition-colors hover:bg-accent-soft/60"
                    >
                      <div className="flex items-start gap-3">
                        <ProductThumb name={item.name} kind={item.kind} size="md" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setDetailItem(item)
                              }}
                              className="text-left font-medium leading-snug text-foreground hover:text-accent focus-visible:outline-none focus-visible:underline"
                            >
                              {item.name}
                            </button>
                            <div onClick={(e) => e.stopPropagation()}>
                              <RowMenu label={`Actions for ${item.name}`} actions={itemActions(item)} />
                            </div>
                          </div>
                          {desc && <p className="mt-1 text-xs text-muted-foreground line-clamp-2">{desc}</p>}
                          {featureCount > 0 && (
                            <span className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
                              <ListChecks className="h-3 w-3" aria-hidden="true" />
                              {featureCount} {featureCount === 1 ? 'feature' : 'features'}
                            </span>
                          )}
                          {item.kind === 'package' && item.packageItems && (
                            <PackageItemList items={item.packageItems} surfaceClass="bg-card" />
                          )}
                          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge className={kindBadgeClass(item.kind)}>
                                {item.item_condition ? `${item.kind}, ${item.item_condition}` : item.kind}
                              </Badge>
                              <span className="text-xs text-muted-foreground">{fmtColombo(item.updated_at)}</span>
                            </div>
                            <span className="text-sm font-semibold tabular-nums whitespace-nowrap text-foreground">
                              {fmtMoney(item.price)}
                            </span>
                          </div>
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
              <div className={`hidden md:block ${tableCls.wrap}`}>
                <table className={tableCls.table}>
                  <thead className={tableCls.head}>
                    <tr>
                      <th className={tableCls.th}>Item</th>
                      <th className={tableCls.th}>Kind</th>
                      <th className={`${tableCls.th} text-right`}>Price</th>
                      <th className={tableCls.th}>Updated</th>
                      <th className={tableCls.th}>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((item) => {
                      const desc = customDescriptionOf(item)
                      const featureCount = item.features?.length ?? 0
                      return (
                        <tr
                          key={item.id}
                          onClick={() => setDetailItem(item)}
                          className={`${tableCls.row} cursor-pointer`}
                        >
                          <td className="px-5 py-3.5 max-w-[380px]">
                            <div className="flex items-start gap-3.5">
                              <ProductThumb name={item.name} kind={item.kind} size="sm" />
                              <div className="min-w-0 flex-1">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setDetailItem(item)
                                  }}
                                  className="text-left font-medium text-foreground hover:text-accent focus-visible:outline-none focus-visible:underline"
                                >
                                  {item.name}
                                </button>
                                {desc && (
                                  <div className="mt-0.5 text-xs text-faint line-clamp-2" title={desc}>
                                    {desc}
                                  </div>
                                )}
                                {featureCount > 0 && (
                                  <span className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
                                    <ListChecks className="h-3 w-3" aria-hidden="true" />
                                    {featureCount} {featureCount === 1 ? 'feature' : 'features'} included
                                  </span>
                                )}
                                {item.kind === 'package' && item.packageItems && (
                                  <PackageItemList items={item.packageItems} surfaceClass="bg-surface" />
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-5 py-3.5">
                            <Badge className={kindBadgeClass(item.kind)}>
                              {item.item_condition ? `${item.kind}, ${item.item_condition}` : item.kind}
                            </Badge>
                          </td>
                          <td className="px-5 py-3.5 text-right tabular-nums font-semibold whitespace-nowrap">
                            {fmtMoney(item.price)}
                          </td>
                          <td className="px-5 py-3.5 text-xs text-muted-foreground whitespace-nowrap">
                            {fmtColombo(item.updated_at)}
                          </td>
                          <td className="px-3 py-3.5 text-right" onClick={(e) => e.stopPropagation()}>
                            <RowMenu label={`Actions for ${item.name}`} actions={itemActions(item)} />
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>

        <div className="flex flex-col gap-3 sm:gap-4 xl:col-span-4">
          <Card className="hero-card p-5">
            <p className="text-sm font-medium text-white/85">Last import</p>
            <p className="mt-3 text-2xl font-semibold tracking-[-0.025em]">
              {lastRun ? fmtColombo(lastRun.created_at) : 'Never'}
            </p>
            <p className="mt-1.5 text-xs text-brand-300">
              {lastRun
                ? `${lastRun.items_seen} items read, ${lastRun.items_added} new, ${lastRun.prices_changed} price changes`
                : 'Check the sheet to see what an import would bring in.'}
            </p>
          </Card>

          <Card className="p-5">
            <CardHeader title="Problems in the last import" className="mb-3" />
            {lastRun ? (
              <IssueList issues={lastRun.issues} />
            ) : (
              <p className="text-sm text-muted-foreground">No import yet.</p>
            )}
          </Card>

          <Card className="flex-1 overflow-hidden">
            <CardHeader title="Recent price changes" className="px-5 pb-3 pt-5" />
            <HistoryTable rows={data?.history ?? []} showName />
          </Card>
        </div>
      </div>

      {detailItem && (
        <ItemDetailModal
          item={detailItem}
          onClose={() => setDetailItem(null)}
          onEdit={(selected) => {
            setDetailItem(null)
            if (selected.kind === 'package') setPackageModal({ open: true, editing: selected })
            else setProductModal({ open: true, editing: selected })
          }}
        />
      )}

      <Modal open={historyItem !== null} onClose={() => setHistoryItem(null)} title={historyItem?.name ?? ''}>
        {historyItem && <ItemHistory item={historyItem} />}
      </Modal>

      {productModal.open && (
        <ProductModal
          key={productModal.editing?.id ?? 'new-product'}
          editing={productModal.editing}
          onClose={() => setProductModal({ open: false, editing: null })}
          onSaved={(msg) => {
            setProductModal({ open: false, editing: null })
            say(msg)
            reload()
          }}
        />
      )}

      {packageModal.open && (
        <PackageModal
          key={packageModal.editing?.id ?? 'new-package'}
          editing={packageModal.editing}
          catalogItems={items}
          onClose={() => setPackageModal({ open: false, editing: null })}
          onSaved={(msg) => {
            setPackageModal({ open: false, editing: null })
            say(msg)
            reload()
          }}
        />
      )}

      {deletingItem && (
        <DeleteModal
          item={deletingItem}
          onClose={() => setDeletingItem(null)}
          onDeleted={(name) => {
            setDeletingItem(null)
            say(`Deleted "${name}"`)
            reload()
          }}
        />
      )}

      <Modal open={preview !== null} onClose={() => setPreview(null)} title="What an import would change">
        {preview && (
          <div className="space-y-4 text-sm">
            <p className="text-foreground">
              {preview.items.length} items in the sheet: {preview.changes.added.length} new,{' '}
              {preview.changes.priceChanged.length} price changes, {preview.changes.detailsChanged.length} other
              changes, {preview.changes.unchanged} unchanged.
            </p>
            {preview.changes.priceChanged.length > 0 && (
              <ul className="divide-y divide-border rounded-2xl bg-surface px-4">
                {preview.changes.priceChanged.map((change) => (
                  <li key={change.code} className="flex flex-wrap justify-between gap-2 py-2">
                    <span className="text-foreground">{change.code}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {fmtMoney(change.from)} to <b className="font-semibold text-foreground">{fmtMoney(change.to)}</b>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {preview.changes.detailsChanged.length > 0 && (
              <p className="text-muted-foreground">
                Details or features updated: {preview.changes.detailsChanged.join(', ')}
              </p>
            )}
            {preview.changes.notInSheet.length > 0 && (
              <p className="text-muted-foreground">
                Stored but not in the sheet, so left as they are: {preview.changes.notInSheet.join(', ')}
              </p>
            )}
            <IssueList issues={preview.issues} />
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="secondary" onClick={() => setPreview(null)}>
                Cancel
              </Button>
              <Button onClick={() => runImport(true)} disabled={busy || preview.items.length === 0}>
                {busy ? 'Importing…' : 'Import now'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Toast toast={toast} />
    </Page>
  )
}
