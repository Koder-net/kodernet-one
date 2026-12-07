'use client'

import { useEffect, useMemo, useState } from 'react'
import { usePolling } from '@/components/hooks'
import { CalendarDays, History, Package, Plus, Truck } from 'lucide-react'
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
  RowsLoading,
  SearchInput,
  Select,
  Spinner,
  StatCard,
  Toast,
  adminFetch,
  tableCls,
  useToast,
} from '@/components/ui'
import { fmtColombo, fmtDate, fmtMoney } from '@/lib/format.ts'
import { colomboDate } from '@/lib/input.ts'
import { ProductThumb } from '@/components/ProductThumb'

interface Supplier {
  id: string
  name: string
  created_at: string
}

interface CatalogItem {
  id: string
  code: string
  kind: 'software' | 'hardware'
  name: string
  item_condition: 'new' | 'used' | null
  price: string
}

interface SupplierPriceRow {
  id: string
  supplier_id: string
  supplier: string
  price: string
  priced_on: string
  created_at: string
}

function itemLabel(item: CatalogItem): string {
  return item.item_condition ? `${item.name} (${item.item_condition})` : item.name
}

function PriceHistoryCard({
  item,
  version,
  canRecord,
  onRecord,
}: {
  item: CatalogItem | null
  version: number
  canRecord: boolean
  onRecord: () => void
}) {
  const url = item ? `/api/admin/suppliers/prices?item=${encodeURIComponent(item.id)}` : null
  const { data, loading, error, reload } = usePolling<{ history: SupplierPriceRow[] }>(url)

  useEffect(() => {
    if (version > 0) reload()
  }, [version, reload])

  const history = data?.history ?? []
  const latest = history.length > 0 ? history[history.length - 1] : null

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 p-5 pb-4">
        <div className="flex min-w-0 flex-1 items-start gap-3.5">
          {item && <ProductThumb name={item.name} kind={item.kind} size="md" />}
          <CardHeader
            title={item ? itemLabel(item) : 'Supplier price history'}
            sub={
              item
                ? `Selling price ${fmtMoney(item.price)} · ${history.length} dated ${history.length === 1 ? 'entry' : 'entries'}${latest ? ` · latest ${fmtMoney(latest.price)} from ${latest.supplier}` : ''}`
                : 'Import hardware items in the catalog first to track supplier prices.'
            }
          />
        </div>
        {item && (
          <Button size="sm" variant="secondary" icon={Plus} disabled={!canRecord} onClick={onRecord}>
            Record price
          </Button>
        )}
      </div>

      {!item ? (
        <EmptyState icon={Package}>No hardware items in the catalog yet.</EmptyState>
      ) : loading && !data ? (
        <div className="px-5 pb-5">
          <RowsLoading />
        </div>
      ) : error && !data ? (
        <div className="px-5 pb-5">
          <ErrorState message={error} onRetry={reload} />
        </div>
      ) : history.length === 0 ? (
        <EmptyState icon={History}>
          No supplier prices recorded for this item yet.
        </EmptyState>
      ) : (
        <>
          <ul className="space-y-2.5 px-4 pb-4 md:hidden">
            {history.map((row, idx) => {
              const isLatest = idx === history.length - 1
              return (
                <li key={row.id} className="rounded-2xl bg-surface p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-foreground">{row.supplier}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">Price date {fmtDate(row.priced_on)}</p>
                    </div>
                    <span className="flex-none font-semibold tabular-nums text-foreground">{fmtMoney(row.price)}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    {isLatest ? <Badge className="bg-accent-soft text-accent">Latest</Badge> : <span />}
                    <span className="text-xs text-muted-foreground">Recorded {fmtColombo(row.created_at)}</span>
                  </div>
                </li>
              )
            })}
          </ul>
          <div className={`hidden md:block ${tableCls.wrap}`}>
            <table className={tableCls.table}>
              <thead className={tableCls.head}>
                <tr>
                  <th className={tableCls.th}>Price date</th>
                  <th className={tableCls.th}>Supplier</th>
                  <th className={`${tableCls.th} text-right`}>Supplier price</th>
                  <th className={tableCls.th}>Recorded</th>
                </tr>
              </thead>
              <tbody>
                {history.map((row, idx) => {
                  const isLatest = idx === history.length - 1
                  return (
                    <tr key={row.id} className={tableCls.row}>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <span className="inline-flex items-center gap-2 text-foreground">
                          {fmtDate(row.priced_on)}
                          {isLatest && <Badge className="bg-accent-soft text-accent">Latest</Badge>}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 font-medium text-foreground">{row.supplier}</td>
                      <td className="px-5 py-3.5 text-right tabular-nums font-semibold whitespace-nowrap">
                        {fmtMoney(row.price)}
                      </td>
                      <td className="px-5 py-3.5 text-xs text-muted-foreground whitespace-nowrap">
                        {fmtColombo(row.created_at)}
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
  )
}

export default function SuppliersPage() {
  const suppliersRes = usePolling<{ suppliers: Supplier[] }>('/api/admin/suppliers')
  const catalogRes = usePolling<{ items: CatalogItem[] }>('/api/admin/catalog')

  const [selectedItemId, setSelectedItemId] = useState('')
  const [search, setSearch] = useState('')
  const [historyVersion, setHistoryVersion] = useState(0)

  const [supplierOpen, setSupplierOpen] = useState(false)
  const [supplierName, setSupplierName] = useState('')
  const [supplierError, setSupplierError] = useState('')

  const [priceOpen, setPriceOpen] = useState(false)
  const [priceSupplierId, setPriceSupplierId] = useState('')
  const [priceItemId, setPriceItemId] = useState('')
  const [priceAmount, setPriceAmount] = useState('')
  const [priceDate, setPriceDate] = useState('')
  const [priceError, setPriceError] = useState('')

  const [busy, setBusy] = useState(false)
  const [toast, say] = useToast()

  const suppliers = useMemo(() => suppliersRes.data?.suppliers ?? [], [suppliersRes.data])
  const hardwareItems = useMemo(
    () => (catalogRes.data?.items ?? []).filter((item) => item.kind === 'hardware'),
    [catalogRes.data],
  )
  const activeItem = useMemo(
    () => hardwareItems.find((item) => item.id === selectedItemId) ?? hardwareItems[0] ?? null,
    [hardwareItems, selectedItemId],
  )
  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return suppliers
    return suppliers.filter((s) => s.name.toLowerCase().includes(q))
  }, [suppliers, search])

  const openPriceModal = (presetSupplierId?: string) => {
    setPriceSupplierId(presetSupplierId ?? suppliers[0]?.id ?? '')
    setPriceItemId(activeItem?.id ?? hardwareItems[0]?.id ?? '')
    setPriceAmount('')
    setPriceDate(colomboDate(new Date()))
    setPriceError('')
    setPriceOpen(true)
  }

  const createSupplier = async () => {
    setBusy(true)
    setSupplierError('')
    try {
      await adminFetch('/api/admin/suppliers', {
        method: 'POST',
        body: JSON.stringify({ name: supplierName }),
      })
      setSupplierOpen(false)
      setSupplierName('')
      say('Supplier added')
      suppliersRes.reload()
    } catch (e) {
      setSupplierError(e instanceof Error ? e.message : 'Could not add the supplier')
    } finally {
      setBusy(false)
    }
  }

  const recordPrice = async () => {
    setBusy(true)
    setPriceError('')
    try {
      const res = await adminFetch<{ success: boolean; added: boolean }>('/api/admin/suppliers/prices', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: priceSupplierId,
          itemId: priceItemId,
          price: priceAmount,
          pricedOn: priceDate || undefined,
        }),
      })
      setSelectedItemId(priceItemId)
      setPriceOpen(false)
      setHistoryVersion((v) => v + 1)
      say(
        res.added
          ? 'Supplier price recorded'
          : 'Same price is already the latest on or before that date — no row added',
      )
    } catch (e) {
      setPriceError(e instanceof Error ? e.message : 'Could not record the price')
    } finally {
      setBusy(false)
    }
  }

  if ((suppliersRes.loading && !suppliersRes.data) || (catalogRes.loading && !catalogRes.data)) {
    return <Spinner />
  }
  if (suppliersRes.error && !suppliersRes.data) {
    return <ErrorState message={suppliersRes.error} onRetry={suppliersRes.reload} />
  }
  if (catalogRes.error && !catalogRes.data) {
    return <ErrorState message={catalogRes.error} onRetry={catalogRes.reload} />
  }

  const canRecord = suppliers.length > 0 && hardwareItems.length > 0
  const modalItem = hardwareItems.find((item) => item.id === priceItemId) ?? null

  return (
    <Page>
      <PageHeader title="Suppliers" sub="Hardware suppliers and dated supplier cost history.">
        <Button
          variant="secondary"
          icon={Truck}
          onClick={() => {
            setSupplierName('')
            setSupplierError('')
            setSupplierOpen(true)
          }}
        >
          Add supplier
        </Button>
        <Button icon={Plus} disabled={!canRecord} onClick={() => openPriceModal()}>
          Record price
        </Button>
      </PageHeader>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
        <StatCard
          hero
          label="Suppliers"
          value={suppliers.length}
          sub={suppliers.length === 0 ? 'Add your first hardware supplier' : 'Active supplier directory'}
          icon={Truck}
        />
        <StatCard
          label="Hardware items"
          value={hardwareItems.length}
          sub="From the price catalog"
          icon={Package}
        />
        <div className="sm:col-span-2 lg:col-span-1">
          <StatCard
            label="Selected item"
            value={activeItem ? fmtMoney(activeItem.price) : '—'}
            sub={activeItem ? `${itemLabel(activeItem)} selling price` : 'No hardware items imported'}
            icon={CalendarDays}
          />
        </div>
      </div>

      <div className="grid gap-3 sm:gap-4 xl:grid-cols-12">
        <Card className="overflow-hidden xl:col-span-4">
          <div className="space-y-3 p-5 pb-4">
            <CardHeader title="Supplier directory" sub={`${filteredSuppliers.length} of ${suppliers.length}`} />
            {suppliers.length > 0 && (
              <SearchInput value={search} onChange={setSearch} placeholder="Filter suppliers…" />
            )}
          </div>
          {suppliers.length === 0 ? (
            <EmptyState icon={Truck}>No suppliers yet. Add one with the button above.</EmptyState>
          ) : filteredSuppliers.length === 0 ? (
            <EmptyState icon={Truck}>No suppliers match that filter.</EmptyState>
          ) : (
            <>
              <ul className="space-y-2 px-4 pb-4 md:hidden">
                {filteredSuppliers.map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-3 rounded-2xl bg-surface p-3.5">
                    <div className="min-w-0">
                      <p className="font-medium text-foreground truncate">{s.name}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">Added {fmtDate(s.created_at)}</p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={hardwareItems.length === 0}
                      onClick={() => openPriceModal(s.id)}
                      className="h-10 flex-none"
                    >
                      Add price
                    </Button>
                  </li>
                ))}
              </ul>
              <div className={`hidden md:block ${tableCls.wrap}`}>
                <table className={tableCls.table}>
                  <thead className={tableCls.head}>
                    <tr>
                      <th className={tableCls.th}>Supplier</th>
                      <th className={tableCls.th}>Added</th>
                      <th className={tableCls.th}>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSuppliers.map((s) => (
                      <tr key={s.id} className={tableCls.row}>
                        <td className="px-5 py-3 font-medium text-foreground">{s.name}</td>
                        <td className="px-5 py-3 text-xs text-muted-foreground whitespace-nowrap">
                          {fmtDate(s.created_at)}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={hardwareItems.length === 0}
                            onClick={() => openPriceModal(s.id)}
                          >
                            Add price
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>

        <div className="min-w-0 space-y-3 sm:space-y-4 xl:col-span-8">
          {hardwareItems.length > 0 && (
            <Card className="space-y-4 p-4 sm:p-5">
              <div className="flex flex-col gap-3.5 sm:flex-row sm:items-center">
                {activeItem && <ProductThumb name={activeItem.name} kind={activeItem.kind} size="lg" descriptiveAlt />}
                <Field
                  label="Hardware item"
                  hint="Prices are returned in date order. Wrong prices are corrected by adding a newer row."
                  className="min-w-0 flex-1"
                >
                  <Select
                    value={activeItem?.id ?? ''}
                    onChange={setSelectedItemId}
                    ariaLabel="Select hardware item"
                  >
                    {hardwareItems.map((item) => (
                      <option key={item.id} value={item.id}>
                        {itemLabel(item)} — {fmtMoney(item.price)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <div className="scroll-thin flex gap-2 overflow-x-auto pb-1">
                {hardwareItems.map((item) => {
                  const isActive = item.id === activeItem?.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedItemId(item.id)}
                      aria-pressed={isActive}
                      className={`flex min-h-[52px] w-[195px] flex-none items-center gap-2.5 rounded-2xl p-2 text-left transition-colors ${
                        isActive
                          ? 'bg-accent-soft ring-2 ring-inset ring-accent'
                          : 'bg-surface ring-1 ring-inset ring-border hover:ring-accent'
                      }`}
                    >
                      <ProductThumb name={item.name} kind={item.kind} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-foreground">{item.name}</span>
                        <span className="block text-[11px] tabular-nums text-muted-foreground">
                          {fmtMoney(item.price)}
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </Card>
          )}

          <PriceHistoryCard
            key={activeItem?.id ?? 'none'}
            item={activeItem}
            version={historyVersion}
            canRecord={canRecord}
            onRecord={() => openPriceModal()}
          />
        </div>
      </div>

      <Modal open={supplierOpen} onClose={() => setSupplierOpen(false)} title="Add supplier">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void createSupplier()
          }}
        >
          <Field label="Supplier name">
            <Input
              value={supplierName}
              onChange={setSupplierName}
              placeholder="e.g. Ceylon POS Hardware"
              autoFocus
            />
          </Field>
          {supplierError && (
            <p role="alert" className="text-sm text-bad">
              {supplierError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setSupplierOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !supplierName.trim()}>
              {busy ? 'Saving…' : 'Add supplier'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={priceOpen} onClose={() => setPriceOpen(false)} title="Record supplier price">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void recordPrice()
          }}
        >
          <Field label="Supplier">
            <Select value={priceSupplierId} onChange={setPriceSupplierId}>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex items-end gap-3">
            {modalItem && <ProductThumb name={modalItem.name} kind={modalItem.kind} size="md" />}
            <Field label="Hardware item" className="min-w-0 flex-1">
              <Select value={priceItemId} onChange={setPriceItemId}>
                {hardwareItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {itemLabel(item)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Supplier price (Rs.)" hint='Text such as "42,500" or "42,500.00"'>
              <Input
                value={priceAmount}
                onChange={setPriceAmount}
                placeholder="42,500.00"
                autoFocus
              />
            </Field>
            <Field label="Price date" hint="Sri Lanka date (YYYY-MM-DD)">
              <Input type="date" value={priceDate} onChange={setPriceDate} />
            </Field>
          </div>
          {priceError && (
            <p role="alert" className="text-sm text-bad">
              {priceError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setPriceOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !priceSupplierId || !priceItemId || !priceAmount.trim()}>
              {busy ? 'Saving…' : 'Record price'}
            </Button>
          </div>
        </form>
      </Modal>

      <Toast toast={toast} />
    </Page>
  )
}
