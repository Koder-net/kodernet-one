// The document buttons on quotations and invoices. `base` is the record's API path.
import { adminFetch } from '@/components/ui'

export function downloadDocument(base: string, format: 'pdf' | 'word'): void {
  window.open(`${base}/${format === 'pdf' ? 'pdf' : 'doc'}`, '_blank', 'noopener,noreferrer')
}

/** Opens the Google Doc in a new tab, making it first when needed. Says whether it was made now. */
export async function openGoogleDoc(base: string): Promise<{ created: boolean }> {
  // The tab is opened now, while the click still counts: browsers block one opened later.
  const tab = window.open('', '_blank')
  if (tab) tab.opener = null
  try {
    const res = await adminFetch<{ url: string; created: boolean }>(`${base}/doc`, { method: 'POST' })
    if (tab) tab.location.href = res.url
    else window.location.assign(res.url)
    return { created: res.created }
  } catch (error) {
    tab?.close()
    throw error
  }
}
