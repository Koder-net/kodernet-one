import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { isAuthorized } from '@/lib/auth.ts'
import { getQuotationDetail } from '@/lib/db/quotations.ts'
import { renderQuotationPdfBytes, sanitizeQuoteFilename } from '@/lib/sales/quotation-pdf.ts'
import { CORS, fail, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Exports a quotation as an A4 PDF matching exact QT1 totals. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAuthorized(req))) return unauthorized()

  const { id } = await ctx.params
  const quotation = await getQuotationDetail(getPool(), id)
  if (!quotation) return fail('Quotation not found', 404)

  const bytes = renderQuotationPdfBytes(quotation)
  const filename = sanitizeQuoteFilename(quotation.customerName, quotation.id)

  return new Response(Buffer.from(bytes), {
    status: 200,
    headers: {
      ...CORS,
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  })
}
