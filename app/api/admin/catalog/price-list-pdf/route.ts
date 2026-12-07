import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { getPool } from '@/lib/db.ts'
import { isAuthorized } from '@/lib/auth.ts'
import { listCatalogWithPackages } from '@/lib/db/catalog-packages.ts'
import { matchProductImage } from '@/lib/catalog/product-images.ts'
import { priceListFilename, renderPriceListPdfBytes } from '@/lib/catalog/price-list-pdf.ts'
import { download, preflight, unauthorized } from '@/lib/http.ts'

export async function OPTIONS() {
  return preflight()
}

async function loadProductImages(origin: string, imagePaths: Set<string>): Promise<Map<string, Uint8Array>> {
  const map = new Map<string, Uint8Array>()
  await Promise.all(
    [...imagePaths].map(async (imgPath) => {
      const rel = imgPath.replace(/^\/+/, '')
      const fullPath = path.join(process.cwd(), 'public', rel)
      try {
        const bytes = await readFile(fullPath)
        map.set(imgPath, new Uint8Array(bytes))
      } catch {
        // Fallback for serverless bundles that do not trace public/ assets onto disk.
        try {
          const res = await fetch(new URL(imgPath, origin))
          if (res.ok) {
            map.set(imgPath, new Uint8Array(await res.arrayBuffer()))
          }
        } catch {
          // Skip missing image gracefully so the PDF still downloads.
        }
      }
    }),
  )
  return map
}

/** Downloads the live catalog & custom packages as a branded A4 PDF with product images. */
export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) return unauthorized()

  const items = await listCatalogWithPackages(getPool())
  const neededImages = new Set<string>()
  for (const item of items) {
    if (item.kind === 'hardware') {
      const matched = matchProductImage(item.name, { kind: 'hardware' })
      if (matched) neededImages.add(matched)
    } else if (item.kind === 'package') {
      for (const sub of item.packageItems ?? []) {
        const matched = matchProductImage(sub.name, { kind: sub.kind })
        if (matched) neededImages.add(matched)
      }
    }
  }

  const imagesByPath = await loadProductImages(req.nextUrl.origin, neededImages)
  const now = new Date()
  const bytes = renderPriceListPdfBytes({ items, imagesByPath, generatedAt: now })
  return download(bytes, 'application/pdf', priceListFilename(now))
}
