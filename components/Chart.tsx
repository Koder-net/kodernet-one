'use client'

import { useState, useMemo, useRef, useId } from 'react'
import { type Cents, formatRs } from '@/lib/money.ts'
import { centsPlotRatio, fmtCompactRs, niceMaxCents } from '@/lib/format.ts'

/**
 * Dependency-free SVG charts for the admin panel.
 *
 * Every chart here is deliberately SINGLE-SERIES: the panel's two measures
 * (revenue and sale count) have different scales, and a dual-axis chart is
 * never the answer — the second measure rides in the tooltip instead.
 * A single series also means no legend is needed; the title names it.
 *
 * Colors come from the theme tokens in app/globals.css (`--chart-1`, the brand
 * green, darker in light mode and lime in dark mode), so both themes keep
 * >=3:1 contrast between the series and the card.
 */

const SERIES = 'var(--chart-1)'
const GRID = 'var(--chart-grid)'
const AXIS_TEXT = 'var(--chart-axis)'

export interface Point {
  label: string
  value: number
  /** Optional secondary measure surfaced only in the tooltip. */
  secondary?: { label: string; value: string }
}

export interface MoneyPoint {
  label: string
  cents: Cents
  /** Optional secondary measure surfaced only in the tooltip. */
  secondary?: { label: string; value: string }
}

interface PlotPoint {
  label: string
  ratio: number
  formattedValue: string
  secondary?: { label: string; value: string }
}

interface YTick {
  ratio: number
  label: string
}

function niceMax(v: number): number {
  if (v <= 0) return 1
  const mag = Math.pow(10, Math.floor(Math.log10(v)))
  const norm = v / mag
  const step = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10
  return step * mag
}

function AreaTrendSvg({ points, yTicks, height = 180 }: { points: PlotPoint[]; yTicks: YTick[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null)
  const ref = useRef<SVGSVGElement>(null)
  // One gradient id per chart: two charts on a page must not share it.
  const fillId = `area-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  const W = 800
  const H = height
  const padL = 52
  const padR = 12
  const padT = 12
  const padB = 24

  if (points.length === 0) {
    return <p className="text-faint text-sm text-center py-12">No data yet.</p>
  }

  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const x = (i: number) => padL + (points.length === 1 ? plotW / 2 : (i / (points.length - 1)) * plotW)
  const y = (ratio: number) => padT + plotH - ratio * plotH

  const line = points.map((d, i) => `${i === 0 ? 'M' : 'L'} ${x(i)} ${y(d.ratio)}`).join(' ')
  const area = `${line} L ${x(points.length - 1)} ${padT + plotH} L ${x(0)} ${padT + plotH} Z`

  const handleMove = (e: React.MouseEvent) => {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect) return
    const relX = ((e.clientX - rect.left) / rect.width) * W
    const i = Math.round(((relX - padL) / plotW) * (points.length - 1))
    setHover(i >= 0 && i < points.length ? i : null)
  }

  // Thin out x labels so they never collide on dense ranges.
  const labelEvery = Math.ceil(points.length / 8)

  return (
    <div className="relative">
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        style={{ height }}
        onMouseMove={handleMove}
        onMouseLeave={() => setHover(null)}
      >
        {yTicks.map((t, idx) => (
          <g key={idx}>
            <line x1={padL} x2={W - padR} y1={y(t.ratio)} y2={y(t.ratio)} style={{ stroke: GRID }} strokeWidth={1} />
            <text x={padL - 8} y={y(t.ratio) + 4} textAnchor="end" style={{ fill: AXIS_TEXT }} fontSize={11}>
              {t.label}
            </text>
          </g>
        ))}

        <defs>
          <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style={{ stopColor: SERIES, stopOpacity: 0.28 }} />
            <stop offset="100%" style={{ stopColor: SERIES, stopOpacity: 0 }} />
          </linearGradient>
        </defs>

        <path d={area} fill={`url(#${fillId})`} />
        <path
          d={line}
          fill="none"
          style={{ stroke: SERIES }}
          strokeWidth={2.25}
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {points.map((d, i) =>
          i % labelEvery === 0 ? (
            <text key={d.label} x={x(i)} y={H - 6} textAnchor="middle" style={{ fill: AXIS_TEXT }} fontSize={10}>
              {d.label}
            </text>
          ) : null,
        )}

        {hover !== null && (
          <g>
            <line
              x1={x(hover)}
              x2={x(hover)}
              y1={padT}
              y2={padT + plotH}
              style={{ stroke: AXIS_TEXT }}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            {/* 2px surface ring keeps the marker legible over the line */}
            <circle
              cx={x(hover)}
              cy={y(points[hover].ratio)}
              r={5}
              style={{ fill: SERIES, stroke: 'var(--card)' }}
              strokeWidth={2}
            />
          </g>
        )}
      </svg>

      {hover !== null && (
        <div
          className="absolute pointer-events-none whitespace-nowrap bg-card rounded-xl px-3 py-2 text-xs shadow-pop"
          style={{
            left: `${(x(hover) / W) * 100}%`,
            top: 0,
            transform: 'translate(-50%, -8px)',
          }}
        >
          <p className="text-muted-foreground">{points[hover].label}</p>
          <p className="text-foreground font-semibold tabular-nums">{points[hover].formattedValue}</p>
          {points[hover].secondary && (
            <p className="text-muted-foreground tabular-nums">
              {points[hover].secondary!.label}: {points[hover].secondary!.value}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Area / line trend ────────────────────────────────────────────────────────

export function AreaTrend({
  data,
  height = 180,
  format = (v: number) => String(v),
  axisFormat,
}: {
  data: Point[]
  height?: number
  /** Full-precision formatter used in the tooltip. */
  format?: (v: number) => string
  /** Compact formatter for axis ticks; falls back to `format`. */
  axisFormat?: (v: number) => string
}) {
  const tick = axisFormat ?? format
  const max = useMemo(() => niceMax(Math.max(...data.map((d) => d.value), 0)), [data])

  const points: PlotPoint[] = useMemo(
    () =>
      data.map((d) => ({
        label: d.label,
        ratio: max > 0 ? d.value / max : 0,
        formattedValue: format(d.value),
        secondary: d.secondary,
      })),
    [data, format, max],
  )

  const yTicks: YTick[] = useMemo(() => [0, 0.5, 1].map((f) => ({ ratio: f, label: tick(max * f) })), [max, tick])

  return <AreaTrendSvg points={points} yTicks={yTicks} height={height} />
}

/** Exact-money area chart driven by Cents (bigint) values. */
export function MoneyTrend({ data, height = 180 }: { data: MoneyPoint[]; height?: number }) {
  const maxCents = useMemo(() => {
    const zero = BigInt(0)
    let highest = zero
    for (const d of data) {
      if (d.cents > highest) highest = d.cents
    }
    return niceMaxCents(highest)
  }, [data])

  const points: PlotPoint[] = useMemo(
    () =>
      data.map((d) => ({
        label: d.label,
        ratio: centsPlotRatio(d.cents, maxCents),
        formattedValue: formatRs(d.cents),
        secondary: d.secondary,
      })),
    [data, maxCents],
  )

  const yTicks: YTick[] = useMemo(
    () => [
      { ratio: 0, label: fmtCompactRs(BigInt(0)) },
      { ratio: 0.5, label: fmtCompactRs(maxCents / BigInt(2)) },
      { ratio: 1, label: fmtCompactRs(maxCents) },
    ],
    [maxCents],
  )

  return <AreaTrendSvg points={points} yTicks={yTicks} height={height} />
}

// ─── Horizontal bars (categorical) ────────────────────────────────────────────

export function BarList({
  data,
  format = (v: number) => String(v),
}: {
  data: Point[]
  format?: (v: number) => string
}) {
  const max = Math.max(...data.map((d) => d.value), 1)

  if (data.length === 0) {
    return <p className="text-faint text-sm text-center py-8">No data yet.</p>
  }

  return (
    <div className="space-y-2.5">
      {data.map((d) => (
        <div key={d.label} className="group">
          <div className="flex items-baseline justify-between text-xs mb-1">
            <span className="text-foreground truncate">{d.label}</span>
            {/* Direct label — identity is never carried by color alone */}
            <span className="text-muted-foreground tabular-nums shrink-0 ml-2">{format(d.value)}</span>
          </div>
          <div className="h-2 bg-surface rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all group-hover:opacity-80"
              style={{ width: `${(d.value / max) * 100}%`, background: SERIES }}
            />
          </div>
        </div>
      ))}
    </div>
  )
}
