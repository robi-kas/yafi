"use client"

// Backtest candlestick chart (TradingView lightweight-charts) with indicators,
// drawing tools and every simulated trade plotted. Client-only (see
// app/backtest/page.tsx).
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, createChart, createSeriesMarkers, createTextWatermark,
  type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi, type Logical, type MouseEventParams, type SeriesMarker, type SeriesType, type Time, type UTCTimestamp,
} from "lightweight-charts"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Checkbox } from "@/components/ui/checkbox"
import { ChevronDown } from "@/components/icons"
import { TIMEFRAMES, TIMEFRAME_SECONDS, type Timeframe } from "@/lib/backtest/config"
import type { SimTrade } from "@/lib/backtest/engine"
import { INDICATORS, bollinger, ema, macd, rsi, sma, type IndicatorId } from "@/lib/backtest/indicators"
import { DrawingsPrimitive, type Drawing, type Pt } from "@/lib/backtest/chart-drawings"
import { cn } from "@/lib/utils"

type Bar = [number, number, number, number, number]
type Tool = "cursor" | "trend" | "hline" | "rect" | "fib" | "eraser"

const C = {
  // Candlesticks styled after transitions.dev Crypto Candle Chart (cZuiBEY7Ogh)
  up: "#3fcf6a",
  down: "#f06464",
  text: "#8b8b94",
  grid: "rgba(255,255,255,0.05)",
  border: "rgba(255,255,255,0.07)",
  crosshair: "rgba(255,255,255,0.20)",
  sma20: "#facc15",
  ema50: "#38bdf8",
  ema200: "#c084fc",
  bb: "rgba(148,163,184,0.75)",
  rsi: "#a78bfa",
  macd: "#38bdf8",
  signal: "#fb923c",
}

/* ---------- helpers ---------- */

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

const precisionFor = (price: number) => (price >= 1000 ? 2 : price >= 10 ? 3 : 5)
const uid = () => Math.random().toString(36).slice(2, 10)
const storage = {
  get<T>(key: string, fallback: T): T {
    try {
      const v = localStorage.getItem(key)
      return v ? (JSON.parse(v) as T) : fallback
    } catch {
      return fallback
    }
  },
  set(key: string, v: unknown) {
    try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* private mode */ }
  },
}

/* ---------- toolbar icons (TradingView-style line icons) ---------- */

const Svg = ({ children }: { children: React.ReactNode }) => (
  <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
)
const ICONS: Record<Tool | "undo" | "clear" | "expand" | "shrink" | "fit", React.ReactNode> = {
  cursor: <Svg><path d="M5 3l14 7-6 2-2 6z" /></Svg>,
  trend: <Svg><path d="M4 19L20 5" /><circle cx="4" cy="19" r="1.8" /><circle cx="20" cy="5" r="1.8" /></Svg>,
  hline: <Svg><path d="M3 12h18" /><circle cx="12" cy="12" r="1.8" /></Svg>,
  rect: <Svg><rect x="4" y="6" width="16" height="12" rx="1" /></Svg>,
  fib: <Svg><path d="M3 5h18M3 9.5h18M3 13h18M3 19h18" /><path d="M5 19L19 5" strokeDasharray="2 2" /></Svg>,
  eraser: <Svg><path d="M8 20h12" /><path d="M5.5 14.5l8-8a2 2 0 012.8 0l2.2 2.2a2 2 0 010 2.8L12 18H8z" /></Svg>,
  undo: <Svg><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 010 12h-3" /></Svg>,
  clear: <Svg><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></Svg>,
  expand: <Svg><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></Svg>,
  shrink: <Svg><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></Svg>,
  fit: <Svg><path d="M3 12h4M17 12h4M7 8l-4 4 4 4M17 8l4 4-4 4" /></Svg>,
}

const TOOL_LIST: { id: Tool; label: string; hint: string }[] = [
  { id: "cursor", label: "Cursor", hint: "Pan and zoom" },
  { id: "trend", label: "Trend line", hint: "Click two points" },
  { id: "hline", label: "Horizontal line", hint: "Click a price" },
  { id: "rect", label: "Rectangle", hint: "Click two corners" },
  { id: "fib", label: "Fib retracement", hint: "Click swing start, then end" },
  { id: "eraser", label: "Eraser", hint: "Click a drawing to delete it" },
]

function ToolButton({ active, label, onClick, children, disabled }: { active?: boolean; label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={cn(
        "flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-30",
        active && "bg-brand-soft text-brand hover:bg-brand-soft hover:text-brand",
      )}
    >
      {children}
    </button>
  )
}

/* ---------- component ---------- */

interface Legend { o: number; h: number; l: number; c: number; prevClose?: number; values: { label: string; color: string; value: number }[] }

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
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null)
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  const drawRef = useRef<DrawingsPrimitive | null>(null)
  const indRef = useRef<Map<string, ISeriesApi<SeriesType>>>(new Map())
  const timesRef = useRef<number[]>([])
  const secRef = useRef(TIMEFRAME_SECONDS[baseTimeframe])

  const [tf, setTf] = useState<Timeframe>(baseTimeframe)
  const [open, setOpen] = useState(true)
  const [fullscreen, setFullscreen] = useState(false)
  const [tool, setTool] = useState<Tool>("cursor")
  const [showTrades, setShowTrades] = useState(true)
  const [indicators, setIndicators] = useState<IndicatorId[]>([])
  const [drawings, setDrawings] = useState<Drawing[]>([])
  const [pending, setPending] = useState<Pt | null>(null)
  const [legend, setLegend] = useState<Legend | null>(null)
  const sec = TIMEFRAME_SECONDS[tf]
  secRef.current = sec

  const drawingsKey = `yafi:bt-drawings:${symbol}`
  useEffect(() => setTf(baseTimeframe), [baseTimeframe])
  useEffect(() => setIndicators(storage.get<IndicatorId[]>("yafi:bt-indicators", ["ema50"])), [])
  useEffect(() => setDrawings(storage.get<Drawing[]>(drawingsKey, [])), [drawingsKey])

  const bars = useMemo(() => (tf === baseTimeframe ? candles : aggregate(candles, sec)), [candles, tf, baseTimeframe, sec])
  const lastClose = bars[bars.length - 1]?.[4] ?? 1
  const precision = precisionFor(lastClose)
  const fmt = useCallback((p: number) => p.toFixed(precision), [precision])
  const ownPanes = indicators.filter(i => i === "rsi" || i === "macd")

  /* time <-> pixel through a fractional bar index (works across timeframes and past the last bar) */
  const xFor = useCallback((t: number): number | null => {
    const chart = chartRef.current, times = timesRef.current, n = times.length
    if (!chart || !n) return null
    let idx: number
    if (t <= times[0]) idx = (t - times[0]) / secRef.current
    else if (t >= times[n - 1]) idx = n - 1 + (t - times[n - 1]) / secRef.current
    else {
      let lo = 0, hi = n - 1
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid; else hi = mid }
      idx = lo + (t - times[lo]) / (times[hi] - times[lo])
    }
    return chart.timeScale().logicalToCoordinate(idx as Logical)
  }, [])

  const pointAt = useCallback((x: number, y: number): Pt | null => {
    const chart = chartRef.current, series = candleRef.current, times = timesRef.current, n = times.length
    if (!chart || !series || !n) return null
    const logical = chart.timeScale().coordinateToLogical(x)
    const price = series.coordinateToPrice(y)
    if (logical == null || price == null) return null
    const i = Math.floor(logical), frac = logical - i
    let t: number
    if (i < 0) t = times[0] + logical * secRef.current
    else if (i >= n - 1) t = times[n - 1] + (logical - (n - 1)) * secRef.current
    else t = times[i] + frac * (times[i + 1] - times[i])
    return { t, p: price }
  }, [])

  /* create the chart once */
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: C.text,
        fontSize: 11,
        fontFamily: "ui-sans-serif, system-ui, -apple-system, sans-serif",
        attributionLogo: false,
        panes: { separatorColor: C.border, separatorHoverColor: "rgba(106,214,47,0.25)", enableResize: true },
      },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: C.border, scaleMargins: { top: 0.12, bottom: 0.08 } },
      timeScale: { borderColor: C.border, rightOffset: 6, barSpacing: 8, minBarSpacing: 1.5 },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: C.crosshair, style: LineStyle.Dashed, labelBackgroundColor: "#26262b" },
        horzLine: { color: C.crosshair, style: LineStyle.Dashed, labelBackgroundColor: "#26262b" },
      },
    })
    const series = chart.addSeries(CandlestickSeries, {
      upColor: C.up, downColor: C.down, borderUpColor: C.up, borderDownColor: C.down, wickUpColor: C.up, wickDownColor: C.down,
      priceLineColor: "rgba(255,255,255,0.4)", priceLineStyle: LineStyle.Dotted,
    })
    const drawingsPrimitive = new DrawingsPrimitive(xFor)
    series.attachPrimitive(drawingsPrimitive)
    createTextWatermark(chart.panes()[0], {
      horzAlign: "center", vertAlign: "center",
      lines: [{ text: symbol, color: "rgba(255,255,255,0.035)", fontSize: 64, fontStyle: "700" }],
    })
    chartRef.current = chart
    candleRef.current = series
    drawRef.current = drawingsPrimitive
    markersRef.current = createSeriesMarkers(series, [])
    const inds = indRef.current
    return () => {
      chart.remove()
      chartRef.current = null
      candleRef.current = null
      drawRef.current = null
      markersRef.current = null
      inds.clear()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* candles */
  useEffect(() => {
    const chart = chartRef.current, series = candleRef.current
    if (!chart || !series) return
    timesRef.current = bars.map(b => b[0])
    series.applyOptions({ priceFormat: { type: "price", precision, minMove: 1 / 10 ** precision } })
    series.setData(bars.map(([t, o, h, l, c]) => ({ time: t as UTCTimestamp, open: o, high: h, low: l, close: c })))
    chart.applyOptions({ timeScale: { timeVisible: tf !== "D1", secondsVisible: false } })
    if (drawRef.current) drawRef.current.formatPrice = fmt
    // Readable candles: open on the most recent ~150 bars (zoom out for more).
    if (selectedId == null) {
      const n = bars.length
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 150), to: n + 6 })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, precision, tf, fmt])

  /* indicators */
  useEffect(() => {
    const chart = chartRef.current
    if (!chart || !bars.length) return
    const map = indRef.current
    for (const s of map.values()) chart.removeSeries(s)
    map.clear()
    // Drop indicator panes that are no longer used (pane 0 is the price chart).
    for (let i = chart.panes().length - 1; i > 0; i--) chart.removePane(i)
    const closes = bars.map(b => b[4])
    const times = bars.map(b => b[0] as UTCTimestamp)
    const line = (values: number[]) => values.map((v, i) => (Number.isFinite(v) ? { time: times[i], value: v } : { time: times[i] }))
    const addLine = (key: string, values: number[], color: string, pane = 0, extra: object = {}) => {
      const s = chart.addSeries(LineSeries, { color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...extra }, pane)
      s.setData(line(values))
      map.set(key, s)
      return s
    }
    if (indicators.includes("sma20")) addLine("SMA 20", sma(closes, 20), C.sma20)
    if (indicators.includes("ema50")) addLine("EMA 50", ema(closes, 50), C.ema50)
    if (indicators.includes("ema200")) addLine("EMA 200", ema(closes, 200), C.ema200, 0, { lineWidth: 2 })
    if (indicators.includes("bb")) {
      const b = bollinger(closes)
      addLine("BB upper", b.upper, C.bb)
      addLine("BB basis", b.mid, C.bb, 0, { lineStyle: LineStyle.Dashed })
      addLine("BB lower", b.lower, C.bb)
    }
    let pane = 1
    if (indicators.includes("rsi")) {
      const s = addLine("RSI", rsi(closes), C.rsi, pane, { lastValueVisible: true })
      s.createPriceLine({ price: 70, color: "rgba(246,70,93,0.45)", lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false, title: "" })
      s.createPriceLine({ price: 30, color: "rgba(46,189,133,0.45)", lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false, title: "" })
      pane++
    }
    if (indicators.includes("macd")) {
      const m = macd(closes)
      const hist = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane)
      hist.setData(m.hist.map((v, i) => (Number.isFinite(v) ? { time: times[i], value: v, color: v >= 0 ? "rgba(46,189,133,0.55)" : "rgba(246,70,93,0.55)" } : { time: times[i] })))
      map.set("MACD hist", hist)
      addLine("MACD", m.line, C.macd, pane)
      addLine("Signal", m.signal, C.signal, pane)
    }
    // Give sub-panes a sensible height.
    chart.panes().forEach((p, i) => { if (i > 0) p.setHeight(fullscreen ? 140 : 96) })
  }, [bars, indicators, fullscreen])

  /* trade markers + selected trade's position box */
  useEffect(() => {
    const bucket = (t: number) => (Math.floor(t / sec) * sec) as UTCTimestamp
    const markers: SeriesMarker<Time>[] = []
    if (showTrades) {
      for (const t of trades) {
        const sel = t.id === selectedId
        const buy = t.direction === "buy"
        markers.push({ time: bucket(t.entryTime), position: buy ? "belowBar" : "aboveBar", shape: buy ? "arrowUp" : "arrowDown", color: buy ? C.up : C.down, size: sel ? 1.6 : 0.8, text: sel ? (buy ? "BUY" : "SELL") : undefined })
        if (sel) markers.push({ time: bucket(t.exitTime), position: buy ? "aboveBar" : "belowBar", shape: "circle", color: t.pnl >= 0 ? C.up : C.down, size: 1, text: `${t.exitReason.toUpperCase()} ${t.pnl >= 0 ? "+" : ""}${t.r.toFixed(1)}R` })
      }
    }
    markers.sort((a, b) => (a.time as number) - (b.time as number))
    markersRef.current?.setMarkers(markers)
    const t = showTrades ? trades.find(x => x.id === selectedId) : undefined
    drawRef.current?.update({ zone: t ? { entryT: t.entryTime, exitT: t.exitTime, entry: t.entry, sl: t.sl, tp: t.tp, exit: t.exit, win: t.pnl >= 0 } : null })
  }, [trades, selectedId, showTrades, sec, bars])

  /* zoom to the selected trade */
  useEffect(() => {
    const chart = chartRef.current
    const t = trades.find(x => x.id === selectedId)
    if (!chart || !t) return
    const pad = Math.max(sec * 25, (t.exitTime - t.entryTime) * 0.6)
    chart.timeScale().setVisibleRange({ from: (t.entryTime - pad) as UTCTimestamp, to: (t.exitTime + pad) as UTCTimestamp })
  }, [selectedId, trades, sec])

  /* drawings -> primitive + persistence */
  useEffect(() => {
    drawRef.current?.update({ drawings })
  }, [drawings])
  const commit = useCallback((next: Drawing[]) => {
    setDrawings(next)
    storage.set(drawingsKey, next)
  }, [drawingsKey])

  /* pointer: drawing, erasing, legend */
  useEffect(() => {
    const chart = chartRef.current, series = candleRef.current
    if (!chart || !series) return
    // Panning while placing points feels wrong; lock it for drawing tools.
    chart.applyOptions({ handleScroll: { pressedMouseMove: tool === "cursor", mouseWheel: true, horzTouchDrag: tool === "cursor", vertTouchDrag: false } })

    const onClick = (param: MouseEventParams<Time>) => {
      if (!param.point || tool === "cursor") return
      if (tool === "eraser") {
        const id = drawRef.current?.hit(param.point.x, param.point.y)
        if (id) commit(drawings.filter(d => d.id !== id))
        return
      }
      const pt = pointAt(param.point.x, param.point.y)
      if (!pt) return
      if (tool === "hline") {
        commit([...drawings, { id: uid(), type: "hline", p: pt.p }])
        setTool("cursor")
        return
      }
      if (!pending) {
        setPending(pt)
        return
      }
      commit([...drawings, { id: uid(), type: tool, a: pending, b: pt } as Drawing])
      setPending(null)
      drawRef.current?.update({ preview: null })
      setTool("cursor")
    }

    const onMove = (param: MouseEventParams<Time>) => {
      if (pending && param.point && (tool === "trend" || tool === "rect" || tool === "fib")) {
        const pt = pointAt(param.point.x, param.point.y)
        if (pt) drawRef.current?.update({ preview: { id: "preview", type: tool, a: pending, b: pt } as Drawing })
      }
      const bar = param.seriesData.get(series) as { open: number; high: number; low: number; close: number } | undefined
      if (!bar || param.time == null) { setLegend(null); return }
      const values: Legend["values"] = []
      for (const [label, s] of indRef.current) {
        const d = param.seriesData.get(s) as { value?: number } | undefined
        if (d?.value != null && !label.startsWith("BB ") && label !== "MACD hist") values.push({ label, color: (s.options() as { color?: string }).color ?? C.text, value: d.value })
      }
      const idx = timesRef.current.indexOf(param.time as number)
      setLegend({ o: bar.open, h: bar.high, l: bar.low, c: bar.close, prevClose: idx > 0 ? bars[idx - 1]?.[4] : undefined, values })
    }

    chart.subscribeClick(onClick)
    chart.subscribeCrosshairMove(onMove)
    return () => {
      chart.unsubscribeClick(onClick)
      chart.unsubscribeCrosshairMove(onMove)
    }
  }, [tool, pending, drawings, commit, pointAt, bars])

  /* keyboard: Esc cancels / exits fullscreen */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      if (pending || tool !== "cursor") {
        setPending(null)
        drawRef.current?.update({ preview: null })
        setTool("cursor")
      } else if (fullscreen) setFullscreen(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [pending, tool, fullscreen])

  const chooseTool = (t: Tool) => {
    setPending(null)
    drawRef.current?.update({ preview: null })
    setTool(prev => (prev === t && t !== "cursor" ? "cursor" : t))
  }
  const resetView = () => {
    const n = bars.length
    onSelect?.(null)
    chartRef.current?.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 150), to: n + 6 })
    chartRef.current?.priceScale("right").applyOptions({ autoScale: true })
  }
  const toggleIndicator = (id: IndicatorId) => {
    setIndicators(prev => {
      const next = prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
      storage.set("yafi:bt-indicators", next)
      return next
    })
  }

  const baseIdx = TIMEFRAMES.indexOf(baseTimeframe)
  const shown = legend ?? (bars.length ? { o: bars[bars.length - 1][1], h: bars[bars.length - 1][2], l: bars[bars.length - 1][3], c: lastClose, prevClose: bars[bars.length - 2]?.[4], values: [] } : null)
  const chg = shown?.prevClose ? ((shown.c - shown.prevClose) / shown.prevClose) * 100 : null
  const toolHint = pending ? "Click the second point · Esc to cancel" : TOOL_LIST.find(t => t.id === tool && t.id !== "cursor")?.hint
  const chartHeight = fullscreen ? undefined : `calc(var(--bt-chart-h) + ${ownPanes.length} * var(--bt-pane-h))`

  return (
    <div
      className={cn(
        "flex flex-col overflow-hidden rounded-xl border border-border bg-card [--bt-chart-h:260px] [--bt-pane-h:96px] md:[--bt-chart-h:420px]",
        fullscreen && "fixed inset-2 z-50 shadow-2xl md:inset-4",
      )}
    >
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-3 py-2">
        <button type="button" onClick={() => setOpen(o => !o)} className="flex items-center gap-1.5 md:pointer-events-none" aria-expanded={open}>
          <ChevronDown className={cn("size-4 text-muted-foreground transition-transform md:hidden", !open && "-rotate-90")} />
          <span className="font-mono text-sm font-semibold tracking-tight">{symbol}</span>
          <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">{tf}</span>
        </button>

        <div className="flex items-center rounded-lg bg-secondary p-0.5" role="group" aria-label="Chart timeframe">
          {TIMEFRAMES.map((t, i) => (
            <button
              key={t}
              type="button"
              disabled={i < baseIdx}
              title={i < baseIdx ? `Lower than the backtest timeframe (${baseTimeframe}): run a ${t} backtest to see it` : `${t} candles`}
              onClick={() => setTf(t)}
              className={cn("rounded-md px-2 py-1 font-mono text-[11px] transition-colors disabled:cursor-not-allowed disabled:opacity-25", tf === t ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
            >
              {t}
            </button>
          ))}
        </div>

        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
              <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={1.6} aria-hidden><path d="M3 17l5-6 4 3 4-7 5 5" /></svg>
              Indicators{indicators.length ? <span className="rounded-full bg-brand-soft px-1.5 text-[10px] text-brand">{indicators.length}</span> : null}
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-60 p-2">
            {INDICATORS.map(ind => (
              <label key={ind.id} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-accent">
                <Checkbox checked={indicators.includes(ind.id)} onCheckedChange={() => toggleIndicator(ind.id)} />
                <span className="flex-1">{ind.label}</span>
                {ind.pane === "own" && <span className="text-[10px] text-muted-foreground">pane</span>}
              </label>
            ))}
          </PopoverContent>
        </Popover>

        <button
          type="button"
          onClick={() => setShowTrades(s => !s)}
          aria-pressed={showTrades}
          className={cn("rounded-lg px-2 py-1.5 text-xs font-medium transition-colors", showTrades ? "text-foreground hover:bg-accent" : "text-muted-foreground line-through hover:bg-accent")}
        >
          Trades ({trades.length})
        </button>

        <div className="ml-auto flex items-center gap-0.5">
          <ToolButton label="Reset view" onClick={resetView}>{ICONS.fit}</ToolButton>
          <ToolButton label={fullscreen ? "Exit fullscreen (Esc)" : "Fullscreen"} onClick={() => setFullscreen(f => !f)}>{fullscreen ? ICONS.shrink : ICONS.expand}</ToolButton>
        </div>
      </div>

      <div className={cn("flex min-h-0 flex-1 flex-col md:flex-row", !open && "hidden md:flex")}>
        {/* Tool rail */}
        <div className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border px-2 py-1 md:flex-col md:border-b-0 md:border-r md:px-1 md:py-2">
          {TOOL_LIST.map(t => (
            <ToolButton key={t.id} label={`${t.label} · ${t.hint}`} active={tool === t.id} onClick={() => chooseTool(t.id)}>{ICONS[t.id]}</ToolButton>
          ))}
          <div className="mx-1 h-5 w-px bg-border md:mx-0 md:my-1 md:h-px md:w-5" />
          <ToolButton label="Undo last drawing" disabled={!drawings.length} onClick={() => commit(drawings.slice(0, -1))}>{ICONS.undo}</ToolButton>
          <ToolButton label="Remove all drawings" disabled={!drawings.length} onClick={() => { if (window.confirm(`Remove all ${drawings.length} drawings on ${symbol}?`)) commit([]) }}>{ICONS.clear}</ToolButton>
        </div>

        {/* Chart (candlestick palette & dark surface inspired by Crypto Candle Chart) */}
        <div className="relative min-w-0 flex-1 bg-[#161616]">
          {shown && (
            <div className="pointer-events-none absolute left-3 top-2 z-10 space-y-0.5 font-mono text-[11px] tabular">
              <div className="flex flex-wrap items-center gap-x-2.5">
                {(["o", "h", "l", "c"] as const).map(k => (
                  <span key={k} className="text-[#cacaca]/70">
                    {k.toUpperCase()} <span className={shown.c >= shown.o ? "text-[#3fcf6a]" : "text-[#f06464]"}>{fmt(shown[k])}</span>
                  </span>
                ))}
                {chg != null && (
                  <span
                    className={cn(
                      "inline-flex h-[18px] items-center rounded-full px-1.5 text-[10px] font-medium",
                      chg >= 0 ? "bg-[#12301f] text-[#7ee2a0]" : "bg-[#3a1719] text-[#ff9a9a]"
                    )}
                  >
                    {chg >= 0 ? "+" : "−"}{Math.abs(chg).toFixed(2)}%
                  </span>
                )}
              </div>
              {shown.values.length > 0 && (
                <div className="flex flex-wrap gap-x-2.5">
                  {shown.values.map(v => <span key={v.label} style={{ color: v.color }}>{v.label} {v.label === "RSI" ? v.value.toFixed(1) : v.label.startsWith("MACD") || v.label === "Signal" ? v.value.toFixed(precision + 1) : fmt(v.value)}</span>)}
                </div>
              )}
            </div>
          )}
          {toolHint && (
            <div className="pointer-events-none absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full border border-border bg-background/90 px-3 py-1 text-[11px] text-muted-foreground shadow-sm backdrop-blur">
              {toolHint}
            </div>
          )}
          <div
            ref={containerRef}
            className={cn("w-full", fullscreen ? "h-full" : "", tool !== "cursor" && "cursor-crosshair")}
            style={chartHeight ? { height: chartHeight } : undefined}
          />
        </div>
      </div>
    </div>
  )
}

export default PriceChart
