'use client'

import { useState } from 'react'
import { ArrowDown, Package } from 'lucide-react'
import { Button, EmptyState, SearchInput, Segmented } from '@/components/ui'
import { ProductThumb } from '@/components/ProductThumb'
import { fmtMoney } from '@/lib/format.ts'

export interface CatalogItemOption {
  id: string
  code: string
  kind: 'software' | 'hardware'
  name: string
  item_condition: 'new' | 'used' | null
  price: string
}

type KindFilter = 'all' | 'software' | 'hardware'

const KIND_LABEL = { software: 'Software', hardware: 'Hardware' } as const

function ItemTile({ item, count, onAdd }: { item: CatalogItemOption; count: number; onAdd: () => void }) {
  return (
    <button
      type="button"
      onClick={onAdd}
      aria-label={`Add ${item.name}, ${fmtMoney(item.price)}${count ? `, ${count} added` : ''}`}
      className={`group relative flex min-h-[112px] flex-col rounded-2xl bg-card p-3 text-left shadow-card ring-inset transition-[transform,box-shadow] duration-150 select-none active:scale-[0.97] ${
        count ? 'ring-2 ring-accent' : 'ring-1 ring-border hover:ring-accent'
      }`}
    >
      <ProductThumb name={item.name} kind={item.kind} size="tile" hideIfMissing className="mb-2.5" />
      <span className="pr-6 text-[13px] font-medium leading-snug text-foreground">{item.name}</span>
      {item.item_condition === 'used' && <span className="mt-1 text-[11px] font-semibold text-warn">Used</span>}
      <span className="mt-auto pt-2 text-sm font-semibold tabular-nums text-foreground">{fmtMoney(item.price)}</span>
      {count > 0 && (
        <span className="btn-primary absolute right-2.5 top-2.5 z-10 grid h-6 min-w-6 place-items-center rounded-full px-1.5 text-xs font-semibold tabular-nums shadow-card">
          {count}
        </span>
      )}
    </button>
  )
}

/** Sticky mobile jump bar shown above tiles when items are selected. */
export function MobileBuilderSummaryBar({
  totalUnits,
  totalText,
  actionLabel,
  targetId,
}: {
  totalUnits: number
  totalText: string
  actionLabel: string
  targetId: string
}) {
  if (totalUnits <= 0) return null
  return (
    <div className="sticky top-2 z-20 flex items-center justify-between gap-3 rounded-2xl bg-card px-4 py-2.5 shadow-pop lg:hidden">
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">
          {totalUnits} {totalUnits === 1 ? 'item' : 'items'} selected
        </p>
        <p className="text-sm font-semibold tabular-nums text-foreground">{totalText}</p>
      </div>
      <Button
        size="sm"
        icon={ArrowDown}
        onClick={() => document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
        className="h-10 px-3.5"
      >
        {actionLabel}
      </Button>
    </div>
  )
}

/** POS-style searchable and filterable catalog tile picker used by Quotation and Invoice builders. */
export function CatalogTilePicker({
  id,
  catalog,
  countOf,
  onAdd,
  showKindFilter = true,
  emptyMessage = 'The catalog has no items yet. Import prices in Catalog first.',
}: {
  id: string
  catalog: CatalogItemOption[]
  countOf: (itemId: string) => number
  onAdd: (item: CatalogItemOption) => void
  showKindFilter?: boolean
  emptyMessage?: string
}) {
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<KindFilter>('all')

  const query = search.trim().toLowerCase()
  const shown = catalog.filter(
    (item) => (kind === 'all' || item.kind === kind) && (!query || item.name.toLowerCase().includes(query)),
  )

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <SearchInput value={search} onChange={setSearch} placeholder="Search items…" className="min-w-[200px] flex-1" />
        {showKindFilter && (
          <Segmented
            id={id}
            label="Show items"
            value={kind}
            onChange={setKind}
            options={[
              { id: 'all', label: 'All' },
              { id: 'software', label: 'Software' },
              { id: 'hardware', label: 'Hardware' },
            ]}
          />
        )}
      </div>

      {catalog.length === 0 ? (
        <EmptyState icon={Package}>{emptyMessage}</EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState icon={Package}>No items match this search.</EmptyState>
      ) : (
        (['software', 'hardware'] as const).map((group) => {
          const items = shown.filter((item) => item.kind === group)
          if (items.length === 0) return null
          return (
            <section key={group} className="space-y-2.5">
              <h2 className="text-sm font-semibold text-muted-foreground">{KIND_LABEL[group]}</h2>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(160px,1fr))] sm:gap-3">
                {items.map((item) => (
                  <ItemTile key={item.id} item={item} count={countOf(item.id)} onAdd={() => onAdd(item)} />
                ))}
              </div>
            </section>
          )
        })
      )}
    </div>
  )
}
