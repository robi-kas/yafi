"use client"

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import { cn } from "@/lib/utils"
import { formatMoney } from "@/components/kit"
import type { Trade } from "@/context/dashboard-context"
import { calcResult, calculateMetrics, isClosedTrade, type CalculatedMetrics } from "@/lib/trading-metrics"

const N = 48
const W = 300
const H = 120

export interface FormattedMetricValue {
  prefix?: string
  text: string
  suffix?: string
}

export interface StockMetricRange {
  id: string
  label: string
  cap: string
  values: number[]
  scrubLabels: string[]
  endValue: number
  badgeText: string
  isDown?: boolean
  isNeutral?: boolean
  formatValue: (v: number, isEnd?: boolean) => FormattedMetricValue
}

export interface StockMetricCardProps {
  title: string
  subtitle: string
  ranges: StockMetricRange[]
  defaultRangeIndex?: number
  className?: string
}

function toCoords(values: number[]): number[] {
  if (!values.length) return Array.from({ length: N }, () => H / 2)
  const sampled: number[] = []
  if (values.length === 1) {
    for (let i = 0; i < N; i++) sampled.push(values[0]!)
  } else {
    for (let i = 0; i < N; i++) {
      const pos = (i / (N - 1)) * (values.length - 1)
      const lo = Math.floor(pos)
      const hi = Math.min(values.length - 1, lo + 1)
      const frac = pos - lo
      sampled.push(values[lo]! + (values[hi]! - values[lo]!) * frac)
    }
  }
  const mn = Math.min(...sampled)
  const mx = Math.max(...sampled)
  if (Math.abs(mx - mn) < 1e-9) {
    return Array.from({ length: N }, () => H / 2)
  }
  return sampled.map((v) => 10 + (1 - (v - mn) / (mx - mn)) * (H - 22))
}

function sampleLabels(labels: string[]): string[] {
  if (!labels.length) return Array.from({ length: N }, () => "No trades")
  const out: string[] = []
  for (let i = 0; i < N; i++) {
    const idx = Math.round((i / (N - 1)) * (labels.length - 1))
    out.push(labels[idx] || "")
  }
  return out
}

function sampleValues(values: number[]): number[] {
  if (!values.length) return Array.from({ length: N }, () => 0)
  if (values.length === 1) return Array.from({ length: N }, () => values[0]!)
  const out: number[] = []
  for (let i = 0; i < N; i++) {
    const pos = (i / (N - 1)) * (values.length - 1)
    const lo = Math.floor(pos)
    const hi = Math.min(values.length - 1, lo + 1)
    const frac = pos - lo
    out.push(values[lo]! + (values[hi]! - values[lo]!) * frac)
  }
  return out
}

function swapTextNode(el: HTMLElement | null, next: string, sdur: number, timerRef: React.MutableRefObject<number | null>) {
  if (!el) return
  if (timerRef.current) {
    window.clearTimeout(timerRef.current)
    timerRef.current = null
  }
  if (el.textContent === next) return
  if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    el.textContent = next
    return
  }
  el.classList.add("is-exit")
  timerRef.current = window.setTimeout(() => {
    el.textContent = next
    el.classList.remove("is-exit")
    el.classList.add("is-enter-start")
    void el.offsetHeight
    el.classList.remove("is-enter-start")
  }, sdur)
}

function setDigitsNode(group: HTMLElement | null, str: string, prevRef: React.MutableRefObject<string>, animate: boolean) {
  if (!group) return
  const prev = prevRef.current
  if (!animate || (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) {
    group.classList.remove("is-animating")
    group.replaceChildren()
    const s = document.createElement("span")
    s.className = "t-digit"
    s.dataset.same = ""
    s.textContent = str
    group.appendChild(s)
    prevRef.current = str
    return
  }

  let same = 0
  while (same < prev.length && same < str.length && prev[same] === str[same]) same++
  group.classList.remove("is-animating")
  group.replaceChildren()
  ;[...str].forEach((ch, i) => {
    const fresh = document.createElement("span")
    fresh.className = "t-digit"
    fresh.textContent = ch
    if (i < same || !/\d/.test(ch)) {
      fresh.dataset.same = ""
      group.appendChild(fresh)
      return
    }
    const slot = document.createElement("span")
    slot.className = "t-digit-slot"
    const fromEnd = str.length - 1 - i
    if (fromEnd === 1) slot.dataset.stagger = "1"
    else if (fromEnd === 0) slot.dataset.stagger = "2"
    const oldCh = prev[prev.length - (str.length - i)]
    if (oldCh && /\d/.test(oldCh)) {
      const old = document.createElement("span")
      old.className = "t-digit-old"
      old.setAttribute("aria-hidden", "true")
      old.textContent = oldCh
      slot.appendChild(old)
    }
    slot.appendChild(fresh)
    group.appendChild(slot)
  })
  prevRef.current = str
  void group.offsetHeight
  group.classList.add("is-animating")
}

export function StockMetricCard({
  title,
  subtitle,
  ranges,
  defaultRangeIndex,
  className,
}: StockMetricCardProps) {
  const gradId = useId().replace(/:/g, "_")
  const safeDefault = defaultRangeIndex ?? Math.max(0, ranges.length - 1)
  const [cur, setCur] = useState(safeDefault)

  const chartRef = useRef<HTMLDivElement>(null)
  const lineRef = useRef<SVGPathElement>(null)
  const areaRef = useRef<SVGPathElement>(null)
  const crossRef = useRef<SVGLineElement>(null)
  const dotRef = useRef<HTMLSpanElement>(null)
  const priceRef = useRef<HTMLSpanElement>(null)
  const prefixRef = useRef<HTMLSpanElement>(null)
  const suffixRef = useRef<HTMLSpanElement>(null)
  const chgRef = useRef<HTMLSpanElement>(null)
  const capRef = useRef<HTMLSpanElement>(null)
  const pillRef = useRef<HTMLSpanElement>(null)
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])

  const ysRef = useRef<number[]>(toCoords(ranges[safeDefault]?.values ?? []))
  const rafRef = useRef<number>(0)
  const scrubbingRef = useRef(false)
  const prevStrRef = useRef<string>("")
  const badgeTimerRef = useRef<number | null>(null)
  const capTimerRef = useRef<number | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)

  const prepared = useMemo(
    () =>
      ranges.map((r) => ({
        ...r,
        coords: toCoords(r.values),
        sampledValues: sampleValues(r.values),
        sampledLabels: sampleLabels(r.scrubLabels),
      })),
    [ranges]
  )

  const activeRange = prepared[Math.min(cur, Math.max(0, prepared.length - 1))]

  const drawPaths = useCallback((coords: number[]) => {
    const line = lineRef.current
    const area = areaRef.current
    if (!line || !area) return
    const p = coords.map((y, i) => `${((i / (N - 1)) * W).toFixed(1)} ${y.toFixed(1)}`)
    const linePath = `M${p.join(" L")}`
    line.setAttribute("d", linePath)
    area.setAttribute("d", `${linePath} L${W} ${H} L0 ${H} Z`)
  }, [])

  const morphTo = useCallback(
    (to: number[], animate: boolean) => {
      cancelAnimationFrame(rafRef.current)
      const reduce =
        typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
      if (!animate || reduce) {
        ysRef.current = to.slice()
        drawPaths(ysRef.current)
        return
      }
      const from = ysRef.current.slice()
      const dur =
        parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--chart-morph-dur")) || 400
      const t0 = performance.now()
      const step = (t: number) => {
        const k = Math.min(1, (t - t0) / dur)
        const e = 1 - Math.pow(1 - k, 4)
        ysRef.current = from.map((y, i) => y + ((to[i] ?? y) - y) * e)
        drawPaths(ysRef.current)
        if (k < 1) rafRef.current = requestAnimationFrame(step)
      }
      rafRef.current = requestAnimationFrame(step)
    },
    [drawPaths]
  )

  const movePill = useCallback((idx: number, animate: boolean) => {
    const pill = pillRef.current
    const tab = tabRefs.current[idx]
    if (!pill || !tab) return
    const set = () => {
      pill.style.transform = `translateX(${tab.offsetLeft}px)`
      pill.style.width = `${tab.offsetWidth}px`
    }
    if (!animate) {
      const prev = pill.style.transition
      pill.style.transition = "none"
      set()
      void pill.offsetWidth
      pill.style.transition = prev
    } else {
      set()
    }
  }, [])

  const setAffixes = (fmt: FormattedMetricValue) => {
    if (prefixRef.current) prefixRef.current.textContent = fmt.prefix ?? ""
    if (suffixRef.current) suffixRef.current.textContent = fmt.suffix ?? ""
  }

  // Sync chart, digits, pill, and labels whenever range or data updates.
  const mountedRef = useRef(false)
  useEffect(() => {
    if (!activeRange) return
    const isInitial = !mountedRef.current
    mountedRef.current = true
    const endFmt = activeRange.formatValue(activeRange.endValue, true)

    morphTo(activeRange.coords, !isInitial)
    if (!scrubbingRef.current) {
      setAffixes(endFmt)
      setDigitsNode(priceRef.current, endFmt.text, prevStrRef, !isInitial)
      const sdur =
        parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--text-swap-dur")) || 150
      if (isInitial) {
        if (chgRef.current) chgRef.current.textContent = activeRange.badgeText
        if (capRef.current) capRef.current.textContent = activeRange.cap
      } else {
        swapTextNode(chgRef.current, activeRange.badgeText, sdur, badgeTimerRef)
        swapTextNode(capRef.current, activeRange.cap, sdur, capTimerRef)
      }
    }
    requestAnimationFrame(() => movePill(cur, !isInitial))
  }, [activeRange, cur, morphTo, movePill])

  useEffect(() => {
    const onResize = () => movePill(cur, false)
    window.addEventListener("resize", onResize)
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => movePill(cur, false))
    }
    return () => {
      window.removeEventListener("resize", onResize)
      cancelAnimationFrame(rafRef.current)
      if (badgeTimerRef.current) window.clearTimeout(badgeTimerRef.current)
      if (capTimerRef.current) window.clearTimeout(capTimerRef.current)
    }
  }, [cur, movePill])

  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const chart = chartRef.current
    if (!chart || !activeRange) return
    if (e.pointerType === "touch" && !chart.hasPointerCapture(e.pointerId)) return
    const b = chart.getBoundingClientRect()
    if (b.width <= 0 || b.height <= 0) return
    const x = Math.max(0, Math.min(1, (e.clientX - b.left) / b.width))
    const i = Math.round(x * (N - 1))
    scrubbingRef.current = true

    const val = activeRange.sampledValues[i] ?? activeRange.endValue
    const fmtVal = activeRange.formatValue(val, false)
    setAffixes(fmtVal)
    setDigitsNode(priceRef.current, fmtVal.text, prevStrRef, false)

    if (capRef.current) {
      if (capTimerRef.current) {
        window.clearTimeout(capTimerRef.current)
        capTimerRef.current = null
      }
      capRef.current.classList.remove("is-exit", "is-enter-start")
      capRef.current.textContent = activeRange.sampledLabels[i] || activeRange.cap
    }

    const px = (i / (N - 1)) * b.width
    const py = ((ysRef.current[i] ?? H / 2) / H) * b.height
    if (crossRef.current) {
      const svgX = String((i / (N - 1)) * W)
      crossRef.current.setAttribute("x1", svgX)
      crossRef.current.setAttribute("x2", svgX)
      crossRef.current.setAttribute("opacity", ".25")
    }
    if (dotRef.current) {
      dotRef.current.style.transform = `translate(${px}px, ${py}px)`
      dotRef.current.style.opacity = "1"
    }
  }

  const leaveScrub = () => {
    if (!scrubbingRef.current || !activeRange) return
    scrubbingRef.current = false
    if (crossRef.current) crossRef.current.setAttribute("opacity", "0")
    if (dotRef.current) dotRef.current.style.opacity = "0"
    if (capRef.current) capRef.current.textContent = activeRange.cap
    const endFmt = activeRange.formatValue(activeRange.endValue, true)
    setAffixes(endFmt)
    setDigitsNode(priceRef.current, endFmt.text, prevStrRef, true)
  }

  const handleTabClick = (idx: number) => {
    if (idx === cur) return
    setCur(idx)
  }

  const handleTabPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === "mouse") return
    const btn = e.currentTarget
    const t0 = performance.now()
    const min =
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--press-dur")) || 150
    btn.classList.add("is-pressed")
    const release = () => {
      window.removeEventListener("pointerup", release, true)
      window.removeEventListener("pointercancel", release, true)
      window.setTimeout(() => btn.classList.remove("is-pressed"), Math.max(0, min - (performance.now() - t0)))
    }
    window.addEventListener("pointerup", release, true)
    window.addEventListener("pointercancel", release, true)
  }

  const toneClass = activeRange?.isNeutral ? "is-neutral" : activeRange?.isDown ? "is-down" : ""

  return (
    <div ref={cardRef} className={cn("spc-card", toneClass, className)}>
      <div className="spc-head">
        <div className="spc-who">
          <span className="spc-name">{title}</span>
          <span className="spc-meta">{subtitle}</span>
        </div>
        <span className="spc-badge">
          <span ref={chgRef} className="t-text-swap">
            {activeRange?.badgeText ?? "—"}
          </span>
        </span>
      </div>

      <div className="spc-price">
        <span ref={prefixRef} className="spc-cur" />
        <span ref={priceRef} className="t-digit-group" aria-live="polite" />
        <span ref={suffixRef} className="spc-suf" />
      </div>

      <div className="spc-cap">
        <span ref={capRef} className="t-text-swap">
          {activeRange?.cap ?? ""}
        </span>
      </div>

      <div
        ref={chartRef}
        className="spc-chart"
        onPointerDown={(e) => {
          if (e.pointerType !== "mouse") {
            try {
              chartRef.current?.setPointerCapture(e.pointerId)
            } catch {}
            scrub(e)
          }
        }}
        onPointerMove={scrub}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") leaveScrub()
        }}
        onPointerUp={(e) => {
          if (e.pointerType !== "mouse") leaveScrub()
        }}
        onPointerCancel={leaveScrub}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height={H} aria-label={`${title} chart`}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity=".18" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path ref={areaRef} fill={`url(#${gradId})`} />
          <path
            ref={lineRef}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
          <line
            ref={crossRef}
            y1={0}
            y2={H}
            stroke="currentColor"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
            opacity={0}
          />
        </svg>
        <span ref={dotRef} className="spc-dot" style={{ opacity: 0, transition: "none" }} />
      </div>

      <div className="t-tabs" role="tablist" aria-label={`${title} range`}>
        <span ref={pillRef} className="t-tabs-pill" aria-hidden="true" />
        {prepared.map((r, i) => (
          <button
            key={r.id}
            ref={(el) => {
              tabRefs.current[i] = el
            }}
            type="button"
            className="t-tab"
            role="tab"
            aria-selected={cur === i}
            onClick={() => handleTabClick(i)}
            onPointerDown={handleTabPointerDown}
          >
            {r.label}
          </button>
        ))}
      </div>
    </div>
  )
}

const DASHBOARD_RANGES = [
  { id: "10", label: "10T", cap: "Last 10 trades", count: 10 },
  { id: "30", label: "30T", cap: "Last 30 trades", count: 30 },
  { id: "90", label: "90T", cap: "Last 90 trades", count: 90 },
  { id: "all", label: "All", cap: "All closed trades", count: Infinity },
] as const

const BREAKEVEN_TOLERANCE_USD = 0.001

function formatShortDate(d: string | Date): string {
  const dt = new Date(d)
  if (Number.isNaN(dt.getTime())) return ""
  return dt.toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

function fmtUsdParts(v: number): FormattedMetricValue {
  const abs = Math.abs(v).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return {
    prefix: v > 0 ? "+$" : v < 0 ? "-$" : "$",
    text: abs,
  }
}

const tradePnl = (t: Trade & { commission?: number | null; swap?: number | null }) =>
  (t.profitLoss || 0) + (t.commission || 0) + (t.swap || 0)

export function buildDashboardStockMetrics(
  trades: Trade[],
  startingBalance: number,
  fullMetrics: CalculatedMetrics
) {
  const sortedClosed = [...trades]
    .filter(isClosedTrade)
    .sort((a, b) => new Date(a.entryTime).getTime() - new Date(b.entryTime).getTime())

  const totalPnlAll = sortedClosed.reduce((sum, t) => sum + tradePnl(t), 0)

  const netPnlRanges: StockMetricRange[] = []
  const winRateRanges: StockMetricRange[] = []
  const expectancyRanges: StockMetricRange[] = []
  const profitFactorRanges: StockMetricRange[] = []

  for (const def of DASHBOARD_RANGES) {
    const slice = def.count === Infinity ? sortedClosed : sortedClosed.slice(-def.count)
    const sliceMetrics = calculateMetrics(slice as any, startingBalance)
    const priorCount = sortedClosed.length - slice.length
    let priorPnl = 0
    for (let i = 0; i < priorCount; i++) {
      priorPnl += tradePnl(sortedClosed[i]!)
    }

    const netSeries: number[] = []
    const wrSeries: number[] = []
    const expSeries: number[] = []
    const pfSeries: number[] = []
    const tradeLabels: string[] = []

    let cum = 0
    let w = 0
    let l = 0
    let gp = 0
    let gl = 0

    if (slice.length > 0) {
      // Prepend baseline start point for Net P&L and Expectancy curves
      netSeries.push(0)
      expSeries.push(0)
      tradeLabels.push("Start")
    }

    const wrLabels: string[] = []
    const pfLabels: string[] = []

    slice.forEach((t, idx) => {
      const pnl = tradePnl(t)
      cum += pnl
      if (Math.abs(pnl) > BREAKEVEN_TOLERANCE_USD) {
        if (pnl > 0 || calcResult(t) === "win") {
          w++
          gp += Math.max(0, pnl)
        } else {
          l++
          gl += Math.abs(pnl)
        }
      }
      const decided = w + l
      const wr = decided > 0 ? (w / decided) * 100 : 0
      const exp = cum / (idx + 1)
      const pf = gl > 0 ? Math.min(25, gp / gl) : gp > 0 ? 5 : 0
      const lbl = `${t.symbol || "Trade"} · ${formatShortDate(t.entryTime)}`

      netSeries.push(cum)
      expSeries.push(exp)
      tradeLabels.push(lbl)

      wrSeries.push(wr)
      wrLabels.push(lbl)

      pfSeries.push(pf)
      pfLabels.push(lbl)
    })

    const hasTrades = slice.length > 0
    const endNet = hasTrades ? sliceMetrics.netPnl : 0
    const startCap = startingBalance > 0 ? Math.max(1, startingBalance + priorPnl) : 0
    const retPct = startCap > 0 ? (endNet / startCap) * 100 : 0
    const netBadge = hasTrades
      ? startCap > 0
        ? `${retPct >= 0 ? "+" : "−"}${Math.abs(retPct).toFixed(2)}%`
        : `${slice.length} trade${slice.length === 1 ? "" : "s"}`
      : "No trades"

    netPnlRanges.push({
      id: def.id,
      label: def.label,
      cap: `${def.cap} · ${slice.length} trades`,
      values: netSeries,
      scrubLabels: tradeLabels,
      endValue: endNet,
      badgeText: netBadge,
      isDown: endNet < 0,
      isNeutral: !hasTrades,
      formatValue: (v) => (hasTrades ? fmtUsdParts(v) : { text: "—" }),
    })

    const decidedAll = sliceMetrics.wins + sliceMetrics.losses
    const endWr = decidedAll > 0 ? (sliceMetrics.wins / decidedAll) * 100 : 0
    const wrDelta = endWr - 50
    const wrBadge = decidedAll > 0 ? `${wrDelta >= 0 ? "+" : "−"}${Math.abs(wrDelta).toFixed(1)}pp` : "No data"

    winRateRanges.push({
      id: def.id,
      label: def.label,
      cap: `${sliceMetrics.wins}W · ${sliceMetrics.losses}L · ${sliceMetrics.breakevens} BE`,
      values: wrSeries,
      scrubLabels: wrLabels,
      endValue: endWr,
      badgeText: wrBadge,
      isDown: decidedAll > 0 && endWr < 50,
      isNeutral: decidedAll === 0,
      formatValue: (v) =>
        decidedAll > 0 ? { text: v.toFixed(1), suffix: "%" } : { text: "—" },
    })

    const endExp = hasTrades ? sliceMetrics.expectancyPerClosed : 0
    const expBadge = hasTrades
      ? sliceMetrics.validRCount > 0
        ? `${sliceMetrics.expectancyInR >= 0 ? "+" : "−"}${Math.abs(sliceMetrics.expectancyInR).toFixed(2)}R`
        : `${slice.length} closed`
      : "No data"

    expectancyRanges.push({
      id: def.id,
      label: def.label,
      cap: `Max DD ${formatMoney(Math.abs(sliceMetrics.maxDrawdown))}`,
      values: expSeries,
      scrubLabels: tradeLabels,
      endValue: endExp,
      badgeText: expBadge,
      isDown: endExp < 0,
      isNeutral: !hasTrades,
      formatValue: (v) => (hasTrades ? fmtUsdParts(v) : { text: "—" }),
    })

    const endPf = sliceMetrics.profitFactor
    const pfInfinite = !Number.isFinite(endPf) && sliceMetrics.grossProfit > 0
    const pfFinite = pfInfinite ? 9.99 : Number.isFinite(endPf) ? endPf : 0
    const pfBadge =
      decidedAll > 0
        ? pfInfinite
          ? "No losses"
          : `${pfFinite >= 1 ? "+" : "−"}${Math.abs(pfFinite - 1).toFixed(2)}`
        : "No data"

    profitFactorRanges.push({
      id: def.id,
      label: def.label,
      cap: `Avg W ${formatMoney(sliceMetrics.averageWinner)} · L ${formatMoney(Math.abs(sliceMetrics.averageLoser))}`,
      values: pfSeries,
      scrubLabels: pfLabels,
      endValue: pfFinite,
      badgeText: pfBadge,
      isDown: decidedAll > 0 && !pfInfinite && pfFinite < 1,
      isNeutral: decidedAll === 0,
      formatValue: (v, isEnd) => {
        if (!hasTrades || decidedAll === 0) return { text: "—" }
        if (isEnd && pfInfinite) return { text: "∞" }
        return { text: v.toFixed(2) }
      },
    })
  }

  const overallRoi =
    startingBalance > 0 && totalPnlAll !== 0
      ? `${fullMetrics.netPnl >= 0 ? "+" : ""}${((fullMetrics.netPnl / startingBalance) * 100).toFixed(1)}% return`
      : `${fullMetrics.closedTrades} closed`

  return {
    netPnl: {
      title: "Net P&L",
      subtitle: overallRoi,
      ranges: netPnlRanges,
    },
    winRate: {
      title: "Win rate",
      subtitle: `${fullMetrics.wins}W · ${fullMetrics.losses}L · ${fullMetrics.breakevens} BE`,
      ranges: winRateRanges,
    },
    expectancy: {
      title: "Expectancy / trade",
      subtitle: fullMetrics.maxDrawdownPct > 0 ? `Max DD ${fullMetrics.maxDrawdownPct.toFixed(1)}%` : "Per closed trade",
      ranges: expectancyRanges,
    },
    profitFactor: {
      title: "Profit factor",
      subtitle: `Gross W / L ratio`,
      ranges: profitFactorRanges,
    },
  }
}
