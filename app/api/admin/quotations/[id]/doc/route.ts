import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { getActor, isAuthorized } from '@/lib/auth.ts'
import { logAdminAction } from '@/lib/audit.ts'
import { getQuotationDetail, setQuotationDoc } from '@/lib/db/quotations.ts'
import { buildQuotationContent, quotationReference } from '@/lib/sales/document-content.ts'
import { renderDocumentDocx } from '@/lib/sales/document-docx.ts'
import { sanitizeDocumentFilename } from '@/lib/sales/document-pdf.ts'
import { contentHash, googleDocUrl, openOrCreateDoc, readDriveConfig } from '@/lib/google/drive.ts'
import { DOCX_TYPE, clientIp, download, fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** The quotation as a Word file, in the same layout as the Google Doc. Needs no Google setup. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAuthorized(req))) return unauthorized()

  const { id } = await ctx.params
  const quotation = await getQuotationDetail(getPool(), id)
  if (!quotation) return fail('Quotation not found', 404)

  const filename = sanitizeDocumentFilename('Quotation', quotation.customerName, quotationReference(quotation))
  return download(renderDocumentDocx(buildQuotationContent(quotation)), DOCX_TYPE, filename.replace(/\.pdf$/, '.docx'))
}

/** Opens the quotation's Google Doc in the owner's Drive, making one if the quotation has changed. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const actor = await getActor(req)
  if (!actor) return unauthorized()

  const { id } = await ctx.params
  const quotation = await getQuotationDetail(getPool(), id)
  if (!quotation) return fail('Quotation not found', 404)

  const drive = readDriveConfig(process.env)
  if (!drive.ok) return fail(drive.reason, 409)

  const content = buildQuotationContent(quotation)
  const hash = contentHash(content)
  const doc = await openOrCreateDoc(drive.config, { fetch }, {
    folder: 'Kodernet Quotations',
    name: `Quotation ${quotationReference(quotation)} - ${quotation.customerName}`,
    existingId: quotation.googleDocHash === hash ? quotation.googleDocId : null,
    docx: () => renderDocumentDocx(content),
  })
  if (!doc.ok) return fail(doc.reason, 502)

  if (doc.created) {
    await setQuotationDoc(getPool(), id, doc.id, hash)
    await logAdminAction(actor.id, 'quotation_doc_create', id, {}, clientIp(req.headers))
  }
  return ok({ success: true, url: googleDocUrl(doc.id), created: doc.created })
}
