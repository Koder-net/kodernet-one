'use client'

import { matchProductImage } from '@/lib/catalog/product-images.ts'
import { priceListFilename, renderPriceListPdfBytes } from '@/lib/catalog/price-list-pdf.ts'
import type { UnifiedCatalogRow } from '@/lib/db/catalog-packages.ts'

const STUDIO_BG = '#f4f6f4'
const THUMB_PX = 256

/**
 * Loads a transparent WebP product photo in the browser, composites it onto the
 * clean `#f4f6f4` studio background via canvas (avoiding jsPDF's VP8L alpha bugs),
 * and returns compact JPEG bytes for crisp PDF embedding.
 */
async function flattenProductImageToJpeg(imgPath: string): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    const img = new window.Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = THUMB_PX
      canvas.height = THUMB_PX
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        resolve(null)
        return
      }
      ctx.fillStyle = STUDIO_BG
      ctx.fillRect(0, 0, THUMB_PX, THUMB_PX)

      const scale = Math.min(THUMB_PX / img.naturalWidth, THUMB_PX / img.naturalHeight)
      const w = img.naturalWidth * scale
      const h = img.naturalHeight * scale
      ctx.drawImage(img, (THUMB_PX - w) / 2, (THUMB_PX - h) / 2, w, h)

      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(null)
            return
          }
          void blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)))
        },
        'image/jpeg',
        0.92,
      )
    }
    img.onerror = () => resolve(null)
    img.src = imgPath
  })
}

/** Generates and downloads the Price List PDF in the browser with clean composited product images. */
export async function downloadCatalogPriceListPdf(items: readonly UnifiedCatalogRow[]): Promise<void> {
  const needed = new Set<string>()
  for (const item of items) {
    if (item.kind === 'hardware') {
      const matched = matchProductImage(item.name, { kind: 'hardware' })
      if (matched) needed.add(matched)
    } else if (item.kind === 'package') {
      for (const sub of item.packageItems ?? []) {
        const matched = matchProductImage(sub.name, { kind: sub.kind })
        if (matched) needed.add(matched)
      }
    }
  }

  const imagesByPath = new Map<string, Uint8Array>()
  await Promise.all(
    [...needed].map(async (imgPath) => {
      const jpeg = await flattenProductImageToJpeg(imgPath)
      if (jpeg) imagesByPath.set(imgPath, jpeg)
    }),
  )

  const now = new Date()
  const bytes = renderPriceListPdfBytes({ items, imagesByPath, generatedAt: now })
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const blob = new Blob([copy.buffer], { type: 'application/pdf' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = priceListFilename(now)
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}
