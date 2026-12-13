"use client"

import React, { useMemo, useState } from "react"
import { motion, useReducedMotion, type Variants } from "framer-motion"
import { useTheme } from "next-themes"
import { BorderBeam } from "border-beam"
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts"
import { useDashboard } from "@/context/dashboard-context"
import { Panel, PanelBody, PanelHeader, StatCard, EmptyState, formatMoney, pnlTone } from "@/components/kit"
import { AnimatedNumber } from "@/components/animated-number"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Download, ChevronLeft, ChevronRight, Loader2, AlertTriangle, Info, Target, Trophy, Activity, TrendingUp, TrendingDown, Percent, Zap, Flame, BarChart3 } from "@/components/icons"
import type { BacktestResultPayload, Breakdown, GridCell } from "@/lib/backtest/stats"
import type { SimTrade } from "@/lib/backtest/engine"
import { calculateMetrics, calculateAvgRR, isClosedTrade } from "@/lib/trading-metrics"
import { resolveSymbol } from "@/lib/market-data/symbols"
import { cn } from "@/lib/utils"

const money = (n: number) => formatMoney(n, { sign: true })
const pct = (n: number) => `${n.toFixed(1)}%`
const fixed2 = (n: number) => n.toFixed(2)
const signedR = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}R`
const pfText = (pf: number | null) => (pf == null ? "∞" : pf ? pf.toFixed(2) : "—")
const PRICE_DIGITS = (p: number) => (p >= 1000 ? 2 : p >= 10 ? 3 : 5)
const fmtPrice = (p: number) => p.toFixed(PRICE_DIGITS(p))
const dt = (t: number) => new Date(t * 1000)
const fmtDate = (t: number) => dt(t).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" })
const fmtTime = (t: number) => dt(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })

const tooltipStyle = { background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }
const axis = { stroke: "var(--muted-foreground)", fontSize: 11, tickLine: false, axisLine: false } as const

/* ---------- Summary ---------- */

function Summary({ r }: { r: BacktestResultPayload }) {
  const reduce = useReducedMotion()
  const { resolvedTheme } = useTheme()
  const s = r.stats
  const profitable = s.netPnl > 0 && (s.profitFactor == null || s.profitFactor >= 1)
  // The single strongest card gets the beam: P&L when the system makes money.
  const best = profitable ? "pnl" : s.winRate >= 50 ? "winrate" : null

  const cards: { id: string; node: React.ReactNode }[] = [
    { id: "trades", node: <StatCard label="Total trades" value={<AnimatedNumber value={s.totalTrades} format={n => String(Math.round(n))} />} icon={Activity} sub={`${s.wins}W · ${s.losses}L · ${s.breakevens} BE`} /> },
    { id: "winrate", node: <StatCard label="Win rate" value={<AnimatedNumber value={s.winRate} format={pct} />} icon={Target} tone={s.winRate >= 50 ? "profit" : "default"} /> },
    { id: "pf", node: <StatCard label="Profit factor" value={s.profitFactor == null ? "∞" : <AnimatedNumber value={s.profitFactor} format={fixed2} />} icon={Trophy} tone={s.profitFactor == null || s.profitFactor >= 1 ? "profit" : "loss"} /> },
    { id: "pnl", node: <StatCard label="Net P&L" value={<AnimatedNumber value={s.netPnl} format={money} />} tone={pnlTone(s.netPnl)} icon={s.netPnl >= 0 ? TrendingUp : TrendingDown} sub={<AnimatedNumber value={s.netPnlPct} format={n => `${n >= 0 ? "+" : ""}${n.toFixed(2)}% · ends ${formatMoney(s.endingBalance)}`} />} /> },
    { id: "dd", node: <StatCard label="Max drawdown" value={<AnimatedNumber value={s.maxDrawdownPct} format={pct} />} tone={s.maxDrawdownPct > 0 ? "loss" : "default"} icon={TrendingDown} sub={formatMoney(-s.maxDrawdown)} /> },
    { id: "sharpe", node: <StatCard label="Sharpe ratio" value={s.sharpe == null ? "—" : <AnimatedNumber value={s.sharpe} format={fixed2} />} icon={BarChart3} sub="Per trade, not annualised" /> },
    { id: "rr", node: <StatCard label="Avg RR achieved" value={<AnimatedNumber value={s.avgR} format={signedR} />} tone={pnlTone(s.avgR)} icon={Percent} /> },
    { id: "exp", node: <StatCard label="Expectancy / trade" value={<AnimatedNumber value={s.expectancy} format={money} />} tone={pnlTone(s.expectancy)} icon={Zap} /> },
    { id: "streak", node: <StatCard label="Max streak" value={<span><span className="text-profit">{s.maxWinStreak}W</span> <span className="text-muted-foreground">/</span> <span className="text-loss">{s.maxLossStreak}L</span></span>} icon={Flame} sub="Consecutive wins / losses" /> },
  ]

  const container: Variants = { hidden: {}, show: { transition: { staggerChildren: reduce ? 0 : 0.05 } } }
  const item: Variants = reduce ? { hidden: { opacity: 0 }, show: { opacity: 1 } } : { hidden: { opacity: 0, y: 14 }, show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: [0.22, 1, 0.36, 1] } } }

  return (
    <motion.div variants={container} initial="hidden" animate="show" className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-3 2xl:grid-cols-5">
      {cards.map(c => (
        <motion.div key={c.id} variants={item} className="min-w-0">
          {c.id === best ? (
            <BorderBeam size="md" colorVariant="forest" theme={resolvedTheme === "light" ? "light" : "dark"} strength={0.7}>
              <div className="h-full rounded-xl">{c.node}</div>
            </BorderBeam>
          ) : c.node}
        </motion.div>
      ))}
    </motion.div>
  )
}

function DirectionSplit({ r }: { r: BacktestResultPayload }) {
  if (!r.byDirection) return null
  const rows = [["Buy", r.byDirection.buy], ["Sell", r.byDirection.sell]] as const
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full text-sm">
        <thead className="bg-secondary/40 text-xs text-muted-foreground">
          <tr>{["Direction", "Trades", "Win rate", "Profit factor", "Net P&L", "Max DD"].map((h, i) => <th key={h} className={cn("px-3 py-2 font-medium", i ? "text-right" : "text-left")}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(([name, s]) => (
            <tr key={name} className="border-t border-border">
              <td className="px-3 py-2 font-medium">{name}</td>
              <td className="px-3 py-2 text-right font-mono tabular">{s.totalTrades}</td>
              <td className="px-3 py-2 text-right font-mono tabular">{pct(s.winRate)}</td>
              <td className="px-3 py-2 text-right font-mono tabular">{pfText(s.profitFactor)}</td>
              <td className={cn("px-3 py-2 text-right font-mono tabular", s.netPnl > 0 ? "text-profit" : s.netPnl < 0 ? "text-loss" : "")}>{money(s.netPnl)}</td>
              <td className="px-3 py-2 text-right font-mono tabular">{pct(s.maxDrawdownPct)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/* ---------- Tab 1: Equity ---------- */

function EquityTab({ r }: { r: BacktestResultPayload }) {
  const [asPct, setAsPct] = useState(false)
  const start = r.config.startingBalance
  const data = r.equity.map(p => ({
    day: p.day,
    value: asPct ? (p.balance / start - 1) * 100 : p.balance,
    benchmark: asPct ? (p.benchmark / start - 1) * 100 : p.benchmark,
    dd: -p.drawdownPct,
  }))
  const fmt = (v: number) => (asPct ? `${v >= 0 ? "+" : ""}${v.toFixed(1)}%` : formatMoney(v, { compact: true }))
  if (data.length < 2) return <EmptyState title="Not enough data for an equity curve" />
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-brand" /> Strategy</span>
          <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded border-t border-dashed border-muted-foreground" /> Buy &amp; hold {r.symbol.key}</span>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className={cn(!asPct && "text-foreground", "text-muted-foreground")}>$</span>
          <Switch checked={asPct} onCheckedChange={setAsPct} aria-label="Show % growth" />
          <span className={cn(asPct && "text-foreground", "text-muted-foreground")}>% growth</span>
        </div>
      </div>
      <div className="h-[260px]">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} syncId="bt-equity">
            <defs>
              <linearGradient id="bt-eq" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--brand)" stopOpacity={0.34} />
                <stop offset="100%" stopColor="var(--brand)" stopOpacity={0.02} />
              </linearGradient>
              <filter id="bt-glow" x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation="2.5" result="blur" />
                <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
              </filter>
            </defs>
            <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="day" {...axis} minTickGap={40} />
            <YAxis {...axis} width={64} tickFormatter={fmt} domain={["auto", "auto"]} />
            <Tooltip contentStyle={tooltipStyle} formatter={(v: number, n: string) => [fmt(v), n === "value" ? "Strategy" : "Buy & hold"]} />
            {asPct && <ReferenceLine y={0} stroke="var(--border)" />}
            <Area type="monotone" dataKey="value" stroke="var(--brand)" strokeWidth={2.2} filter="url(#bt-glow)" fill="url(#bt-eq)" isAnimationActive={false} />
            <Line type="monotone" dataKey="benchmark" stroke="var(--muted-foreground)" strokeDasharray="4 4" dot={false} strokeWidth={1.5} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div>
        <p className="mb-1 text-xs text-muted-foreground">Drawdown from peak</p>
        <div className="h-[110px]">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 0, right: 8, left: 0, bottom: 0 }} syncId="bt-equity">
              <XAxis dataKey="day" hide />
              <YAxis {...axis} width={64} tickFormatter={v => `${v.toFixed(0)}%`} domain={["dataMin", 0]} />
              <Tooltip contentStyle={tooltipStyle} formatter={(v: number) => [`${v.toFixed(2)}%`, "Drawdown"]} />
              <Area type="monotone" dataKey="dd" stroke="var(--loss)" fill="var(--loss)" fillOpacity={0.25} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}

/* ---------- Tab 2: Analysis ---------- */

function BreakdownChart({ title, rows }: { title: string; rows: Breakdown[] }) {
  return (
    <div className="rounded-lg border border-border bg-background/40 p-3">
      <p className="mb-2 text-xs font-medium">{title}</p>
      {rows.length ? (
        <div className="h-[170px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
              <defs>
                <pattern id={`bt-hp-${title.replace(/\W+/g, "")}`} width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
                  <rect width="6" height="6" fill="var(--profit)" fillOpacity={0.2} />
                  <line x1="0" y1="0" x2="0" y2="6" stroke="var(--profit)" strokeWidth="2.4" strokeOpacity={0.85} />
                </pattern>
                <pattern id={`bt-hl-${title.replace(/\W+/g, "")}`} width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
                  <rect width="6" height="6" fill="var(--loss)" fillOpacity={0.2} />
                  <line x1="0" y1="0" x2="0" y2="6" stroke="var(--loss)" strokeWidth="2.4" strokeOpacity={0.85} />
                </pattern>
              </defs>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="key" {...axis} interval={0} tickFormatter={(k: string) => k.replace("London/New York Overlap", "Overlap")} />
              <YAxis {...axis} width={52} tickFormatter={v => formatMoney(v, { compact: true })} />
              <ReferenceLine y={0} stroke="var(--border)" />
              <Tooltip
                contentStyle={tooltipStyle}
                cursor={{ fill: "var(--accent)", opacity: 0.3 }}
                formatter={(v: number, _n: string, p: any) => [`${money(v)} · ${p.payload.trades} trades · ${pct(p.payload.winRate)} win`, "Net P&L"]}
              />
              <Bar dataKey="netPnl" radius={[5, 5, 0, 0]} isAnimationActive={false}>
                {rows.map(r => (
                  <Cell
                    key={r.key}
                    fill={r.netPnl >= 0 ? `url(#bt-hp-${title.replace(/\W+/g, "")})` : `url(#bt-hl-${title.replace(/\W+/g, "")})`}
                    stroke={r.netPnl >= 0 ? "var(--profit)" : "var(--loss)"}
                    strokeWidth={0.9}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : <p className="py-8 text-center text-xs text-muted-foreground">No trades</p>}
    </div>
  )
}

function AnalysisTab({ r }: { r: BacktestResultPayload }) {
  const b = r.breakdowns
  const extremes = (rows: Breakdown[], label: string) => {
    const withTrades = rows.filter(x => x.trades > 0)
    if (withTrades.length < 2) return null
    const sorted = [...withTrades].sort((a, z) => z.netPnl - a.netPnl)
    return { label, best: sorted[0], worst: sorted[sorted.length - 1] }
  }
  const periods = [extremes(b.month, "Month"), extremes(b.weekday, "Day"), extremes(b.session, "Session")].filter(Boolean) as { label: string; best: Breakdown; worst: Breakdown }[]
  return (
    <div className="space-y-4">
      {periods.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-3">
          {periods.map(p => (
            <div key={p.label} className="rounded-lg border border-border bg-background/40 p-3 text-sm">
              <p className="text-xs text-muted-foreground">Best / worst {p.label.toLowerCase()}</p>
              <p className="mt-1.5 flex justify-between gap-2"><span className="truncate">{p.best.key}</span><span className="font-mono text-profit tabular">{money(p.best.netPnl)}</span></p>
              <p className="flex justify-between gap-2"><span className="truncate">{p.worst.key}</span><span className="font-mono text-loss tabular">{money(p.worst.netPnl)}</span></p>
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <BreakdownChart title="By day of week" rows={b.weekday} />
        <BreakdownChart title="By session (UTC)" rows={b.session} />
        <BreakdownChart title="By month" rows={b.month} />
        <BreakdownChart title="By direction" rows={b.direction} />
      </div>
    </div>
  )
}

/* ---------- Tab 3: Trades ---------- */

const PAGE = 20

function toCsv(r: BacktestResultPayload): string {
  const head = ["#", "Date", "Time (UTC)", "Direction", "Entry", "SL", "TP", "Exit", "Exit reason", "Result", "Lots", "PnL", "R", "Balance"]
  const rows = r.trades.map(t => [
    t.id, dt(t.entryTime).toISOString().slice(0, 10), fmtTime(t.entryTime), t.direction, t.entry, t.sl, t.tp, t.exit, t.exitReason,
    t.pnl > 0 ? "win" : t.pnl < 0 ? "loss" : "breakeven", t.lots, t.pnl.toFixed(2), t.r.toFixed(2), t.balance.toFixed(2),
  ])
  return [head, ...rows].map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n")
}

function TradesTab({ r, selectedId, onSelect }: { r: BacktestResultPayload; selectedId: number | null; onSelect: (id: number) => void }) {
  const [page, setPage] = useState(0)
  const pages = Math.max(1, Math.ceil(r.trades.length / PAGE))
  const rows = r.trades.slice(page * PAGE, page * PAGE + PAGE)
  const download = () => {
    const url = URL.createObjectURL(new Blob([toCsv(r)], { type: "text/csv;charset=utf-8" }))
    const a = document.createElement("a")
    a.href = url
    a.download = `YAFI-backtest-${r.symbol.key}-${r.config.timeframe}-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }
  if (!r.trades.length) return <EmptyState title="No trades" description="No candle matched your entry conditions. Try loosening the filters or a longer date range." />
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">Click a trade to see it on the chart. Times are UTC.</p>
        <Button variant="outline" size="sm" onClick={download}><Download /> Export CSV</Button>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="bg-secondary/40 text-xs text-muted-foreground">
            <tr>{["#", "Date", "Time", "Side", "Entry", "SL", "TP", "Exit", "Result", "P&L", "Balance"].map((h, i) => <th key={h} className={cn("px-3 py-2 font-medium", i > 3 ? "text-right" : "text-left")}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((t: SimTrade) => {
              const win = t.pnl > 0, loss = t.pnl < 0
              return (
                <tr
                  key={t.id}
                  onClick={() => onSelect(t.id)}
                  className={cn("cursor-pointer border-t border-border transition-colors hover:bg-accent/40", t.id === selectedId && "bg-accent/50", win && "win-row")}
                  aria-selected={t.id === selectedId}
                >
                  <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{t.id}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDate(t.entryTime)}</td>
                  <td className="px-3 py-2 font-mono text-xs">{fmtTime(t.entryTime)}</td>
                  <td className={cn("px-3 py-2 text-xs font-medium uppercase", t.direction === "buy" ? "text-sky-400" : "text-orange-400")}>{t.direction}</td>
                  <td className="px-3 py-2 text-right font-mono tabular">{fmtPrice(t.entry)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular text-loss/80">{fmtPrice(t.sl)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular text-profit/80">{fmtPrice(t.tp)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular">{fmtPrice(t.exit)}</td>
                  <td className="px-3 py-2 text-right">
                    <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", win ? "bg-profit/10 text-profit" : loss ? "bg-loss/10 text-loss" : "bg-secondary text-muted-foreground")}>
                      {t.exitReason === "tp" ? "TP" : t.exitReason === "sl" ? "SL" : t.exitReason === "trail" ? "Trail" : "End"}
                    </span>
                  </td>
                  <td className={cn("px-3 py-2 text-right font-mono font-medium tabular", win ? "text-profit" : loss ? "text-loss" : "")}>{money(t.pnl)}</td>
                  <td className="px-3 py-2 text-right font-mono tabular">{formatMoney(t.balance)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{r.trades.length} trades · page {page + 1} of {pages}</span>
        <div className="flex gap-1">
          <Button variant="outline" size="sm" onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0} aria-label="Previous page"><ChevronLeft /></Button>
          <Button variant="outline" size="sm" onClick={() => setPage(p => Math.min(pages - 1, p + 1))} disabled={page >= pages - 1} aria-label="Next page"><ChevronRight /></Button>
        </div>
      </div>
    </div>
  )
}

/* ---------- Tab 4: Compare vs real ---------- */

function CompareTab({ r }: { r: BacktestResultPayload }) {
  const { trades, performanceMetrics } = useDashboard()
  const [inRange, setInRange] = useState(false)
  const real = useMemo(() => {
    const from = Date.parse(r.range.from), to = Date.parse(r.range.to)
    return trades.filter(t => isClosedTrade(t) && resolveSymbol(t.symbol || "").key === r.symbol.key)
      .filter(t => !inRange || ((tt => tt >= from && tt < to)(Date.parse(t.exitTime || t.entryTime))))
  }, [trades, r, inRange])

  if (!real.length) {
    return <EmptyState title={`No real ${r.symbol.key} trades${inRange ? " in this date range" : ""} yet`} description="Log or import trades on this symbol and this tab compares your actual results with the backtest." />
  }
  const m = calculateMetrics(real as any, performanceMetrics.totalDeposit || 0)
  const realAvgR = calculateAvgRR(real)
  const s = r.stats
  const rows: { label: string; bt: string; real: string; diff?: number; higherIsBetter?: boolean; unit?: string }[] = [
    { label: "Trades", bt: String(s.totalTrades), real: String(m.closedTrades) },
    { label: "Win rate", bt: pct(s.winRate), real: pct(m.winRateExcludingBreakevens), diff: m.winRateExcludingBreakevens - s.winRate, higherIsBetter: true, unit: " pts" },
    { label: "Profit factor", bt: pfText(s.profitFactor), real: pfText(Number.isFinite(m.profitFactor) ? m.profitFactor : null), diff: Number.isFinite(m.profitFactor) && s.profitFactor != null ? m.profitFactor - s.profitFactor : undefined, higherIsBetter: true },
    { label: "Max drawdown", bt: `${pct(s.maxDrawdownPct)} (${formatMoney(s.maxDrawdown)})`, real: m.maxDrawdownPct ? `${pct(m.maxDrawdownPct)} (${formatMoney(m.maxDrawdown)})` : formatMoney(m.maxDrawdown), diff: m.maxDrawdownPct ? m.maxDrawdownPct - s.maxDrawdownPct : undefined, higherIsBetter: false, unit: " pts" },
    { label: "Avg R per trade", bt: signedR(s.avgR), real: signedR(realAvgR), diff: realAvgR - s.avgR, higherIsBetter: true, unit: "R" },
    { label: "Expectancy / trade", bt: money(s.expectancy), real: money(m.expectancyPerClosed) },
  ]
  const wrGap = m.winRateExcludingBreakevens - s.winRate
  const verdict = Math.abs(wrGap) < 5
    ? "Your real win rate tracks the backtest closely: you’re executing this kind of setup consistently."
    : wrGap < 0
      ? `You win ${Math.abs(wrGap).toFixed(1)} points less often than the backtest. That gap is usually execution: late entries, moved stops or skipped rules.`
      : `You win ${wrGap.toFixed(1)} points more often than this mechanical version. Your discretion is adding an edge the rules don’t capture.`

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">Backtest vs your <b>{m.closedTrades}</b> real {r.symbol.key} trades</p>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Switch checked={inRange} onCheckedChange={setInRange} /> Only trades within the backtest dates
        </label>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="bg-secondary/40 text-xs text-muted-foreground">
            <tr><th className="px-3 py-2 text-left font-medium">Metric</th><th className="px-3 py-2 text-right font-medium">Backtest</th><th className="px-3 py-2 text-right font-medium">Your real trades</th><th className="px-3 py-2 text-right font-medium">Difference</th></tr>
          </thead>
          <tbody>
            {rows.map(row => {
              const good = row.diff == null ? null : row.higherIsBetter ? row.diff >= 0 : row.diff <= 0
              return (
                <tr key={row.label} className="border-t border-border">
                  <td className="px-3 py-2">{row.label}</td>
                  <td className="px-3 py-2 text-right font-mono tabular">{row.bt}</td>
                  <td className="px-3 py-2 text-right font-mono tabular">{row.real}</td>
                  <td className={cn("px-3 py-2 text-right font-mono tabular", good == null ? "text-muted-foreground" : good ? "text-profit" : "text-loss")}>
                    {row.diff == null ? "—" : `${row.diff >= 0 ? "+" : ""}${row.diff.toFixed(2)}${row.unit ?? ""}`}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="flex gap-2 rounded-lg border border-brand/25 bg-brand-soft p-3 text-sm">
        <Info className="mt-0.5 size-4 shrink-0 text-brand" />
        <p>{verdict} <span className="text-muted-foreground">Dollar figures differ in scale (your real position sizes vary); compare rates and R.</span></p>
      </div>
    </div>
  )
}

/* ---------- Tab 5: Optimisation ---------- */

function heat(pf: number | null, min: number, max: number) {
  const v = pf == null ? max : pf
  const t = max > min ? (v - min) / (max - min) : 0.5
  return `hsl(${Math.round(t * 130)} 55% ${22 + t * 10}%)`
}

function OptimizeTab({ r }: { r: BacktestResultPayload }) {
  const [sl, setSl] = useState({ from: 10, to: 30, step: 5 })
  const [tp, setTp] = useState({ from: 20, to: 60, step: 10 })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [grid, setGrid] = useState<{ cells: GridCell[]; sl: number[]; tp: number[] } | null>(null)

  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/backtest/optimize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: r.config, sl, tp }) })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "Optimisation failed")
      setGrid(json)
    } catch (err: any) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const scored = grid?.cells.filter(c => c.trades > 0) ?? []
  const pfs = scored.map(c => c.profitFactor ?? Infinity).filter(Number.isFinite)
  const min = pfs.length ? Math.min(...pfs) : 0
  const max = pfs.length ? Math.max(...pfs) : 1
  const best = scored.reduce<GridCell | null>((b, c) => {
    const v = c.profitFactor ?? Infinity, bv = b ? (b.profitFactor ?? Infinity) : -1
    return v > bv || (v === bv && b && c.netPnl > b.netPnl) ? c : b
  }, null)

  const axisInputs = (label: string, v: typeof sl, set: (x: typeof sl) => void) => (
    <div className="space-y-1.5">
      <Label className="text-xs">{label} (pips: from / to / step)</Label>
      <div className="grid grid-cols-3 gap-2">
        {(["from", "to", "step"] as const).map(k => (
          <Input key={k} type="number" aria-label={`${label} ${k}`} value={v[k]} min={0} onChange={e => set({ ...v, [k]: Number(e.target.value) })} className="h-9 font-mono" />
        ))}
      </div>
    </div>
  )

  return (
    <div className="space-y-4">
      <div className="flex gap-2 rounded-lg border border-warning/25 bg-warning/5 p-3 text-xs">
        <AlertTriangle className="mt-px size-4 shrink-0 text-warning" />
        Past optimization does not guarantee future results. The best cell on historical data is often curve-fitted; prefer areas where neighbouring cells are also green.
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {axisInputs("Stop loss", sl, setSl)}
        {axisInputs("Take profit", tp, setTp)}
      </div>
      <div className="flex items-center gap-3">
        <Button onClick={run} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Zap />} {busy ? "Optimising…" : "Run optimisation"}</Button>
        <p className="text-xs text-muted-foreground">Uses the cached prices from this run (no extra API requests). 1 pip = {r.symbol.pipLabel}. Max 100 combinations.</p>
      </div>
      {error && <p className="text-sm text-loss">{error}</p>}
      {grid && (
        <div className="space-y-2">
          <div className="overflow-x-auto">
            <table className="border-separate border-spacing-1 text-xs">
              <thead>
                <tr>
                  <th className="px-2 text-left font-medium text-muted-foreground">SL \ TP</th>
                  {grid.tp.map(t => <th key={t} className="px-2 font-mono font-medium text-muted-foreground">{t}</th>)}
                </tr>
              </thead>
              <tbody>
                {grid.sl.map(s => (
                  <tr key={s}>
                    <th className="px-2 text-right font-mono font-medium text-muted-foreground">{s}</th>
                    {grid.tp.map(t => {
                      const c = grid.cells.find(x => x.sl === s && x.tp === t)!
                      const isBest = best && c.sl === best.sl && c.tp === best.tp
                      return (
                        <td
                          key={t}
                          title={`SL ${s} / TP ${t}: ${c.trades} trades, ${pct(c.winRate)} win, ${money(c.netPnl)}, max DD ${pct(c.maxDrawdownPct)}`}
                          className={cn("h-12 min-w-[64px] rounded-md text-center align-middle font-mono text-white/90", isBest && "ring-2 ring-profit ring-offset-1 ring-offset-background")}
                          style={{ background: c.trades ? heat(c.profitFactor, min, max) : "var(--secondary)" }}
                        >
                          <div className="font-semibold">{c.trades ? pfText(c.profitFactor) : "—"}</div>
                          <div className="text-[10px] opacity-75">{c.trades ? `${c.trades}t` : "no trades"}</div>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {best && (
            <p className="text-sm">
              Best: <b className="text-profit">SL {best.sl} / TP {best.tp} pips</b> · profit factor {pfText(best.profitFactor)} · {best.trades} trades · {pct(best.winRate)} win · {money(best.netPnl)}
            </p>
          )}
          <p className="text-xs text-muted-foreground">Cells show profit factor (red = worst, green = best) and trade count.</p>
        </div>
      )}
    </div>
  )
}

/* ---------- Panel ---------- */

export function BacktestResults({ result, selectedId, onSelectTrade }: { result: BacktestResultPayload; selectedId: number | null; onSelectTrade: (id: number) => void }) {
  return (
    <div className="space-y-4">
      {result.warnings.map((w, i) => (
        <div key={i} className="flex gap-2 rounded-lg border border-warning/25 bg-warning/5 p-3 text-xs"><AlertTriangle className="mt-px size-4 shrink-0 text-warning" />{w}</div>
      ))}
      <Summary r={result} />
      <DirectionSplit r={result} />
      <Panel>
        <PanelHeader title="Detailed results" description={`${result.symbol.key} · ${result.config.timeframe} · ${result.range.from.slice(0, 10)} → ${result.range.to.slice(0, 10)} · ${result.source}`} />
        <PanelBody>
          <Tabs defaultValue="equity">
            <TabsList className="mb-4 h-auto w-full flex-wrap justify-start">
              <TabsTrigger value="equity">Equity curve</TabsTrigger>
              <TabsTrigger value="analysis">Trade analysis</TabsTrigger>
              <TabsTrigger value="trades">Trade list</TabsTrigger>
              <TabsTrigger value="compare">Compare vs real</TabsTrigger>
              <TabsTrigger value="optimize">Optimization</TabsTrigger>
            </TabsList>
            <TabsContent value="equity"><EquityTab r={result} /></TabsContent>
            <TabsContent value="analysis"><AnalysisTab r={result} /></TabsContent>
            <TabsContent value="trades"><TradesTab r={result} selectedId={selectedId} onSelect={onSelectTrade} /></TabsContent>
            <TabsContent value="compare"><CompareTab r={result} /></TabsContent>
            <TabsContent value="optimize"><OptimizeTab r={result} /></TabsContent>
          </Tabs>
        </PanelBody>
      </Panel>
    </div>
  )
}
