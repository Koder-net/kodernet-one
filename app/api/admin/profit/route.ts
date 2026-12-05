import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { isAuthorized } from '@/lib/auth.ts'
import { parseProfitMonth } from '@/lib/finance/profit.ts'
import { loadMonthlyProfitReport } from '@/lib/db/profit.ts'
import { fail, ok, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

/** Monthly cash-basis Profit by product line with FIFO hardware COGS (FN3, FN4; D10, D11). */
export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) return unauthorized()

  const parsed = parseProfitMonth(req.nextUrl.searchParams.get('month'), new Date())
  if (!parsed.ok) return fail(parsed.reason)

  const report = await loadMonthlyProfitReport(getPool(), parsed.value)
  return ok({ report })
}
