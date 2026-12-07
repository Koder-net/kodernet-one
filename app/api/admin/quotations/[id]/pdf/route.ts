import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { isAuthorized } from '@/lib/auth.ts'
import { getQuotationDetail } from '@/lib/db/quotations.ts'
import { buildQuotationContent, quotationReference } from '@/lib/sales/document-content.ts'
import { renderDocumentPdfBytes, sanitizeDocumentFilename } from '@/lib/sales/document-pdf.ts'
import { download, fail, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Exports a quotation as an A4 PDF on the letterhead, with exact QT1 totals. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAuthorized(req))) return unauthorized()

  const { id } = await ctx.params
  const quotation = await getQuotationDetail(getPool(), id)
  if (!quotation) return fail('Quotation not found', 404)

  const filename = sanitizeDocumentFilename('Quotation', quotation.customerName, quotationReference(quotation))
  return download(renderDocumentPdfBytes(buildQuotationContent(quotation)), 'application/pdf', filename)
}
