import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor, isAuthorized } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { getInvoiceDocument, setInvoiceDoc } from '@/lib/db/invoices.ts'
import { buildInvoiceContent } from '@/lib/sales/document-content.ts'
import { renderDocumentDocx } from '@/lib/sales/document-docx.ts'
import { sanitizeDocumentFilename } from '@/lib/sales/document-pdf.ts'
import { contentHash, googleDocUrl, openOrCreateDoc, readDriveConfig } from '@/lib/google/drive.ts'
import { DOCX_TYPE, clientIp, download, fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** The invoice as a Word file, in the same layout as the Google Doc. Needs no Google setup. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAuthorized(req))) return unauthorized()

  const { id } = await ctx.params
  const invoice = await getInvoiceDocument(getPool(), id)
  if (!invoice) return fail('There is no such invoice', 404)

  const filename = sanitizeDocumentFilename('Invoice', invoice.customerName, invoice.number)
  return download(renderDocumentDocx(buildInvoiceContent(invoice)), DOCX_TYPE, filename.replace(/\.pdf$/, '.docx'))
}

/** Opens the invoice's Google Doc, making a new one when a payment or a void has changed what it says. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const invoice = await getInvoiceDocument(getPool(), id)
  if (!invoice) return fail('There is no such invoice', 404)

  const drive = readDriveConfig(process.env)
  if (!drive.ok) return fail(drive.reason, 409)

  const content = buildInvoiceContent(invoice)
  const hash = contentHash(content)
  const doc = await openOrCreateDoc(drive.config, { fetch }, {
    folder: 'Kodernet Invoices',
    name: `Invoice ${invoice.number} - ${invoice.customerName}`,
    existingId: invoice.googleDocHash === hash ? invoice.googleDocId : null,
    docx: () => renderDocumentDocx(content),
  })
  if (!doc.ok) return fail(doc.reason, 502)

  if (doc.created) {
    await setInvoiceDoc(getPool(), id, doc.id, hash)
    await logAdminAction(actor.id, 'invoice_doc_create', id, {}, clientIp(req.headers))
  }
  return ok({ success: true, url: googleDocUrl(doc.id), created: doc.created })
}
