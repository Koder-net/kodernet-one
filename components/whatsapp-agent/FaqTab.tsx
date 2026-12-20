'use client'

import { useState } from 'react'
import { usePolling } from '@/components/hooks'
import { BookOpen, Download, RefreshCw } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorState,
  RowsLoading,
  adminFetch,
  tableCls,
} from '@/components/ui'
import { fmtColombo } from '@/lib/format.ts'
import type { FaqEntry, FaqImportPreview } from './types.ts'

const LANGUAGE_LABEL: Record<string, string> = {
  en: 'English',
  si: 'Sinhala',
  ta: 'Tamil',
  singlish: 'Singlish',
  other: 'Other',
}

type FaqResponse = {
  entries: FaqEntry[]
  sheets_configured: boolean
  can_configure: boolean
}

export default function FaqTab({ say }: { say: (msg: string) => void }) {
  const { data, loading, error, reload } = usePolling<FaqResponse>('/api/admin/whatsapp-agent/faq', 30000)
  const [preview, setPreview] = useState<FaqImportPreview | null>(null)
  const [busy, setBusy] = useState<'check' | 'commit' | null>(null)
  const [importError, setImportError] = useState('')

  const entries = data?.entries ?? []
  const canConfigure = data?.can_configure === true

  const checkSheet = async () => {
    setBusy('check')
    setImportError('')
    try {
      const result = await adminFetch<FaqImportPreview>('/api/admin/whatsapp-agent/faq/import', {
        method: 'POST',
        body: JSON.stringify({ commit: false }),
      })
      setPreview(result)
      say(
        result.rows.length === 0
          ? 'The FAQ tab gave no usable rows'
          : `Found ${result.rows.length} FAQ row${result.rows.length === 1 ? '' : 's'} in “${result.tab}”`,
      )
    } catch (e) {
      setImportError(e instanceof Error ? e.message : 'Could not read the FAQ tab')
    } finally {
      setBusy(null)
    }
  }

  const commitImport = async () => {
    if (!preview || preview.rows.length === 0) return
    if (!confirm(`Import ${preview.rows.length} FAQ rows? Sheet rows that are no longer in the tab will be hidden.`)) return
    setBusy('commit')
    setImportError('')
    try {
      const result = await adminFetch<FaqImportPreview>('/api/admin/whatsapp-agent/faq/import', {
        method: 'POST',
        body: JSON.stringify({ commit: true }),
      })
      setPreview(result)
      say(
        `Imported ${result.imported ?? result.rows.length} rows${result.hidden ? `, hid ${result.hidden} removed rows` : ''}`,
      )
      reload()
    } catch (e) {
      setImportError(e instanceof Error ? e.message : 'Could not import the FAQ')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <CardHeader
            title="Import FAQ & sales facts from the Google Sheet"
            sub="Reads the tab named “FAQ” (or “FAQ & Sales Facts”) in the same spreadsheet as the price list. Columns are matched by header: Code, Topic, Question, Answer, Language, Enabled."
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              icon={RefreshCw}
              disabled={!canConfigure || busy !== null}
              onClick={() => void checkSheet()}
            >
              {busy === 'check' ? 'Checking…' : 'Check the sheet'}
            </Button>
            {preview && preview.rows.length > 0 && (
              <Button icon={Download} disabled={!canConfigure || busy !== null} onClick={() => void commitImport()}>
                {busy === 'commit' ? 'Importing…' : `Import ${preview.rows.length} row${preview.rows.length === 1 ? '' : 's'}`}
              </Button>
            )}
          </div>
        </div>
        {data && !data.sheets_configured && (
          <p className="rounded-2xl bg-alert/10 px-4 py-3 text-xs text-alert ring-1 ring-inset ring-alert/25">
            Google Sheets is not configured on this server (GOOGLE_SHEETS_SPREADSHEET_ID and
            GOOGLE_SERVICE_ACCOUNT_JSON). The Catalog import uses the same settings.
          </p>
        )}
        {data && !data.can_configure && (
          <p className="rounded-2xl bg-field px-4 py-3 text-xs text-muted-foreground ring-1 ring-inset ring-border">
            Only owners and admins import the FAQ. You can still read the stored entries below.
          </p>
        )}
        {importError && <ErrorState message={importError} />}

        {preview && (
          <div className="space-y-3 rounded-2xl bg-surface p-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium text-foreground">Tab: {preview.tab}</span>
              <Badge className={preview.rows.length > 0 ? 'bg-ok/12 text-ok' : 'bg-warn/12 text-warn'}>
                {preview.rows.length} valid row{preview.rows.length === 1 ? '' : 's'}
              </Badge>
              {preview.issues.length > 0 && (
                <Badge className="bg-alert/12 text-alert">
                  {preview.issues.length} row{preview.issues.length === 1 ? '' : 's'} skipped
                </Badge>
              )}
              {!preview.dryRun && typeof preview.imported === 'number' && (
                <Badge className="bg-accent-soft text-accent">
                  Imported {preview.imported}
                  {preview.hidden ? `, hid ${preview.hidden}` : ''}
                </Badge>
              )}
            </div>
            {preview.issues.length > 0 && (
              <ul className="space-y-1 rounded-xl bg-alert/10 px-3.5 py-2.5 text-xs text-alert">
                {preview.issues.slice(0, 12).map((issue, index) => (
                  <li key={`${issue.rowNumber}-${index}`}>
                    Row {issue.rowNumber}: {issue.reason}
                  </li>
                ))}
                {preview.issues.length > 12 && <li>…and {preview.issues.length - 12} more</li>}
              </ul>
            )}
            {preview.rows.length > 0 && (
              <div className={`${tableCls.wrap} rounded-xl bg-card`}>
                <table className={tableCls.table}>
                  <thead className={tableCls.head}>
                    <tr>
                      <th className={tableCls.th}>Topic</th>
                      <th className={tableCls.th}>Question</th>
                      <th className={tableCls.th}>Answer</th>
                      <th className={tableCls.th}>Language</th>
                      <th className={tableCls.th}>Enabled</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.slice(0, 50).map((row) => (
                      <tr key={row.code} className={tableCls.row}>
                        <td className="px-5 py-2.5 text-xs text-muted-foreground whitespace-nowrap">{row.topic}</td>
                        <td className="max-w-[220px] px-5 py-2.5 text-xs text-foreground">{row.question}</td>
                        <td className="max-w-[320px] px-5 py-2.5 text-xs text-muted-foreground">{row.answer}</td>
                        <td className="px-5 py-2.5 text-xs text-muted-foreground whitespace-nowrap">
                          {LANGUAGE_LABEL[row.language] ?? row.language}
                        </td>
                        <td className="px-5 py-2.5">
                          <Badge className={row.enabled ? 'bg-ok/12 text-ok' : 'bg-field text-muted-foreground'}>
                            {row.enabled ? 'Yes' : 'No'}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {preview.rows.length > 50 && (
                  <p className="px-5 py-2.5 text-xs text-muted-foreground">
                    Showing the first 50 of {preview.rows.length} rows. All of them will be imported.
                  </p>
                )}
              </div>
            )}
            {preview.rows.length === 0 && (
              <p className="text-xs text-muted-foreground">
                No usable rows were found. Check the tab name and that the header row contains Code, Topic, Question,
                Answer, Language and Enabled.
              </p>
            )}
          </div>
        )}
      </Card>

      <Card className="overflow-hidden">
        <div className="p-4 pb-2 sm:p-5 sm:pb-2">
          <CardHeader
            title="Stored FAQ entries"
            sub={`${entries.filter((e) => e.enabled).length} enabled of ${entries.length}. The bot only reads enabled rows.`}
          />
        </div>
        {loading && !data ? (
          <div className="p-5 pt-2">
            <RowsLoading rows={4} label="Loading FAQ entries…" />
          </div>
        ) : error && !data ? (
          <div className="p-5 pt-2">
            <ErrorState message={error} onRetry={reload} />
          </div>
        ) : entries.length === 0 ? (
          <EmptyState icon={BookOpen}>
            No FAQ entries yet. Add a “FAQ” tab to the price sheet and import it above.
          </EmptyState>
        ) : (
          <div className={tableCls.wrap}>
            <table className={tableCls.table}>
              <thead className={tableCls.head}>
                <tr>
                  <th className={tableCls.th}>Topic</th>
                  <th className={tableCls.th}>Question</th>
                  <th className={tableCls.th}>Answer</th>
                  <th className={tableCls.th}>Language</th>
                  <th className={tableCls.th}>Status</th>
                  <th className={tableCls.th}>Source</th>
                  <th className={tableCls.th}>Updated</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id} className={tableCls.row}>
                    <td className="px-5 py-3 text-xs text-muted-foreground whitespace-nowrap">{entry.topic}</td>
                    <td className="max-w-[240px] px-5 py-3 text-sm text-foreground">
                      <span className="block">{entry.question}</span>
                      <span className="block font-mono text-[11px] text-faint">{entry.code}</span>
                    </td>
                    <td className="max-w-[360px] px-5 py-3 text-xs text-muted-foreground">
                      <span className="line-clamp-3 whitespace-pre-wrap">{entry.answer}</span>
                    </td>
                    <td className="px-5 py-3 text-xs text-muted-foreground whitespace-nowrap">
                      {LANGUAGE_LABEL[entry.language] ?? entry.language}
                    </td>
                    <td className="px-5 py-3">
                      <Badge className={entry.enabled ? 'bg-ok/12 text-ok' : 'bg-field text-muted-foreground'}>
                        {entry.enabled ? 'Enabled' : 'Hidden'}
                      </Badge>
                    </td>
                    <td className="px-5 py-3 text-xs text-muted-foreground whitespace-nowrap">{entry.source}</td>
                    <td className="px-5 py-3 text-xs text-muted-foreground whitespace-nowrap">
                      {fmtColombo(entry.updated_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
