'use client'

import Image from 'next/image'
import { Monitor, Package } from 'lucide-react'
import { matchProductImage } from '@/lib/catalog/product-images.ts'

export type ProductThumbSize = 'xs' | 'sm' | 'md' | 'lg' | 'tile'

const SIZE_CLASSES: Record<Exclude<ProductThumbSize, 'tile'>, { box: string; px: number; icon: string }> = {
  xs: { box: 'h-9 w-9 rounded-lg p-1', px: 36, icon: 'h-4 w-4' },
  sm: { box: 'h-11 w-11 rounded-xl p-1', px: 44, icon: 'h-4 w-4' },
  md: { box: 'h-14 w-14 rounded-xl p-1.5', px: 56, icon: 'h-5 w-5' },
  lg: { box: 'h-20 w-20 rounded-2xl p-2', px: 80, icon: 'h-6 w-6' },
}

/**
 * Displays a lazy-loaded product photograph matched by name from `public/products/`.
 * Uses a soft neutral studio surface (`bg-studio`) with `mix-blend-multiply` so
 * white studio backgrounds sit naturally in both light and dark themes.
 */
export function ProductThumb({
  name,
  kind,
  size = 'sm',
  hideIfMissing = false,
  descriptiveAlt = false,
  className = '',
}: {
  name: string
  kind?: 'software' | 'hardware' | 'package' | null
  size?: ProductThumbSize
  hideIfMissing?: boolean
  /** Set true only when no visible product title sits beside the thumbnail. */
  descriptiveAlt?: boolean
  className?: string
}) {
  const src = matchProductImage(name, { kind: kind === 'package' ? null : kind })

  if (!src) {
    if (hideIfMissing) return null
    const FallbackIcon = kind === 'software' ? Monitor : Package
    if (size === 'tile') {
      return (
        <div
          aria-hidden="true"
          className={`flex aspect-[4/3] w-full items-center justify-center rounded-xl bg-accent-soft text-accent ${className}`}
        >
          <FallbackIcon className="h-7 w-7" strokeWidth={1.75} />
        </div>
      )
    }
    const cfg = SIZE_CLASSES[size]
    return (
      <span
        aria-hidden="true"
        className={`grid flex-none place-items-center bg-accent-soft text-accent ${cfg.box} ${className}`}
      >
        <FallbackIcon className={cfg.icon} strokeWidth={1.8} />
      </span>
    )
  }

  const alt = descriptiveAlt ? name : ''

  if (size === 'tile') {
    return (
      <div
        className={`relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-studio ${className}`}
      >
        <Image
          src={src}
          alt={alt}
          fill
          loading="lazy"
          decoding="async"
          sizes="(max-width: 640px) 46vw, (max-width: 1024px) 25vw, 180px"
          className="object-contain p-2 mix-blend-multiply transition-transform duration-200 group-hover:scale-[1.03]"
        />
      </div>
    )
  }

  const cfg = SIZE_CLASSES[size]
  return (
    <span
      className={`relative grid flex-none place-items-center overflow-hidden bg-studio ${cfg.box} ${className}`}
    >
      <Image
        src={src}
        alt={alt}
        width={cfg.px}
        height={cfg.px}
        loading="lazy"
        decoding="async"
        sizes={`${cfg.px}px`}
        className="h-full w-full object-contain mix-blend-multiply"
      />
    </span>
  )
}
