'use client'

import { useState } from 'react'
import { usePolling } from '@/components/hooks'
import { Card, StatCard, Badge, Button, Modal, Spinner, EmptyState, adminFetch } from '@/components/ui'
import { fmtColombo, fmtMoney } from '@/lib/format.ts'

interface Item {
  id: string
  code: string
  kind: 'software' | 'hardware'
  name: string
  item_condition: 'new' | 'used' | null
  description: string
  price: string
  updated_at: string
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
  if (issues.length === 0) return <p className="text-sm text-gray-500">No problems found.</p>
  return (
    <ul className="space-y-1 text-sm text-yellow-300">
      {issues.map((issue, index) => (
        <li key={index}>
          {issue.tab}
          {issue.rowNumber > 0 && `, row ${issue.rowNumber}`}: {issue.reason}
        </li>
      ))}
    </ul>
  )
}

function HistoryTable({ rows, showName }: { rows: HistoryRow[]; showName: boolean }) {
  if (rows.length === 0) return <EmptyState>No price history yet.</EmptyState>
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-gray-400 text-xs uppercase tracking-wide border-b border-gray-800">
          {showName && <th className="text-left px-5 py-3">Item</th>}
          <th className="text-right px-5 py-3">From</th>
          <th className="text-right px-5 py-3">To</th>
          <th className="text-left px-5 py-3">When</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} className="border-b border-gray-800/70">
            {showName && <td className="px-5 py-2 text-gray-300">{row.name}</td>}
            <td className="px-5 py-2 text-right tabular-nums text-gray-500">
              {row.old_price === null ? 'new item' : fmtMoney(row.old_price)}
            </td>
            <td className="px-5 py-2 text-right tabular-nums">{fmtMoney(row.new_price)}</td>
            <td className="px-5 py-2 text-xs text-gray-500">{fmtColombo(row.changed_at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function ItemHistory({ item }: { item: Item }) {
  const { data, loading, error } = usePolling<{ history: HistoryRow[] }>(
    `/api/admin/catalog?item=${encodeURIComponent(item.id)}`
  )
  if (loading && !data) return <Spinner />
  if (error) return <p className="text-red-400">{error}</p>
  return <HistoryTable rows={data?.history ?? []} showName={false} />
}

export default function CatalogPage() {
  const { data, loading, error, reload } = usePolling<Catalog>('/api/admin/catalog')
  const [selected, setSelected] = useState<Item | null>(null)
  const [preview, setPreview] = useState<ImportAnswer | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const runImport = async (commit: boolean) => {
    setBusy(true)
    setMsg('')
    try {
      const answer = await adminFetch<ImportAnswer>('/api/admin/catalog/import', {
        method: 'POST',
        body: JSON.stringify({ commit }),
      })
      if (commit) {
        setPreview(null)
        setMsg(
          `Imported ${answer.items.length} items: ${answer.changes.added.length} new, ` +
            `${answer.changes.priceChanged.length} price changes.`
        )
        reload()
      } else {
        setPreview(answer)
      }
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Import failed')
    } finally {
      setBusy(false)
    }
  }

  if (loading && !data) return <Spinner />
  if (error) return <p className="text-red-400">{error}</p>

  const items = data?.items ?? []
  const lastRun = data?.lastRun ?? null

  return (
    <div className="space-y-5">
      <div className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold">Catalog</h1>
          <p className="text-sm text-gray-500">Selling prices, imported from the price sheet</p>
        </div>
        <Button onClick={() => runImport(false)} disabled={busy}>
          {busy ? 'Working…' : 'Check the sheet'}
        </Button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        <StatCard label="Software" value={items.filter((i) => i.kind === 'software').length} />
        <StatCard label="Hardware" value={items.filter((i) => i.kind === 'hardware').length} />
        <StatCard
          label="Last import"
          value={<span className="text-lg">{lastRun ? fmtColombo(lastRun.created_at) : 'Never'}</span>}
          sub={lastRun && `${lastRun.items_added} new, ${lastRun.prices_changed} price changes`}
        />
      </div>

      {msg && (
        <Card className="p-3 px-4">
          <p className="text-sm text-gray-300">{msg}</p>
        </Card>
      )}

      <Card className="overflow-hidden">
        {items.length === 0 ? (
          <EmptyState>No items yet. Check the sheet, then import it.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-gray-400 text-xs uppercase tracking-wide border-b border-gray-800">
                  <th className="text-left px-5 py-3">Item</th>
                  <th className="text-left px-5 py-3">Kind</th>
                  <th className="text-right px-5 py-3">Price</th>
                  <th className="text-left px-5 py-3">Updated</th>
                  <th className="px-5 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="border-b border-gray-800/70 hover:bg-gray-800/40">
                    <td className="px-5 py-3">
                      <div className="text-gray-200">{item.name}</div>
                      {item.description && (
                        <div className="text-xs text-gray-600 whitespace-pre-line">{item.description}</div>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <Badge className="text-gray-300 bg-gray-500/15 ring-1 ring-gray-500/30">
                        {item.item_condition ? `${item.kind}, ${item.item_condition}` : item.kind}
                      </Badge>
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums whitespace-nowrap">{fmtMoney(item.price)}</td>
                    <td className="px-5 py-3 text-xs text-gray-500">{fmtColombo(item.updated_at)}</td>
                    <td className="px-5 py-3 text-right">
                      <Button variant="ghost" onClick={() => setSelected(item)}>
                        History
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="p-5 space-y-2">
        <h2 className="font-semibold">Problems in the last import</h2>
        {lastRun ? <IssueList issues={lastRun.issues} /> : <p className="text-sm text-gray-500">No import yet.</p>}
      </Card>

      <Card className="overflow-hidden">
        <h2 className="font-semibold px-5 pt-5">Recent price changes</h2>
        <HistoryTable rows={data?.history ?? []} showName />
      </Card>

      <Modal open={selected !== null} onClose={() => setSelected(null)} title={selected?.name ?? ''}>
        {selected && <ItemHistory item={selected} />}
      </Modal>

      <Modal open={preview !== null} onClose={() => setPreview(null)} title="What an import would change">
        {preview && (
          <div className="space-y-4 text-sm">
            <p className="text-gray-300">
              {preview.items.length} items in the sheet: {preview.changes.added.length} new,{' '}
              {preview.changes.priceChanged.length} price changes, {preview.changes.detailsChanged.length} other
              changes, {preview.changes.unchanged} unchanged.
            </p>
            {preview.changes.priceChanged.length > 0 && (
              <ul className="space-y-1">
                {preview.changes.priceChanged.map((change) => (
                  <li key={change.code}>
                    {change.code}: {fmtMoney(change.from)} to {fmtMoney(change.to)}
                  </li>
                ))}
              </ul>
            )}
            {preview.changes.notInSheet.length > 0 && (
              <p className="text-gray-500">
                Stored but not in the sheet, so left as they are: {preview.changes.notInSheet.join(', ')}
              </p>
            )}
            <IssueList issues={preview.issues} />
            <Button onClick={() => runImport(true)} disabled={busy || preview.items.length === 0}>
              {busy ? 'Importing…' : 'Import now'}
            </Button>
          </div>
        )}
      </Modal>
    </div>
  )
}
