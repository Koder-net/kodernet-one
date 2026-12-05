'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { motion } from 'motion/react'
import { Play, ScrollText } from 'lucide-react'
import { usePolling } from '@/components/hooks'
import {
  Card,
  StatCard,
  Badge,
  Button,
  Select,
  RowsLoading,
  EmptyState,
  Page,
  PageHeader,
  ErrorState,
  Segmented,
  SearchInput,
} from '@/components/ui'
import { fmtDateTime, LEVEL_STYLE } from '@/lib/format.ts'

interface LogRow {
  id: number
  machine_id: string
  level: string
  category: string | null
  message: string
  meta: unknown
  created_at: string
  pos_created_at: string | null
  hostname: string | null
  nickname: string | null
}

interface LogResponse {
  logs: LogRow[]
  counts: { total: number; critical: number; errors: number; warnings: number }
}

type Level = 'all' | 'critical' | 'error' | 'warn' | 'info' | 'debug'

const LEVELS: { id: Level; label: string }[] = [
  { id: 'all', label: 'All levels' },
  { id: 'critical', label: 'Critical' },
  { id: 'error', label: 'Error' },
  { id: 'warn', label: 'Warning' },
  { id: 'info', label: 'Info' },
  { id: 'debug', label: 'Debug' },
]

export default function LogsPage() {
  const [level, setLevel] = useState<Level>('all')
  const [category, setCategory] = useState('all')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [live, setLive] = useState(true)

  // Wait for a pause in typing before asking the server again.
  useEffect(() => {
    const t = window.setTimeout(() => setSearch(searchInput.trim()), 300)
    return () => window.clearTimeout(t)
  }, [searchInput])

  const qs = new URLSearchParams()
  if (level !== 'all') qs.set('level', level)
  if (category !== 'all') qs.set('category', category)
  if (search) qs.set('search', search)

  const { data, loading, error, reload } = usePolling<LogResponse>(
    `/api/admin/logs?${qs.toString()}`,
    live ? 10_000 : 0,
  )

  return (
    <Page>
      <PageHeader
        title="Live Logs"
        sub={live ? 'Events from the whole fleet. Refreshes every 10 seconds.' : 'Events from the whole fleet. Paused.'}
      >
        <Button variant="secondary" onClick={() => setLive((v) => !v)} className={live ? 'text-ok' : ''}>
          {live ? (
            <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
              <motion.span
                className="absolute inset-0 rounded-full bg-ok"
                animate={{ scale: [1, 1.9], opacity: [0.6, 0] }}
                transition={{ duration: 1.4, repeat: Infinity, ease: 'easeOut' }}
              />
              <span className="relative h-2.5 w-2.5 rounded-full bg-ok" />
            </span>
          ) : (
            <Play className="h-4 w-4" aria-hidden="true" />
          )}
          {live ? 'Pause updates' : 'Resume updates'}
        </Button>
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard hero label="Last 24 hours" value={data?.counts.total ?? 0} sub="All levels" />
        <StatCard label="Critical" value={data?.counts.critical ?? 0} color="text-bad" sub="Last 24 hours" />
        <StatCard label="Errors" value={data?.counts.errors ?? 0} color="text-alert" sub="Last 24 hours" />
        <StatCard label="Warnings" value={data?.counts.warnings ?? 0} color="text-warn" sub="Last 24 hours" />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <SearchInput
          value={searchInput}
          onChange={setSearchInput}
          placeholder="Search messages"
          className="w-full sm:w-72"
        />
        <Segmented id="log-level" label="Filter by level" options={LEVELS} value={level} onChange={setLevel} />
        <Select value={category} onChange={setCategory} ariaLabel="Filter by category" className="rounded-full">
          <option value="all">All categories</option>
          <option value="system">System</option>
          <option value="auth">Auth</option>
          <option value="sale">Sale</option>
          <option value="print">Print</option>
          <option value="license">License</option>
          <option value="error">Error</option>
          <option value="sync">Sync</option>
        </Select>
      </div>

      {error && <ErrorState message={error} onRetry={reload} />}

      <Card className="overflow-hidden">
        {loading && !data ? (
          <div className="p-5">
            <RowsLoading rows={8} />
          </div>
        ) : (
          <>
            <ol className="scroll-thin max-h-[70dvh] divide-y divide-border overflow-y-auto">
              {(data?.logs ?? []).map((l) => (
                <li
                  key={l.id}
                  className="grid grid-cols-[auto_1fr] items-start gap-x-3 gap-y-1 px-5 py-3 text-sm transition-colors hover:bg-accent-soft/60 md:grid-cols-[150px_76px_140px_72px_1fr]"
                >
                  <span className="font-mono text-xs leading-5 text-faint">
                    {fmtDateTime(l.pos_created_at ?? l.created_at)}
                  </span>
                  <span className="justify-self-end md:justify-self-start">
                    <Badge className={LEVEL_STYLE[l.level]}>{l.level}</Badge>
                  </span>
                  <Link
                    href={`/installations/${l.machine_id}`}
                    className="truncate text-xs leading-5 text-muted-foreground hover:text-accent"
                  >
                    {l.nickname ?? l.hostname ?? `${l.machine_id.slice(0, 10)}…`}
                  </Link>
                  <span className="truncate text-xs leading-5 text-faint">{l.category ?? ''}</span>
                  <span className="col-span-2 min-w-0 break-words text-foreground md:col-span-1">{l.message}</span>
                </li>
              ))}
            </ol>
            {(data?.logs.length ?? 0) === 0 && (
              <EmptyState icon={ScrollText}>No log entries match these filters.</EmptyState>
            )}
          </>
        )}
      </Card>
    </Page>
  )
}
