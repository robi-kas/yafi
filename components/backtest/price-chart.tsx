"use client"

// Candlestick chart (TradingView lightweight-charts) with every simulated trade
// plotted on it. Only imported client-side (see app/backtest/page.tsx).
import React, { useEffect, useMemo, useRef, useState } from "react"
import {
  CandlestickSeries, ColorType, CrosshairMode, LineStyle, createChart, createSeriesMarkers,
  type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi, type SeriesMarker, type Time, type UTCTimestamp,
} from "lightweight-charts"
import { ChevronDown } from "@/components/icons"
import { TIMEFRAMES, TIMEFRAME_SECONDS, type Timeframe } from "@/lib/backtest/config"
import type { SimTrade } from "@/lib/backtest/engine"
import { cn } from "@/lib/utils"

type Bar = [number, number, number, number, number]

const COLORS = { up: "#4ade80", down: "#f87171", text: "#9a9aa3", grid: "rgba(255,255,255,0.04)", border: "rgba(255,255,255,0.08)", brand: "#6ad62f" }

/** Higher-timeframe candles from lower ones, aligned to UTC buckets. */
function aggregate(bars: Bar[], seconds: number): Bar[] {
  const out: Bar[] = []
  for (const [t, o, h, l, c] of bars) {
    const b = Math.floor(t / seconds) * seconds
    const last = out[out.length - 1]
    if (last && last[0] === b) {
      last[2] = Math.max(last[2], h)
      last[3] = Math.min(last[3], l)
      last[4] = c
    } else out.push([b, o, h, l, c])
  }
  return out
}

const EXIT_LABEL = { tp: "TP", sl: "SL", trail: "Trail", end: "End" } as const

export function PriceChart({
  candles, trades, baseTimeframe, symbol, selectedId, onSelect,
}: {
  candles: Bar[]
  trades: SimTrade[]
  baseTimeframe: Timeframe
  symbol: string
  selectedId: number | null
  onSelect?: (id: number | null) => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null)
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  const linesRef = useRef<IPriceLine[]>([])
  const [tf, setTf] = useState<Timeframe>(baseTimeframe)
  const [open, setOpen] = useState(true)
  const sec = TIMEFRAME_SECONDS[tf]

  useEffect(() => setTf(baseTimeframe), [baseTimeframe])

  const bars = useMemo(() => (tf === baseTimeframe ? candles : aggregate(candles, sec)), [candles, tf, baseTimeframe, sec])
  const bucket = (t: number) => (Math.floor(t / sec) * sec) as UTCTimestamp

  // Create the chart once.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: COLORS.text, fontFamily: "inherit", attributionLogo: false },
      grid: { vertLines: { color: COLORS.grid }, horzLines: { color: COLORS.grid } },
      rightPriceScale: { borderColor: COLORS.border },
      timeScale: { borderColor: COLORS.border, timeVisible: true, secondsVisible: false },
      crosshair: { mode: CrosshairMode.Normal },
    })
    const series = chart.addSeries(CandlestickSeries, {
      upColor: COLORS.up, downColor: COLORS.down, borderVisible: false, wickUpColor: COLORS.up, wickDownColor: COLORS.down,
      priceFormat: { type: "price", precision: 5, minMove: 0.00001 },
      title: "",
    })
    chartRef.current = chart
    seriesRef.current = series
    markersRef.current = createSeriesMarkers(series, [])
    return () => {
      chart.remove()
      chartRef.current = null
      seriesRef.current = null
      markersRef.current = null
      linesRef.current = []
    }
  }, [])

  // Candles + trade markers.
  useEffect(() => {
    const series = seriesRef.current
    if (!series) return
    const last = bars[bars.length - 1]?.[4] ?? 1
    const precision = last >= 1000 ? 2 : last >= 10 ? 3 : 5
    series.applyOptions({ priceFormat: { type: "price", precision, minMove: 1 / 10 ** precision } })
    series.setData(bars.map(([t, o, h, l, c]) => ({ time: t as UTCTimestamp, open: o, high: h, low: l, close: c })))

    const markers: SeriesMarker<Time>[] = []
    for (const t of trades) {
      const sel = t.id === selectedId
      markers.push({
        time: bucket(t.entryTime),
        position: t.direction === "buy" ? "belowBar" : "aboveBar",
        shape: t.direction === "buy" ? "arrowUp" : "arrowDown",
        color: t.direction === "buy" ? COLORS.up : COLORS.down,
        size: sel ? 2 : 1,
        text: sel ? `#${t.id} ${t.direction === "buy" ? "Buy" : "Sell"}` : undefined,
      })
      markers.push({
        time: bucket(t.exitTime),
        position: "inBar",
        shape: "square",
        color: t.pnl >= 0 ? COLORS.up : COLORS.down,
        size: sel ? 1.4 : 0.6,
        text: sel ? `✕ ${EXIT_LABEL[t.exitReason]}` : undefined,
      })
    }
    markers.sort((a, b) => (a.time as number) - (b.time as number))
    markersRef.current?.setMarkers(markers)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, trades, selectedId])

  // Selected trade: dotted SL/TP lines, and scroll to it.
  useEffect(() => {
    const series = seriesRef.current
    const chart = chartRef.current
    if (!series || !chart) return
    for (const l of linesRef.current) series.removePriceLine(l)
    linesRef.current = []
    const t = trades.find(x => x.id === selectedId)
    if (!t) return
    linesRef.current = [
      series.createPriceLine({ price: t.entry, color: COLORS.text, lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: "Entry" }),
      series.createPriceLine({ price: t.sl, color: COLORS.down, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: "SL" }),
      series.createPriceLine({ price: t.tp, color: COLORS.up, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: true, title: "TP" }),
    ]
    const pad = sec * 30
    chart.timeScale().setVisibleRange({ from: (bucket(t.entryTime) - pad) as UTCTimestamp, to: (bucket(t.exitTime) + pad) as UTCTimestamp })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, trades, sec])

  // New data: show everything.
  useEffect(() => {
    if (selectedId == null) chartRef.current?.timeScale().fitContent()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars])

  const baseIdx = TIMEFRAMES.indexOf(baseTimeframe)

  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <button type="button" onClick={() => setOpen(o => !o)} className="flex items-center gap-2 text-sm font-medium md:pointer-events-none" aria-expanded={open}>
          <ChevronDown className={cn("size-4 transition-transform md:hidden", !open && "-rotate-90")} />
          <span className="font-mono">{symbol}</span>
          <span className="text-xs font-normal text-muted-foreground">{trades.length} trades plotted</span>
        </button>
        <div className="flex items-center gap-1 rounded-lg bg-secondary p-0.5" role="group" aria-label="Chart timeframe">
          {TIMEFRAMES.map((t, i) => (
            <button
              key={t}
              type="button"
              disabled={i < baseIdx}
              title={i < baseIdx ? `Below the backtest timeframe (${baseTimeframe}); run a backtest on ${t} to see it` : undefined}
              onClick={() => setTf(t)}
              className={cn("rounded-md px-2 py-1 font-mono text-[11px] transition-colors disabled:cursor-not-allowed disabled:opacity-30", tf === t ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
            >
              {t}
            </button>
          ))}
          {selectedId != null && (
            <button type="button" onClick={() => onSelect?.(null)} className="ml-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground">Show all</button>
          )}
        </div>
      </div>
      <div className={cn("px-2 pb-2", !open && "hidden md:block")}>
        <div ref={containerRef} className="h-[250px] w-full md:h-[400px]" />
        <p className="px-2 pt-1 text-[11px] text-muted-foreground">
          Scroll to zoom, drag to pan. ▲ buy · ▼ sell · ■ exit. Pick a trade in the Trade List to see its entry, SL and TP. The right-axis tag shows the last cached close.
        </p>
      </div>
    </div>
  )
}

export default PriceChart
