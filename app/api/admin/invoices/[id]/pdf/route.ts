import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { isAuthorized } from '@/lib/auth.ts'
import { getInvoiceDocument } from '@/lib/db/invoices.ts'
import { buildInvoiceContent } from '@/lib/sales/document-content.ts'
import { renderDocumentPdfBytes, sanitizeDocumentFilename } from '@/lib/sales/document-pdf.ts'
import { download, fail, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** The invoice as an A4 PDF on the letterhead, with the payments recorded so far. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAuthorized(req))) return unauthorized()

  const { id } = await ctx.params
  const invoice = await getInvoiceDocument(getPool(), id)
  if (!invoice) return fail('There is no such invoice', 404)

  const filename = sanitizeDocumentFilename('Invoice', invoice.customerName, invoice.number)
  return download(renderDocumentPdfBytes(buildInvoiceContent(invoice)), 'application/pdf', filename)
}
