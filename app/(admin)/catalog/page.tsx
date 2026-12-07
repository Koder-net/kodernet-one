'use client'

import { useMemo, useState } from 'react'
import { usePolling } from '@/components/hooks'
import {
  BookOpen,
  CheckCircle2,
  Download,
  History,
  Layers,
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
  SearchInput,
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
} from '@/components/ui'
import { fmtColombo, fmtMoney } from '@/lib/format.ts'
import { formatRs, fromDbNumeric, toDbNumeric } from '@/lib/money.ts'
import { computePackageRetailCents } from '@/lib/catalog/packages.ts'
import { ProductThumb } from '@/components/ProductThumb'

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
            <Badge
              className={
                item.kind === 'software'
                  ? 'text-accent bg-accent-soft'
                  : 'text-muted-foreground bg-faint/15'
              }
            >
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

function kindBadgeClass(kind: Item['kind']): string {
  if (kind === 'package') return 'text-info bg-info/12'
  if (kind === 'software') return 'text-accent bg-accent-soft'
  return 'text-muted-foreground bg-faint/15'
}

function CreatePackageModal({
  catalogItems,
  onClose,
  onCreated,
}: {
  catalogItems: Item[]
  onClose: () => void
  onCreated: (name: string) => void
}) {
  const baseItems = useMemo(() => catalogItems.filter((i) => i.kind !== 'package'), [catalogItems])
  const itemById = useMemo(() => new Map(baseItems.map((i) => [i.id, i])), [baseItems])

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [price, setPrice] = useState('')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<{ itemId: string; quantity: number }[]>([])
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
      await adminFetch('/api/admin/catalog/packages', {
        method: 'POST',
        body: JSON.stringify({
          name,
          description,
          price,
          items: selected,
        }),
      })
      onCreated(name.trim())
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Could not create package')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="Create catalog package" width="max-w-2xl">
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
                    <Button variant="secondary" size="sm" onClick={() => stepQty(entry.itemId, -1)} className="h-9 sm:h-8">
                      <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="sr-only">Decrease {item.name}</span>
                    </Button>
                    <span className="w-7 text-center text-xs font-semibold tabular-nums">{entry.quantity}</span>
                    <Button variant="secondary" size="sm" onClick={() => stepQty(entry.itemId, 1)} className="h-9 sm:h-8">
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="sr-only">Increase {item.name}</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setSelected((prev) => prev.filter((s) => s.itemId !== entry.itemId))}
                      className="h-9 sm:h-8"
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
            {busy ? 'Creating…' : 'Create package'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export default function CatalogPage() {
  const { data, loading, error, reload } = usePolling<Catalog>('/api/admin/catalog')
  const [selected, setSelected] = useState<Item | null>(null)
  const [preview, setPreview] = useState<ImportAnswer | null>(null)
  const [packageOpen, setPackageOpen] = useState(false)
  const [busy, setBusy] = useState(false)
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

  if (loading && !data) return <Spinner />
  if (error && !data) return <ErrorState message={error} onRetry={reload} />

  const items = allItems
  const lastRun = data?.lastRun ?? null
  const software = items.filter((i) => i.kind === 'software').length
  const hardware = items.filter((i) => i.kind === 'hardware').length
  const packages = items.filter((i) => i.kind === 'package').length

  return (
    <Page>
      <PageHeader title="Catalog" sub="Selling prices imported from the Google Sheet, plus custom packages.">
        <Button
          variant="secondary"
          icon={Download}
          disabled={items.length === 0}
          onClick={() => window.open('/api/admin/catalog/price-list-pdf', '_blank', 'noopener,noreferrer')}
        >
          Price list PDF
        </Button>
        <Button
          variant="secondary"
          icon={PackagePlus}
          disabled={software + hardware === 0}
          onClick={() => setPackageOpen(true)}
        >
          Create package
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
            <EmptyState icon={BookOpen}>No items yet. Check the sheet, then import it.</EmptyState>
          ) : shown.length === 0 ? (
            <EmptyState icon={Layers}>No items in this category yet.</EmptyState>
          ) : (
            <>
              <ul className="space-y-2.5 px-4 pb-4 md:hidden">
                {shown.map((item) => (
                  <li key={item.id} className="rounded-2xl bg-surface p-3.5">
                    <div className="flex items-start gap-3">
                      <ProductThumb name={item.name} kind={item.kind} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-medium leading-snug text-foreground">{item.name}</p>
                          <span className="flex-none text-sm font-semibold tabular-nums whitespace-nowrap text-foreground">
                            {fmtMoney(item.price)}
                          </span>
                        </div>
                        {item.description && (
                          <p className="mt-1 text-xs text-muted-foreground line-clamp-2">{item.description}</p>
                        )}
                        {item.kind === 'package' && item.packageItems && item.packageItems.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {item.packageItems.map((sub) => (
                              <span
                                key={sub.itemId}
                                className="inline-flex items-center gap-1 rounded-full bg-card px-2 py-0.5 text-[11px] text-muted-foreground"
                              >
                                {sub.quantity}× {sub.name}
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge className={kindBadgeClass(item.kind)}>
                              {item.item_condition ? `${item.kind}, ${item.item_condition}` : item.kind}
                            </Badge>
                            <span className="text-xs text-muted-foreground">{fmtColombo(item.updated_at)}</span>
                          </div>
                          {item.kind !== 'package' && (
                            <Button size="sm" variant="ghost" icon={History} onClick={() => setSelected(item)} className="h-10 px-3">
                              History
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  </li>
                ))}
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
                        <span className="sr-only">History</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((item) => (
                      <tr key={item.id} className={tableCls.row}>
                        <td className="px-5 py-3.5 max-w-[380px]">
                          <div className="flex items-center gap-3.5">
                            <ProductThumb name={item.name} kind={item.kind} size="sm" />
                            <div className="min-w-0">
                              <div className="font-medium text-foreground">{item.name}</div>
                              {item.description && (
                                <div className="mt-0.5 text-xs text-faint line-clamp-2" title={item.description}>
                                  {item.description}
                                </div>
                              )}
                              {item.kind === 'package' && item.packageItems && item.packageItems.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {item.packageItems.map((sub) => (
                                    <span
                                      key={sub.itemId}
                                      className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-[11px] text-muted-foreground"
                                    >
                                      {sub.quantity}× {sub.name}
                                    </span>
                                  ))}
                                </div>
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
                        <td className="px-3 py-3.5 text-right">
                          {item.kind !== 'package' && (
                            <Button size="sm" variant="ghost" icon={History} onClick={() => setSelected(item)}>
                              History
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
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

      <Modal open={selected !== null} onClose={() => setSelected(null)} title={selected?.name ?? ''}>
        {selected && <ItemHistory item={selected} />}
      </Modal>

      {packageOpen && (
        <CreatePackageModal
          catalogItems={items}
          onClose={() => setPackageOpen(false)}
          onCreated={(pkgName) => {
            setPackageOpen(false)
            say(`Package "${pkgName}" added to catalog`)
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
