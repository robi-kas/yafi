"use client"

import React, { useMemo, useState } from "react"
import Link from "next/link"
import { DashboardLayout } from "@/components/dashboard/dashboard-layout"
import { useDashboard } from "@/context/dashboard-context"
import { ExportReportButton } from "@/components/analytics/export-report"
import {
  EvilClippedEquityChart,
  EvilEdgeRadarChart,
  EvilOutcomeDonutChart,
} from "@/components/dashboard/evil-charts"
import { StockMetricCard, buildDashboardStockMetrics } from "@/components/dashboard/stock-metric-card"
import {
  getPerformanceByRMultiple,
  getPerformanceBySymbol,
  getStrategyPerformance,
  getSharpeRatio,
  getTradeDistributionByDay,
  getWeekdayPerformance,
  getSessionPerformance,
  getHtfBiasAccuracy,
  getEntryModelPerformance,
  getSetupScoreAnalytics,
  getMistakeAnalysis,
  getEmotionalAnalytics,
  getEquityCurveData,
  getMonthlyPerformance,
  getExpectancy,
  getRiskManagement,
  getInsights,
  getEnhancedTrades,
  getAllMetrics,
  type Insight,
} from "@/lib/analytics"
import {
  TrendingUp,
  TrendingDown,
  Target,
  Zap,
  AlertTriangle,
  Info,
  BarChart3,
  Activity,
  Brain,
  Calendar,
  LineChart,
  Sun,
  Star,
  Flame,
  Trophy,
  Sparkles,
  ShieldCheck,
  ArrowRight,
  ArrowRightLeft,
} from "@/components/icons"
import type { IconComponent } from "@/components/icons"
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Line,
  AreaChart,
  Area,
  Cell,
  ComposedChart,
  ReferenceLine,
} from "recharts"
import { Page, PageHeader, Panel, PanelHeader, PanelBody, EmptyState, formatMoney } from "@/components/kit"
import { SymbolLogo, SymbolWithLogo } from "@/components/symbol-logo"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { calcResult, calculateMetrics, isClosedTrade } from "@/lib/trading-metrics"

/* ─── Helpers & Visual Building Blocks ─── */

type Tone = "profit" | "loss" | "default"
type AnalyticsTab = "all" | "performance" | "timing" | "edge"

const toneClass = (t: Tone) => (t === "profit" ? "text-profit" : t === "loss" ? "text-loss" : "text-foreground")
const signTone = (n: number): Tone => (n > 0 ? "profit" : n < 0 ? "loss" : "default")

const money = (v: number) => formatMoney(v, { sign: true })
const pct = (v: number) => `${Number(v).toFixed(1)}%`
const fixed2 = (v: number) => v.toFixed(2)
const signedR = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}R`
const pfFmt = (v: number) => (v === Infinity || !Number.isFinite(v) ? "∞" : v.toFixed(2))
const monthLabel = (key: string) => {
  const [y, mo] = key.split("-").map(Number)
  if (!y || !mo) return key
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" })
}

function Tile({
  label,
  value,
  sub,
  tone = "default",
}: {
  label: string
  value: React.ReactNode
  sub?: string
  tone?: Tone
}) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-background/50 p-3">
      <p className="truncate text-[11px] font-medium text-muted-foreground">{label}</p>
      <div className={cn("mt-1 truncate font-mono text-base font-semibold tabular", toneClass(tone))}>{value}</div>
      {sub && <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{sub}</p>}
    </div>
  )
}

const INSIGHT_ICONS: Record<NonNullable<Insight["category"]>, IconComponent> = {
  symbol: BarChart3,
  timing: Calendar,
  edge: Zap,
  mistake: AlertTriangle,
  risk: ShieldCheck,
  streak: Flame,
}

function InsightCard({ type, title, description, category, metric, symbol }: Insight) {
  const style = {
    positive: {
      card: "border-profit/20 bg-profit/[0.04] hover:border-profit/35",
      badge: "border-profit/25 bg-profit/10 text-profit",
      icon: "bg-profit/10 text-profit",
    },
    negative: {
      card: "border-loss/20 bg-loss/[0.04] hover:border-loss/35",
      badge: "border-loss/25 bg-loss/10 text-loss",
      icon: "bg-loss/10 text-loss",
    },
    neutral: {
      card: "border-border bg-card/80 hover:border-foreground/20",
      badge: "border-border bg-secondary text-muted-foreground",
      icon: "bg-secondary text-muted-foreground",
    },
  }[type]
  const CatIcon = category ? INSIGHT_ICONS[category] : Info
  return (
    <div className={cn("flex flex-col justify-between gap-2.5 rounded-xl border p-4 transition-colors", style.card)}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {symbol ? (
            <SymbolLogo symbol={symbol} size="xs" ringClassName="ring-card" />
          ) : (
            <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-md", style.icon)}>
              <CatIcon className="size-3.5" />
            </span>
          )}
          <p className="truncate text-sm font-medium">{title}</p>
        </div>
        {metric && (
          <span className={cn("shrink-0 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold tabular", style.badge)}>
            {metric}
          </span>
        )}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
    </div>
  )
}

function NoData({ title = "Not enough data yet", description }: { title?: string; description: string }) {
  return <EmptyState icon={Info} title={title} description={description} className="py-10" />
}

type CellDef = string | { value: React.ReactNode; tone?: Tone; mono?: boolean }

function DataTable({
  headers,
  rows,
}: {
  headers: { key: string; label: string; align?: "left" | "right" }[]
  rows: { key: string; cells: CellDef[] }[]
}) {
  return (
    <div className="-mx-5 overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-border">
            {headers.map((h) => (
              <th
                key={h.key}
                className={cn(
                  "px-5 py-2 font-medium text-muted-foreground",
                  h.align === "right" ? "text-right" : "text-left"
                )}
              >
                {h.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-border/60 transition-colors last:border-0 hover:bg-accent/40">
              {r.cells.map((c, i) => {
                const val = typeof c === "string" ? c : c.value
                const tone = typeof c === "string" ? undefined : c.tone
                const mono = typeof c === "string" ? false : !!c.mono
                return (
                  <td
                    key={i}
                    className={cn(
                      "px-5 py-2.5",
                      headers[i]?.align === "right" ? "text-right" : "text-left",
                      tone && toneClass(tone),
                      (mono || headers[i]?.align === "right") && "font-mono tabular"
                    )}
                  >
                    {val}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/* ─── Solid Gradient SVG Defs (direct <defs> helper inside Recharts components so bars NEVER look hollow) ─── */
function renderGradientDefs(idPrefix: string, horizontal = false) {
  const x2 = horizontal ? "1" : "0"
  const y2 = horizontal ? "0" : "1"
  return (
    <defs>
      <linearGradient id={`${idPrefix}-p`} x1="0" y1="0" x2={x2} y2={y2}>
        <stop offset="0%" stopColor="var(--profit)" stopOpacity={0.92} />
        <stop offset="100%" stopColor="var(--profit)" stopOpacity={0.46} />
      </linearGradient>
      <linearGradient id={`${idPrefix}-l`} x1="0" y1="0" x2={x2} y2={y2}>
        <stop offset="0%" stopColor="var(--loss)" stopOpacity={0.92} />
        <stop offset="100%" stopColor="var(--loss)" stopOpacity={0.46} />
      </linearGradient>
      <linearGradient id={`${idPrefix}-b`} x1="0" y1="0" x2={x2} y2={y2}>
        <stop offset="0%" stopColor="var(--brand)" stopOpacity={0.92} />
        <stop offset="100%" stopColor="var(--brand)" stopOpacity={0.45} />
      </linearGradient>
      <linearGradient id={`${idPrefix}-n`} x1="0" y1="0" x2={x2} y2={y2}>
        <stop offset="0%" stopColor="var(--chart-2)" stopOpacity={0.9} />
        <stop offset="100%" stopColor="var(--chart-2)" stopOpacity={0.44} />
      </linearGradient>
      <linearGradient id={`${idPrefix}-v`} x1="0" y1="0" x2={x2} y2={y2}>
        <stop offset="0%" stopColor="var(--chart-3)" stopOpacity={0.92} />
        <stop offset="100%" stopColor="var(--chart-3)" stopOpacity={0.44} />
      </linearGradient>
      <linearGradient id={`${idPrefix}-w`} x1="0" y1="0" x2={x2} y2={y2}>
        <stop offset="0%" stopColor="var(--warning)" stopOpacity={0.92} />
        <stop offset="100%" stopColor="var(--warning)" stopOpacity={0.44} />
      </linearGradient>
      <filter id={`${idPrefix}-glow`} x="-20%" y="-20%" width="140%" height="140%">
        <feGaussianBlur stdDeviation="2.5" result="blur" />
        <feMerge>
          <feMergeNode in="blur" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
    </defs>
  )
}

const AXIS_PROPS = { stroke: "var(--muted-foreground)", fontSize: 11, tickLine: false, axisLine: false }
const GRID = <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
const GRID_H = <CartesianGrid horizontal={false} stroke="var(--border)" strokeDasharray="3 3" />
const CURSOR = { fill: "var(--accent)", fillOpacity: 0.45 }

const NEEDS_TRADES = "Log or import a few closed trades and this breakdown fills in automatically."
const NEEDS_JOURNAL = "Fill in the journal fields (session, HTF bias, entry model, emotions) when logging trades to unlock this."

/* ─── Main Page ─── */
function AnalyticsInner() {
  const { trades: allTrades, performanceMetrics } = useDashboard()
  const trades = useMemo(() => allTrades.filter(isClosedTrade), [allTrades])

  const [tab, setTab] = useState<AnalyticsTab>("all")
  const [edgeChartMode, setEdgeChartMode] = useState<"radar" | "donut">("radar")
  const [insightFilter, setInsightFilter] = useState<"all" | "positive" | "negative" | "neutral">("all")

  const enhanced = useMemo(() => getEnhancedTrades(trades), [trades])
  const legacyCount = trades.length - enhanced.length
  const m = useMemo(() => getAllMetrics(trades), [trades])
  const fullMetrics = useMemo(
    () => calculateMetrics(trades as any, performanceMetrics.totalDeposit),
    [trades, performanceMetrics.totalDeposit]
  )
  const kpiCards = useMemo(
    () => buildDashboardStockMetrics(trades, performanceMetrics.totalDeposit, fullMetrics),
    [trades, performanceMetrics.totalDeposit, fullMetrics]
  )

  const rMultiple = useMemo(() => getPerformanceByRMultiple(trades), [trades])
  const symbols = useMemo(() => getPerformanceBySymbol(trades), [trades])
  const strategies = useMemo(() => getStrategyPerformance(trades), [trades])
  const sharpe = useMemo(() => getSharpeRatio(trades, performanceMetrics.totalDeposit), [trades, performanceMetrics.totalDeposit])
  const dayDist = useMemo(() => getTradeDistributionByDay(trades), [trades])
  const weekday = useMemo(() => getWeekdayPerformance(trades), [trades])
  const session = useMemo(() => getSessionPerformance(enhanced), [enhanced])
  const htfBias = useMemo(() => getHtfBiasAccuracy(enhanced), [enhanced])
  const entryModels = useMemo(() => getEntryModelPerformance(enhanced), [enhanced])
  const setupScore = useMemo(() => getSetupScoreAnalytics(trades), [trades])
  const mistakes = useMemo(() => getMistakeAnalysis(trades), [trades])
  const emotions = useMemo(() => getEmotionalAnalytics(enhanced), [enhanced])
  const equity = useMemo(() => getEquityCurveData(trades, performanceMetrics.totalDeposit), [trades, performanceMetrics.totalDeposit])
  const monthly = useMemo(() => getMonthlyPerformance(trades).map((x) => ({ ...x, label: monthLabel(x.month) })), [trades])
  const expectancy = useMemo(() => getExpectancy(trades), [trades])
  const risk = useMemo(() => getRiskManagement(trades), [trades])
  const insights = useMemo(() => getInsights(trades), [trades])

  const directionStats = useMemo(() => {
    const calcSide = (side: "buy" | "sell") => {
      const sub = trades.filter((t) => t.direction === side)
      const cm = calculateMetrics(sub as any)
      const decided = cm.wins + cm.losses
      return {
        side,
        label: side === "buy" ? "Long (BUY)" : "Short (SELL)",
        trades: cm.closedTrades,
        wins: cm.wins,
        losses: cm.losses,
        winRate: decided ? (cm.wins / decided) * 100 : 0,
        netPnl: cm.netPnl,
        profitFactor: cm.profitFactor,
        avgWin: cm.averageWinner,
        avgLoss: cm.averageLoser,
      }
    }
    return [calcSide("buy"), calcSide("sell")]
  }, [trades])

  const streaks = useMemo(() => {
    const ordered = [...trades].sort((a, b) => new Date(a.entryTime).getTime() - new Date(b.entryTime).getTime())
    let bestWin = 0
    let worstLoss = 0
    let curWin = 0
    let curLoss = 0
    for (const t of ordered) {
      const r = calcResult(t)
      if (r === "win") {
        curWin++
        curLoss = 0
        if (curWin > bestWin) bestWin = curWin
      } else if (r === "loss") {
        curLoss++
        curWin = 0
        if (curLoss > worstLoss) worstLoss = curLoss
      }
    }
    let current = 0
    let currentKind: "win" | "loss" | null = null
    for (let i = ordered.length - 1; i >= 0; i--) {
      const r = calcResult(ordered[i]!)
      if (r === "breakeven") continue
      if (!currentKind) currentKind = r
      if (r !== currentKind) break
      current++
    }
    return { bestWin, worstLoss, current, currentKind }
  }, [trades])

  const recovery = fullMetrics.maxDrawdown > 0 ? m.totalPnl / fullMetrics.maxDrawdown : m.totalPnl > 0 ? Infinity : 0
  const payoffRatio = m.avgLoss > 0 ? `${(m.avgWin / m.avgLoss).toFixed(2)}×` : m.avgWin > 0 ? "∞" : "—"

  const filteredInsights = useMemo(
    () => (insightFilter === "all" ? insights : insights.filter((i) => i.type === insightFilter)),
    [insights, insightFilter]
  )
  const insightCounts = useMemo(
    () => ({
      positive: insights.filter((i) => i.type === "positive").length,
      negative: insights.filter((i) => i.type === "negative").length,
      neutral: insights.filter((i) => i.type === "neutral").length,
    }),
    [insights]
  )

  const missingJournalSections = useMemo(() => {
    const out: string[] = []
    if (!session.length) out.push("Session Performance")
    if (!entryModels.length) out.push("Entry Models")
    if (!htfBias.length) out.push("HTF Bias Accuracy")
    if (setupScore.data.every((d) => !d.trades)) out.push("Setup Score")
    if (!mistakes.length) out.push("Mistake Analysis")
    if (!emotions.length) out.push("Emotional Analytics")
    return out
  }, [session.length, entryModels.length, htfBias.length, setupScore.data, mistakes.length, emotions.length])

  const showSection = (section: "performance" | "timing" | "edge") => tab === "all" || tab === section

  return (
    <Page>
      <PageHeader
        title="Analytics"
        description="Deep execution telemetry, risk metrics, and where your edge compounds or leaks."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-border bg-card p-1">
              {([
                { id: "all", label: "All" },
                { id: "performance", label: "Symbols & Risk" },
                { id: "timing", label: "Timing & Sessions" },
                { id: "edge", label: "Edge & Psychology" },
              ] as { id: AnalyticsTab; label: string }[]).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    tab === t.id ? "bg-brand-soft text-brand" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <ExportReportButton trades={allTrades} totalDeposit={performanceMetrics.totalDeposit} />
          </div>
        }
      />

      {legacyCount > 0 && (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-warning/25 bg-warning/5 p-3.5">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{legacyCount} imported/unreviewed trade{legacyCount === 1 ? "" : "s"}</span>{" "}
            missing journal tags (session, HTF bias, entry model, emotions). Financial metrics include every trade; playbook breakdowns use journaled trades.
          </p>
        </div>
      )}

      {/* Hero KPI Stock Price Charts (no range tabs clutter) */}
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 md:gap-4 xl:grid-cols-4">
        <StockMetricCard {...kpiCards.netPnl} />
        <StockMetricCard {...kpiCards.winRate} />
        <StockMetricCard {...kpiCards.expectancy} />
        <StockMetricCard {...kpiCards.profitFactor} />
      </div>

      {/* Institutional Quantitative Telemetry Strip */}
      <div className="mb-6 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <Tile
          label="Total Net R"
          value={m.validRCount > 0 ? signedR(m.netR) : "—"}
          sub={m.validRCount > 0 ? `Avg ${signedR(m.avgRR)} · ${m.validRCount}/${m.totalTrades} SL` : "Add SL to track R"}
          tone={m.validRCount > 0 ? signTone(m.netR) : "default"}
        />
        <Tile
          label="Sharpe Ratio"
          value={sharpe != null ? sharpe.toFixed(2) : "—"}
          sub="Per-trade risk-adjusted"
          tone={sharpe != null ? (sharpe >= 1 ? "profit" : sharpe < 0 ? "loss" : "default") : "default"}
        />
        <Tile
          label="Recovery Factor"
          value={m.totalTrades > 0 ? pfFmt(recovery) : "—"}
          sub={`Max DD ${formatMoney(Math.abs(fullMetrics.maxDrawdown))}`}
          tone={recovery >= 1 ? "profit" : recovery < 0 ? "loss" : "default"}
        />
        <Tile
          label="Payoff Ratio"
          value={payoffRatio}
          sub={`W ${formatMoney(m.avgWin)} / L ${formatMoney(m.avgLoss)}`}
          tone={m.avgLoss > 0 && m.avgWin / m.avgLoss >= 1.5 ? "profit" : "default"}
        />
        <Tile
          label="Win / Loss Streaks"
          value={`${streaks.bestWin}W · ${streaks.worstLoss}L`}
          sub={streaks.current > 0 ? `Now: ${streaks.current} ${streaks.currentKind === "win" ? "win" : "loss"} streak` : "No active streak"}
          tone={streaks.currentKind === "win" ? "profit" : streaks.currentKind === "loss" ? "loss" : "default"}
        />
        <Tile
          label="Long vs Short"
          value={
            trades.length > 0
              ? `${directionStats[0]!.winRate.toFixed(0)}% / ${directionStats[1]!.winRate.toFixed(0)}%`
              : "—"
          }
          sub={`${directionStats[0]!.trades} Buy · ${directionStats[1]!.trades} Sell`}
        />
      </div>

      {/* Insights Banner */}
      {tab === "all" && insights.length > 0 && (
        <Panel className="mb-6">
          <PanelHeader
            title="Performance insights"
            description={`${insightCounts.positive} strength${insightCounts.positive === 1 ? "" : "es"} · ${insightCounts.negative} leak${insightCounts.negative === 1 ? "" : "s"} across ${m.totalTrades} closed trades`}
            icon={Sparkles}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap gap-1">
                  {([
                    { id: "all", label: `All (${insights.length})` },
                    { id: "positive", label: `Strengths (${insightCounts.positive})` },
                    { id: "negative", label: `Leaks (${insightCounts.negative})` },
                    ...(insightCounts.neutral > 0 ? [{ id: "neutral" as const, label: `Notes (${insightCounts.neutral})` }] : []),
                  ] as { id: "all" | "positive" | "negative" | "neutral"; label: string }[]).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setInsightFilter(f.id)}
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                        insightFilter === f.id
                          ? "border-brand/40 bg-brand-soft text-brand"
                          : "border-border bg-background/60 text-muted-foreground hover:bg-accent hover:text-foreground"
                      )}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <Button variant="outline" size="sm" asChild className="h-7 px-2.5 text-xs">
                  <Link href="/insights">
                    AI Coach <ArrowRight className="size-3.5" />
                  </Link>
                </Button>
              </div>
            }
          />
          <PanelBody>
            {filteredInsights.length > 0 ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredInsights.map((ins, i) => (
                  <InsightCard key={`${ins.title}-${i}`} {...ins} />
                ))}
              </div>
            ) : (
              <p className="py-4 text-center text-xs text-muted-foreground">No insights in this filter.</p>
            )}
          </PanelBody>
        </Panel>
      )}

      {/* ─── SECTION BAND 1: Equity, Underwater Drawdown & Direction / Edge Profile ─── */}
      {showSection("performance") && (
        <div className="mb-6 grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-3">
          <Panel className="lg:col-span-2">
            <PanelHeader
              title="Equity curve & underwater drawdown"
              description="Balance progression paired with peak-to-trough drawdown depth"
              icon={TrendingUp}
              actions={
                trades.length > 0 && (
                  <div className="text-right font-mono text-xs tabular">
                    <span className="text-muted-foreground">Peak </span>
                    <span className="font-semibold">
                      {formatMoney(Math.max(...equity.map((p) => p.balance), performanceMetrics.totalDeposit))}
                    </span>
                  </div>
                )
              }
            />
            <PanelBody>
              {!trades.length ? (
                <NoData description={NEEDS_TRADES} />
              ) : (
                <div className="space-y-5">
                  <EvilClippedEquityChart height={235} />
                  {equity.length > 0 && (
                    <div>
                      <div className="mb-2 flex items-center justify-between text-xs">
                        <span className="font-medium text-muted-foreground">Drawdown from peak (%)</span>
                        <span className="font-mono text-loss tabular">
                          Max {fullMetrics.maxDrawdownPct.toFixed(2)}% ({formatMoney(-Math.abs(fullMetrics.maxDrawdown))})
                        </span>
                      </div>
                      <div className="h-36">
                        <ResponsiveContainer width="100%" height="100%">
                          <AreaChart data={equity} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                            <defs>
                              <linearGradient id="an-dd-grad" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="var(--loss)" stopOpacity={0.48} />
                                <stop offset="100%" stopColor="var(--loss)" stopOpacity={0.08} />
                              </linearGradient>
                            </defs>
                            {GRID}
                            <XAxis dataKey="tradeNumber" {...AXIS_PROPS} minTickGap={24} tickFormatter={(v: number) => `#${v}`} />
                            <YAxis width={52} {...AXIS_PROPS} domain={[0, "auto"]} tickFormatter={(v: number) => `${Number(v).toFixed(1)}%`} />
                            <Tooltip
                              content={({ active, payload }: any) => {
                                if (!active || !payload?.length) return null
                                const p = payload[0].payload
                                return (
                                  <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl">
                                    <p className="font-medium">Trade #{p.tradeNumber}</p>
                                    <p className="mt-0.5 font-mono text-loss tabular">Drawdown: -{Number(p.drawdown).toFixed(2)}%</p>
                                    <p className="font-mono text-muted-foreground tabular">Balance: {formatMoney(p.balance)}</p>
                                  </div>
                                )
                              }}
                            />
                            <Area type="monotone" dataKey="drawdown" stroke="var(--loss)" strokeWidth={2} fill="url(#an-dd-grad)" />
                          </AreaChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </PanelBody>
          </Panel>

          <Panel>
            <PanelHeader
              title="Direction & edge profile"
              description="Long vs Short split & multi-axis edge"
              icon={ArrowRightLeft}
              actions={
                <div className="inline-flex rounded-md border border-border bg-background/60 p-0.5 text-[11px]">
                  {(["radar", "donut"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setEdgeChartMode(mode)}
                      className={cn(
                        "rounded px-2 py-0.5 font-medium capitalize transition-colors",
                        edgeChartMode === mode ? "bg-brand-soft text-brand" : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              }
            />
            <PanelBody className="space-y-4">
              {edgeChartMode === "radar" ? <EvilEdgeRadarChart height={200} /> : <EvilOutcomeDonutChart height={200} />}

              <div className="space-y-2.5 border-t border-border pt-3">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Long vs Short Performance</p>
                {directionStats.map((d) => (
                  <div key={d.side} className="rounded-xl border border-border bg-background/50 p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium">{d.label}</span>
                      <span className={cn("font-mono font-semibold tabular", toneClass(signTone(d.netPnl)))}>
                        {money(d.netPnl)}
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                      <div
                        className={cn("h-full rounded-full transition-all", d.winRate >= 50 ? "bg-profit" : "bg-loss")}
                        style={{ width: `${Math.min(100, d.winRate)}%` }}
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted-foreground font-mono tabular">
                      <span>{d.trades} trades · {d.winRate.toFixed(1)}% WR</span>
                      <span>PF {pfFmt(d.profitFactor)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </PanelBody>
          </Panel>
        </div>
      )}

      {/* ─── SECTION BAND 2: R-Multiple Distribution & Risk / Expectancy Telemetry ─── */}
      {showSection("performance") && (
        <div className="mb-6 grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-3">
          <Panel className="lg:col-span-2">
            <PanelHeader
              title="R-multiple distribution"
              description="Trade frequency, share & net R across each risk/reward bucket"
              icon={Target}
            />
            <PanelBody>
              {!rMultiple.length ? (
                <NoData description="R multiples need a stop loss (or achieved R) on each trade. Add stops when logging trades." />
              ) : (
                <div className="space-y-4">
                  <div className="h-60">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={rMultiple} layout="vertical" margin={{ left: 10, right: 16 }}>
                        {renderGradientDefs("an-rm", true)}
                        {GRID_H}
                        <XAxis type="number" allowDecimals={false} {...AXIS_PROPS} />
                        <YAxis type="category" dataKey="key" width={88} {...AXIS_PROPS} />
                        <Tooltip
                          cursor={CURSOR}
                          content={({ active, payload }: any) => {
                            if (!active || !payload?.length) return null
                            const b = payload[0].payload
                            return (
                              <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl">
                                <p className="font-medium">{b.key}</p>
                                <p className="mt-1 font-mono tabular">{b.count} trades</p>
                                <p className={cn("font-mono tabular", signTone(b.totalPnl) === "profit" ? "text-profit" : signTone(b.totalPnl) === "loss" ? "text-loss" : "")}>
                                  Net P&L: {money(b.totalPnl)}
                                </p>
                                <p className="font-mono text-muted-foreground tabular">Net R: {signedR(b.netR)}</p>
                              </div>
                            )
                          }}
                        />
                        <Bar dataKey="count" radius={[0, 6, 6, 0]}>
                          {rMultiple.map((b, i) => (
                            <Cell
                              key={i}
                              fill={b.totalPnl > 0 ? "url(#an-rm-p)" : b.totalPnl < 0 ? "url(#an-rm-l)" : "url(#an-rm-n)"}
                              stroke={b.totalPnl > 0 ? "var(--profit)" : b.totalPnl < 0 ? "var(--loss)" : "var(--chart-2)"}
                              strokeWidth={1}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {(() => {
                      const best = [...rMultiple].filter((b) => b.totalPnl > 0).sort((a, b) => b.totalPnl - a.totalPnl)[0]
                      const worst = [...rMultiple].filter((b) => b.totalPnl < 0).sort((a, b) => a.totalPnl - b.totalPnl)[0]
                      const common = [...rMultiple].sort((a, b) => b.count - a.count)[0]
                      return (
                        <>
                          <Tile label="Most profitable bucket" value={best?.key || "—"} sub={best ? `${money(best.totalPnl)} (${signedR(best.netR)})` : undefined} tone={best ? "profit" : "default"} />
                          <Tile label="Most costly bucket" value={worst?.key || "—"} sub={worst ? `${money(worst.totalPnl)} (${signedR(worst.netR)})` : undefined} tone={worst ? "loss" : "default"} />
                          <Tile label="Most frequent bucket" value={common?.key || "—"} sub={common ? `${common.count} trades` : undefined} />
                        </>
                      )
                    })()}
                  </div>
                </div>
              )}
            </PanelBody>
          </Panel>

          <Panel>
            <PanelHeader
              title="Risk & expectancy"
              description="Van Tharp payoff & sizing discipline"
              icon={ShieldCheck}
            />
            <PanelBody>
              {!m.totalTrades ? (
                <NoData description={NEEDS_TRADES} />
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <Tile label="Expectancy / trade" value={money(expectancy.expectancyPerTrade)} tone={signTone(expectancy.expectancyPerTrade)} />
                    <Tile label="Expectancy in R" value={m.validRCount > 0 ? signedR(expectancy.expectancyInR) : "—"} tone={m.validRCount > 0 ? signTone(expectancy.expectancyInR) : "default"} />
                    <Tile label="Avg risk / trade" value={risk.avgRiskPerTrade > 0 ? formatMoney(risk.avgRiskPerTrade) : "—"} />
                    <Tile label="Planned vs Achieved" value={`${risk.avgRRPlanned.toFixed(2)}R / ${risk.avgRRAchieved.toFixed(2)}R`} tone={risk.avgRRAchieved >= risk.avgRRPlanned ? "profit" : "loss"} />
                    <Tile label="Largest win" value={money(risk.largestWin)} tone="profit" />
                    <Tile label="Largest loss" value={money(-Math.abs(risk.largestLoss))} tone="loss" />
                    <Tile label="Avg winner" value={formatMoney(risk.avgWinVal)} tone="profit" />
                    <Tile label="Avg loser" value={formatMoney(-Math.abs(risk.avgLossVal))} tone="loss" />
                  </div>
                  <div className="rounded-xl border border-border bg-secondary/40 p-3">
                    <p className="text-[11px] font-medium text-muted-foreground">Expectancy Formula</p>
                    <p className="mt-1 font-mono text-xs text-foreground tabular">
                      {pct(expectancy.winRate)} × {formatMoney(expectancy.avgWin)} − {pct(expectancy.lossRate)} × {formatMoney(expectancy.avgLoss)}
                    </p>
                  </div>
                </div>
              )}
            </PanelBody>
          </Panel>
        </div>
      )}

      {/* ─── SECTION BAND 3: Symbols & Strategies ─── */}
      {showSection("performance") && (
        <div className="mb-6 grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-3">
          <Panel className="lg:col-span-2">
            <PanelHeader title="Symbol performance" description="Net P&L, win rate, net R & profit factor by pair" icon={BarChart3} />
            <PanelBody>
              {!symbols.length ? (
                <NoData description={NEEDS_TRADES} />
              ) : (
                <div className="space-y-4">
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={symbols} layout="vertical" margin={{ left: 10, right: 16 }}>
                        {renderGradientDefs("an-sym", true)}
                        {GRID_H}
                        <ReferenceLine x={0} stroke="var(--border)" />
                        <XAxis type="number" {...AXIS_PROPS} tickFormatter={(v: number) => `$${v}`} />
                        <YAxis type="category" dataKey="symbol" width={72} {...AXIS_PROPS} />
                        <Tooltip
                          cursor={CURSOR}
                          content={({ active, payload }: any) => {
                            if (!active || !payload?.length) return null
                            const s = payload[0].payload
                            return (
                              <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl">
                                <p className="font-medium">{s.symbol}</p>
                                <p className={cn("mt-1 font-mono font-semibold tabular", signTone(s.netPnl) === "profit" ? "text-profit" : "text-loss")}>
                                  {money(s.netPnl)}
                                </p>
                                <p className="font-mono text-muted-foreground tabular">
                                  {s.wins}W / {s.losses}L ({pct(s.winRate)}) · PF {pfFmt(s.profitFactor)}
                                </p>
                              </div>
                            )
                          }}
                        />
                        <Bar dataKey="netPnl" radius={[0, 6, 6, 0]}>
                          {symbols.map((e, i) => (
                            <Cell
                              key={i}
                              fill={e.netPnl >= 0 ? "url(#an-sym-p)" : "url(#an-sym-l)"}
                              stroke={e.netPnl >= 0 ? "var(--profit)" : "var(--loss)"}
                              strokeWidth={1}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <DataTable
                    headers={[
                      { key: "sym", label: "Symbol" },
                      { key: "tr", label: "Trades", align: "right" },
                      { key: "w", label: "Wins", align: "right" },
                      { key: "l", label: "Losses", align: "right" },
                      { key: "wr", label: "Win rate", align: "right" },
                      { key: "r", label: "Net R", align: "right" },
                      { key: "pnl", label: "Net P&L", align: "right" },
                      { key: "pf", label: "PF", align: "right" },
                    ]}
                    rows={symbols.map((s) => ({
                      key: s.symbol,
                      cells: [
                        { value: <SymbolWithLogo symbol={s.symbol} size="xs" labelClassName="font-medium" /> },
                        String(s.totalTrades),
                        { value: String(s.wins), tone: "profit" },
                        { value: String(s.losses), tone: "loss" },
                        pct(s.winRate),
                        { value: s.netR !== 0 ? signedR(s.netR) : "—", tone: s.netR !== 0 ? signTone(s.netR) : undefined },
                        { value: money(s.netPnl), tone: signTone(s.netPnl) },
                        pfFmt(s.profitFactor),
                      ],
                    }))}
                  />
                </div>
              )}
            </PanelBody>
          </Panel>

          <Panel>
            <PanelHeader title="Strategy performance" description="Net P&L & win rate per playbook" icon={Trophy} />
            <PanelBody>
              {!strategies.length ? (
                <NoData description={NEEDS_TRADES} />
              ) : (
                <div className="space-y-4">
                  <div className="h-52">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={strategies.slice(0, 6)} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                        {renderGradientDefs("an-strat")}
                        {GRID}
                        <ReferenceLine y={0} stroke="var(--border)" />
                        <XAxis dataKey="strategy" {...AXIS_PROPS} tickFormatter={(s: string) => (s.length > 10 ? `${s.slice(0, 9)}…` : s)} />
                        <YAxis width={44} {...AXIS_PROPS} tickFormatter={(v: number) => `$${Math.round(v)}`} />
                        <Tooltip
                          cursor={CURSOR}
                          content={({ active, payload }: any) => {
                            if (!active || !payload?.length) return null
                            const st = payload[0].payload
                            return (
                              <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl">
                                <p className="font-medium">{st.strategy}</p>
                                <p className={cn("mt-1 font-mono font-semibold tabular", signTone(st.netPnl) === "profit" ? "text-profit" : "text-loss")}>
                                  {money(st.netPnl)}
                                </p>
                                <p className="font-mono text-muted-foreground tabular">
                                  {st.totalTrades} trades · {pct(st.winRate)} WR · PF {pfFmt(st.profitFactor)}
                                </p>
                              </div>
                            )
                          }}
                        />
                        <Bar dataKey="netPnl" radius={[6, 6, 0, 0]}>
                          {strategies.slice(0, 6).map((s, i) => (
                            <Cell
                              key={i}
                              fill={s.netPnl >= 0 ? "url(#an-strat-p)" : "url(#an-strat-l)"}
                              stroke={s.netPnl >= 0 ? "var(--profit)" : "var(--loss)"}
                              strokeWidth={1}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <DataTable
                    headers={[
                      { key: "st", label: "Strategy" },
                      { key: "tr", label: "Tr", align: "right" },
                      { key: "wr", label: "WR", align: "right" },
                      { key: "pnl", label: "P&L", align: "right" },
                    ]}
                    rows={strategies.map((s) => ({
                      key: s.strategy,
                      cells: [
                        { value: <span className="block max-w-[110px] truncate font-medium">{s.strategy}</span> },
                        String(s.totalTrades),
                        pct(s.winRate),
                        { value: money(s.netPnl), tone: signTone(s.netPnl) },
                      ],
                    }))}
                  />
                </div>
              )}
            </PanelBody>
          </Panel>
        </div>
      )}

      {/* ─── SECTION BAND 4: Monthly & Weekday Timing ─── */}
      {showSection("timing") && (
        <div className="mb-6 grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-3">
          <Panel className="lg:col-span-2">
            <PanelHeader title="Monthly performance" description="Net P&L bars paired with win-rate trajectory" icon={LineChart} />
            <PanelBody>
              {!monthly.length ? (
                <NoData description={NEEDS_TRADES} />
              ) : (
                <div className="space-y-4">
                  <div className="h-60">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={monthly}>
                        {renderGradientDefs("an-mo")}
                        {GRID}
                        <ReferenceLine yAxisId="l" y={0} stroke="var(--border)" />
                        <XAxis dataKey="label" {...AXIS_PROPS} />
                        <YAxis yAxisId="l" width={54} {...AXIS_PROPS} tickFormatter={(v: number) => `$${v}`} />
                        <YAxis yAxisId="r" orientation="right" width={36} {...AXIS_PROPS} domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} />
                        <Tooltip
                          cursor={CURSOR}
                          content={({ active, payload }: any) => {
                            if (!active || !payload?.length) return null
                            const x = payload[0].payload
                            return (
                              <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl">
                                <p className="font-medium">{x.label}</p>
                                <p className={cn("mt-1 font-mono font-semibold tabular", signTone(x.netPnl) === "profit" ? "text-profit" : "text-loss")}>
                                  {money(x.netPnl)}
                                </p>
                                <p className="font-mono text-muted-foreground tabular">
                                  Win rate: {pct(x.winRate)} · {x.trades} trades · {signedR(x.netR)}
                                </p>
                              </div>
                            )
                          }}
                        />
                        <Bar yAxisId="l" dataKey="netPnl" radius={[6, 6, 0, 0]}>
                          {monthly.map((x, i) => (
                            <Cell
                              key={i}
                              fill={x.netPnl >= 0 ? "url(#an-mo-p)" : "url(#an-mo-l)"}
                              stroke={x.netPnl >= 0 ? "var(--profit)" : "var(--loss)"}
                              strokeWidth={1}
                            />
                          ))}
                        </Bar>
                        <Line
                          yAxisId="r"
                          type="monotone"
                          dataKey="winRate"
                          stroke="var(--chart-2)"
                          strokeWidth={2.4}
                          filter="url(#an-mo-glow)"
                          dot={{ r: 3.5, fill: "var(--chart-2)", strokeWidth: 0 }}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                  <DataTable
                    headers={[
                      { key: "mo", label: "Month" },
                      { key: "tr", label: "Trades", align: "right" },
                      { key: "wr", label: "Win rate", align: "right" },
                      { key: "pnl", label: "P&L", align: "right" },
                      { key: "r", label: "Net R", align: "right" },
                    ]}
                    rows={monthly.map((x) => ({
                      key: x.month,
                      cells: [
                        { value: x.label },
                        String(x.trades),
                        pct(x.winRate),
                        { value: money(x.netPnl), tone: signTone(x.netPnl) },
                        { value: signedR(x.netR), tone: signTone(x.netR) },
                      ],
                    }))}
                  />
                </div>
              )}
            </PanelBody>
          </Panel>

          <Panel>
            <PanelHeader title="Weekday breakdown" description="Wins, losses, breakevens & net P&L by day" icon={Calendar} />
            <PanelBody>
              {dayDist.every((d) => !d.total) ? (
                <NoData description={NEEDS_TRADES} />
              ) : (
                <div className="space-y-4">
                  <div className="h-44">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={dayDist}>
                        {renderGradientDefs("an-day")}
                        {GRID}
                        <XAxis dataKey="day" {...AXIS_PROPS} tickFormatter={(d: string) => String(d).slice(0, 3)} />
                        <YAxis allowDecimals={false} width={28} {...AXIS_PROPS} />
                        <Tooltip
                          cursor={CURSOR}
                          content={({ active, payload }: any) => {
                            if (!active || !payload?.length) return null
                            const d = payload[0].payload
                            return (
                              <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl">
                                <p className="font-medium">{d.day}</p>
                                <p className="mt-1 font-mono tabular text-profit">Wins: {d.wins}</p>
                                <p className="font-mono tabular text-loss">Losses: {d.losses}</p>
                                {d.breakevens > 0 && <p className="font-mono tabular text-warning">Breakeven: {d.breakevens}</p>}
                              </div>
                            )
                          }}
                        />
                        <Bar dataKey="wins" stackId="a" fill="url(#an-day-p)" stroke="var(--profit)" strokeWidth={0.8} />
                        <Bar dataKey="losses" stackId="a" fill="url(#an-day-l)" stroke="var(--loss)" strokeWidth={0.8} />
                        <Bar dataKey="breakevens" stackId="a" fill="url(#an-day-w)" stroke="var(--warning)" strokeWidth={0.8} radius={[5, 5, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <DataTable
                    headers={[
                      { key: "d", label: "Day" },
                      { key: "tr", label: "Tr", align: "right" },
                      { key: "wr", label: "WR", align: "right" },
                      { key: "pnl", label: "P&L", align: "right" },
                    ]}
                    rows={weekday
                      .filter((d) => d.trades > 0)
                      .map((d) => ({
                        key: d.day,
                        cells: [
                          { value: d.day.slice(0, 3) },
                          String(d.trades),
                          pct(d.winRate),
                          { value: money(d.netPnl), tone: signTone(d.netPnl) },
                        ],
                      }))}
                  />
                </div>
              )}
            </PanelBody>
          </Panel>
        </div>
      )}

      {/* ─── SECTION BAND 5: Journal Timing, Models, Setup Quality, Mistakes & Psychology ─── */}
      {tab === "all" && missingJournalSections.length > 0 && missingJournalSections.length === 6 ? (
        <Panel>
          <PanelHeader
            title="Unlock playbook & psychology analytics"
            description="Tag your trades with session, HTF bias, entry model, confluences, mistakes and emotion scores"
            icon={Brain}
            actions={
              <Button size="sm" variant="outline" asChild>
                <Link href="/journal">
                  Open Journal <ArrowRight className="size-3.5" />
                </Link>
              </Button>
            }
          />
          <PanelBody>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {missingJournalSections.map((name) => (
                <div key={name} className="rounded-lg border border-dashed border-border bg-background/40 px-3 py-2.5 text-xs text-muted-foreground">
                  {name}
                </div>
              ))}
            </div>
          </PanelBody>
        </Panel>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-3">
          {/* Session Performance */}
          {(showSection("timing") && (tab !== "all" || session.length > 0)) && (
            <Panel className="lg:col-span-2">
              <PanelHeader title="Session performance" description="Win rate, P&L & profit factor across market sessions" icon={Sun} />
              <PanelBody>
                {!session.length ? (
                  <NoData description={NEEDS_JOURNAL} />
                ) : (
                  <div className="space-y-4">
                    <div className="h-48">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={session}>
                          {renderGradientDefs("an-ses")}
                          {GRID}
                          <XAxis dataKey="session" {...AXIS_PROPS} />
                          <YAxis width={36} {...AXIS_PROPS} domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} />
                          <Tooltip
                            cursor={CURSOR}
                            content={({ active, payload }: any) => {
                              if (!active || !payload?.length) return null
                              const s = payload[0].payload
                              return (
                                <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl">
                                  <p className="font-medium">{s.session}</p>
                                  <p className="mt-1 font-mono tabular">Win rate: {pct(s.winRate)}</p>
                                  <p className={cn("font-mono tabular", signTone(s.netPnl) === "profit" ? "text-profit" : "text-loss")}>
                                    Net P&L: {money(s.netPnl)}
                                  </p>
                                  <p className="font-mono text-muted-foreground tabular">
                                    {s.trades} trades · PF {pfFmt(s.profitFactor)} · Avg {signedR(s.avgRR)}
                                  </p>
                                </div>
                              )
                            }}
                          />
                          <Bar dataKey="winRate" radius={[6, 6, 0, 0]}>
                            {session.map((s, i) => (
                              <Cell
                                key={i}
                                fill={s.netPnl >= 0 ? "url(#an-ses-p)" : "url(#an-ses-l)"}
                                stroke={s.netPnl >= 0 ? "var(--profit)" : "var(--loss)"}
                                strokeWidth={1}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {session.map((s) => (
                        <Tile
                          key={s.session}
                          label={s.session}
                          value={pct(s.winRate)}
                          sub={`${s.trades} tr · ${money(s.netPnl)} · PF ${pfFmt(s.profitFactor)}`}
                          tone={signTone(s.netPnl)}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </PanelBody>
            </Panel>
          )}

          {/* HTF Bias Accuracy */}
          {(showSection("edge") && (tab !== "all" || htfBias.length > 0)) && (
            <Panel>
              <PanelHeader title="HTF bias accuracy" description="Results when trading Bullish vs Bearish bias" icon={TrendingUp} />
              <PanelBody>
                {!htfBias.length ? (
                  <NoData description={NEEDS_JOURNAL} />
                ) : (
                  <div className="space-y-4">
                    <div className="h-40">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={htfBias}>
                          {renderGradientDefs("an-htf")}
                          {GRID}
                          <XAxis dataKey="bias" {...AXIS_PROPS} />
                          <YAxis width={34} {...AXIS_PROPS} domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} />
                          <Tooltip cursor={CURSOR} content={({ active, payload }: any) => {
                            if (!active || !payload?.length) return null
                            const b = payload[0].payload
                            return (
                              <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl">
                                <p className="font-medium">{b.bias} bias</p>
                                <p className="mt-1 font-mono tabular">Win rate: {pct(b.winRate)}</p>
                                <p className="font-mono text-muted-foreground tabular">{b.trades} trades · {money(b.netPnl)}</p>
                              </div>
                            )
                          }} />
                          <Bar dataKey="winRate" radius={[6, 6, 0, 0]}>
                            {htfBias.map((b, i) => (
                              <Cell
                                key={i}
                                fill={b.bias === "Bullish" ? "url(#an-htf-p)" : "url(#an-htf-l)"}
                                stroke={b.bias === "Bullish" ? "var(--profit)" : "var(--loss)"}
                                strokeWidth={1}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {htfBias.map((b) => (
                        <div key={b.bias} className="rounded-xl border border-border bg-background/50 p-3">
                          <div className="flex items-center gap-1.5 text-xs font-medium">
                            {b.bias === "Bullish" ? <TrendingUp className="size-3.5 text-profit" /> : <TrendingDown className="size-3.5 text-loss" />}
                            <span>{b.bias}</span>
                          </div>
                          <p className="mt-1 font-mono text-lg font-semibold tabular">{pct(b.winRate)}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {b.trades} tr · <span className={toneClass(signTone(b.netPnl))}>{money(b.netPnl)}</span>
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </PanelBody>
            </Panel>
          )}

          {/* Entry Model Performance */}
          {(showSection("edge") && (tab !== "all" || entryModels.length > 0)) && (
            <Panel className="lg:col-span-2">
              <PanelHeader title="Entry model performance" description="Win rate, profit factor & average R by setup model" icon={Zap} />
              <PanelBody>
                {!entryModels.length ? (
                  <NoData description={NEEDS_JOURNAL} />
                ) : (
                  <div className="space-y-4">
                    <div className="h-52">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={entryModels} layout="vertical" margin={{ left: 10, right: 16 }}>
                          {renderGradientDefs("an-mod", true)}
                          {GRID_H}
                          <XAxis type="number" {...AXIS_PROPS} domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} />
                          <YAxis type="category" dataKey="model" width={96} {...AXIS_PROPS} />
                          <Tooltip
                            cursor={CURSOR}
                            content={({ active, payload }: any) => {
                              if (!active || !payload?.length) return null
                              const e = payload[0].payload
                              return (
                                <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl">
                                  <p className="font-medium">{e.model}</p>
                                  <p className="mt-1 font-mono tabular">Win rate: {pct(e.winRate)}</p>
                                  <p className={cn("font-mono tabular", signTone(e.netPnl) === "profit" ? "text-profit" : "text-loss")}>
                                    Net P&L: {money(e.netPnl)}
                                  </p>
                                  <p className="font-mono text-muted-foreground tabular">
                                    {e.trades} trades · PF {pfFmt(e.profitFactor)} · Avg {signedR(e.avgRR)}
                                  </p>
                                </div>
                              )
                            }}
                          />
                          <Bar dataKey="winRate" radius={[0, 6, 6, 0]}>
                            {entryModels.map((e, i) => (
                              <Cell
                                key={i}
                                fill={e.winRate >= 50 ? "url(#an-mod-p)" : "url(#an-mod-l)"}
                                stroke={e.winRate >= 50 ? "var(--profit)" : "var(--loss)"}
                                strokeWidth={1}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <DataTable
                      headers={[
                        { key: "m", label: "Model" },
                        { key: "tr", label: "Trades", align: "right" },
                        { key: "wr", label: "Win rate", align: "right" },
                        { key: "pf", label: "PF", align: "right" },
                        { key: "pnl", label: "P&L", align: "right" },
                        { key: "rr", label: "Avg R", align: "right" },
                      ]}
                      rows={entryModels.map((x) => ({
                        key: x.model,
                        cells: [
                          { value: x.model },
                          String(x.trades),
                          { value: pct(x.winRate), tone: x.winRate >= 50 ? "profit" : "loss" },
                          pfFmt(x.profitFactor),
                          { value: money(x.netPnl), tone: signTone(x.netPnl) },
                          signedR(x.avgRR),
                        ],
                      }))}
                    />
                  </div>
                )}
              </PanelBody>
            </Panel>
          )}

          {/* Setup Score vs Win Rate */}
          {(showSection("edge") && (tab !== "all" || setupScore.data.some((d) => d.trades > 0))) && (
            <Panel>
              <PanelHeader title="Setup score vs win rate" description="Confluence score against win rate" icon={Star} />
              <PanelBody>
                {setupScore.data.every((d) => !d.trades) ? (
                  <NoData description="Tick entry confluences (POI, sweep, MSS, FVG …) when logging trades to score setups." />
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-2">
                      <Tile label="Avg score, winners" value={`${setupScore.avgScoreWinners.toFixed(2)} / 8`} tone="profit" />
                      <Tile label="Avg score, losers" value={`${setupScore.avgScoreLosers.toFixed(2)} / 8`} tone="loss" />
                    </div>
                    <div className="h-44">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={setupScore.data.filter((d) => d.trades > 0)}>
                          {renderGradientDefs("an-setup")}
                          {GRID}
                          <XAxis dataKey="score" {...AXIS_PROPS} />
                          <YAxis width={34} {...AXIS_PROPS} domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} />
                          <Tooltip
                            cursor={CURSOR}
                            content={({ active, payload }: any) => {
                              if (!active || !payload?.length) return null
                              const d = payload[0].payload
                              return (
                                <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl">
                                  <p className="font-medium">Confluence Score {d.score}/8</p>
                                  <p className="mt-1 font-mono tabular">Win rate: {pct(d.winRate)}</p>
                                  <p className="font-mono text-muted-foreground tabular">
                                    {d.wins}W / {d.losses}L · {money(d.netPnl)}
                                  </p>
                                </div>
                              )
                            }}
                          />
                          <Bar dataKey="winRate" radius={[6, 6, 0, 0]} fill="url(#an-setup-v)" stroke="var(--chart-3)" strokeWidth={1} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                )}
              </PanelBody>
            </Panel>
          )}

          {/* Mistake Analysis */}
          {(showSection("edge") && (tab !== "all" || mistakes.length > 0)) && (
            <Panel className="lg:col-span-2">
              <PanelHeader title="Mistake cost analysis" description="What recurring execution leaks are costing you" icon={Flame} />
              <PanelBody>
                {!mistakes.length ? (
                  <NoData title="No mistakes tagged" description="Tag mistakes (FOMO, moved stop, overtraded …) on trades to quantify their cost." />
                ) : (
                  <div className="space-y-4">
                    <div className="h-44">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={[...mistakes].sort((a, b) => a.netPnl - b.netPnl)} layout="vertical" margin={{ left: 10, right: 16 }}>
                          {renderGradientDefs("an-mist", true)}
                          {GRID_H}
                          <XAxis type="number" {...AXIS_PROPS} tickFormatter={(v: number) => `$${v}`} />
                          <YAxis type="category" dataKey="mistake" width={110} {...AXIS_PROPS} />
                          <Tooltip cursor={CURSOR} content={({ active, payload }: any) => {
                            if (!active || !payload?.length) return null
                            const x = payload[0].payload
                            return (
                              <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl">
                                <p className="font-medium">{x.mistake}</p>
                                <p className={cn("mt-1 font-mono tabular", signTone(x.netPnl) === "loss" ? "text-loss" : "text-profit")}>
                                  {money(x.netPnl)}
                                </p>
                                <p className="font-mono text-muted-foreground tabular">
                                  {x.frequency}× · {pct(x.winRate)} WR
                                </p>
                              </div>
                            )
                          }} />
                          <Bar dataKey="netPnl" radius={[0, 6, 6, 0]}>
                            {[...mistakes].sort((a, b) => a.netPnl - b.netPnl).map((x, i) => (
                              <Cell
                                key={i}
                                fill={x.netPnl >= 0 ? "url(#an-mist-b)" : "url(#an-mist-l)"}
                                stroke={x.netPnl >= 0 ? "var(--brand)" : "var(--loss)"}
                                strokeWidth={1}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <DataTable
                      headers={[
                        { key: "m", label: "Mistake" },
                        { key: "freq", label: "Times", align: "right" },
                        { key: "wr", label: "Win rate", align: "right" },
                        { key: "pnl", label: "P&L", align: "right" },
                      ]}
                      rows={mistakes.map((x) => ({
                        key: x.mistake,
                        cells: [
                          { value: x.mistake },
                          String(x.frequency),
                          { value: pct(x.winRate), tone: x.winRate >= 50 ? "profit" : "loss" },
                          { value: money(x.netPnl), tone: signTone(x.netPnl) },
                        ],
                      }))}
                    />
                  </div>
                )}
              </PanelBody>
            </Panel>
          )}

          {/* Emotional Analytics */}
          {(showSection("edge") && (tab !== "all" || emotions.length > 0)) && (
            <Panel>
              <PanelHeader title="Emotional analytics" description="Win rate & P&L by mindset state" icon={Brain} />
              <PanelBody>
                {!emotions.length ? (
                  <NoData description={NEEDS_JOURNAL} />
                ) : (
                  <div className="space-y-4">
                    <div className="h-44">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={emotions}>
                          {renderGradientDefs("an-emo")}
                          {GRID}
                          <XAxis dataKey="emotion" {...AXIS_PROPS} />
                          <YAxis width={34} {...AXIS_PROPS} domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} />
                          <Tooltip cursor={CURSOR} content={({ active, payload }: any) => {
                            if (!active || !payload?.length) return null
                            const e = payload[0].payload
                            return (
                              <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl">
                                <p className="font-medium">{e.emotion}</p>
                                <p className="mt-1 font-mono tabular">Win rate: {pct(e.winRate)}</p>
                                <p className="font-mono text-muted-foreground tabular">{e.trades} trades · {money(e.netPnl)}</p>
                              </div>
                            )
                          }} />
                          <Bar dataKey="winRate" radius={[6, 6, 0, 0]}>
                            {emotions.map((e, i) => (
                              <Cell
                                key={i}
                                fill={e.netPnl >= 0 ? "url(#an-emo-p)" : "url(#an-emo-l)"}
                                stroke={e.netPnl >= 0 ? "var(--profit)" : "var(--loss)"}
                                strokeWidth={1}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <DataTable
                      headers={[
                        { key: "e", label: "Emotion" },
                        { key: "tr", label: "Trades", align: "right" },
                        { key: "wr", label: "WR", align: "right" },
                        { key: "pnl", label: "P&L", align: "right" },
                      ]}
                      rows={emotions.map((e) => ({
                        key: e.emotion,
                        cells: [
                          { value: e.emotion },
                          String(e.trades),
                          { value: pct(e.winRate), tone: e.winRate >= 50 ? "profit" : "loss" },
                          { value: money(e.netPnl), tone: signTone(e.netPnl) },
                        ],
                      }))}
                    />
                  </div>
                )}
              </PanelBody>
            </Panel>
          )}
        </div>
      )}
    </Page>
  )
}

export default function Analytics() {
  return (
    <DashboardLayout>
      <AnalyticsInner />
    </DashboardLayout>
  )
}
