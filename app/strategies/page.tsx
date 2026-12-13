"use client"

import React, { useMemo, useState } from "react"
import Link from "next/link"
import { motion, useReducedMotion } from "framer-motion"
import { useTheme } from "next-themes"
import { BorderBeam } from "border-beam"
import { DashboardLayout } from "@/components/dashboard/dashboard-layout"
import { useDashboard, type Strategy, type Trade } from "@/context/dashboard-context"
import { AnimatedNumber } from "@/components/animated-number"
import { SymbolLogo } from "@/components/symbol-logo"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  Plus, Edit2, Trash2, Target, Trophy, BookOpen, AlertCircle,
  CheckCircle2, Search, RotateCw, Sparkles, ArrowRight, Activity,
} from "@/components/icons"
import { calculateMetrics, isClosedTrade } from "@/lib/trading-metrics"
import { Page, PageHeader, Panel, StatCard, EmptyState, formatMoney, pnlTone } from "@/components/kit"
import BounceLoader from "@/components/ui/bounce-loader"
import { cn } from "@/lib/utils"

interface StrategyFormData {
  name: string
  description: string
  rules: string
  markets: string[]
  riskPerTrade: number
}

const MARKET_OPTIONS = [
  { id: "forex", label: "Forex" },
  { id: "metal", label: "Metals" },
  { id: "indices", label: "Indices" },
  { id: "crypto", label: "Crypto" },
  { id: "stocks", label: "Stocks" },
] as const

const MARKET_LABEL: Record<string, string> = {
  forex: "Forex",
  metal: "Metals",
  indices: "Indices",
  crypto: "Crypto",
  stocks: "Stocks",
}

const TEMPLATES: { label: string; data: StrategyFormData }[] = [
  {
    label: "London Breakout",
    data: {
      name: "London Breakout",
      description: "Break and retest of the Asian session high/low during London open.",
      markets: ["forex", "metal"],
      riskPerTrade: 1,
      rules: [
        "Mark Asian range (00:00–07:00 UTC) high and low",
        "Confirm HTF bias aligns with breakout direction",
        "Wait for clean M15 candle close outside range",
        "Place stop loss beyond opposite side of structure",
      ].join("\n"),
    },
  },
  {
    label: "ICT Sweep + FVG",
    data: {
      name: "ICT Sweep + FVG",
      description: "Liquidity sweep at HTF POI followed by MSS and Fair Value Gap entry.",
      markets: ["forex", "indices", "metal"],
      riskPerTrade: 1,
      rules: [
        "Price taps HTF POI during London or NY Kill Zone",
        "Clear buy-side or sell-side liquidity sweep",
        "Market Structure Shift (MSS) with displacement",
        "Enter on FVG / IFVG retrace with >= 1:2 RR",
      ].join("\n"),
    },
  },
  {
    label: "Trend Pullback",
    data: {
      name: "Trend Pullback",
      description: "Continuation entry on pullback into dynamic support/resistance in a clear trend.",
      markets: ["forex", "stocks", "crypto"],
      riskPerTrade: 1.5,
      rules: [
        "H4 and H1 structure aligned in the same direction",
        "Pullback reaches 50%–61.8% Fib or prior swing zone",
        "Rejection candle confirms buyers/sellers stepping in",
        "Target previous swing high/low or 2R+",
      ].join("\n"),
    },
  },
]

const EMPTY_FORM: StrategyFormData = { name: "", description: "", rules: "", markets: [], riskPerTrade: 1 }

type FilterMode = "all" | "profitable" | "losing" | "untested"
type SortMode = "pnl" | "winRate" | "pf" | "trades" | "name"

function parseChecklist(rules?: string | null): string[] {
  if (!rules) return []
  return rules
    .split(/\r?\n/)
    .map(l => l.replace(/^\s*(?:[-*•]|\d+[.)]|\[[ xX]?\])\s*/, "").trim())
    .filter(Boolean)
}

function buildStrategyStats(strategyName: string, allTrades: Trade[]) {
  const matching = allTrades.filter(t => t.strategy === strategyName)
  const closed = matching.filter(isClosedTrade)
  const openCount = matching.length - closed.length
  const m = calculateMetrics(closed as any)

  const ordered = [...closed].sort((a, b) => new Date(a.entryTime).getTime() - new Date(b.entryTime).getTime())
  let running = 0
  const curve = ordered.map(t => {
    running += t.profitLoss || 0
    return running
  })

  const symbolMap = new Map<string, { trades: number; pnl: number }>()
  for (const t of closed) {
    if (!t.symbol) continue
    const cur = symbolMap.get(t.symbol) ?? { trades: 0, pnl: 0 }
    cur.trades++
    cur.pnl += t.profitLoss || 0
    symbolMap.set(t.symbol, cur)
  }
  const topSymbols = [...symbolMap.entries()]
    .map(([symbol, v]) => ({ symbol, ...v }))
    .sort((a, b) => b.trades - a.trades || b.pnl - a.pnl)
    .slice(0, 3)

  return {
    totalTrades: matching.length,
    closedTrades: m.closedTrades,
    openCount,
    wins: m.wins,
    losses: m.losses,
    breakevens: m.breakevens,
    winRate: m.winRateExcludingBreakevens,
    netPnl: m.netPnl,
    profitFactor: m.profitFactor,
    expectancy: m.expectancyPerClosed,
    avgWin: m.averageWinner,
    avgLoss: m.averageLoser,
    netR: m.totalR,
    validRCount: m.validRCount,
    curve,
    topSymbols,
  }
}

function MiniSparkline({ data, positive }: { data: number[]; positive: boolean }) {
  if (data.length < 2) return null
  const w = 120
  const h = 34
  const pad = 3
  const min = Math.min(0, ...data)
  const max = Math.max(0, ...data)
  const span = max - min || 1
  const pts = data.map((v, i) => {
    const x = pad + (i / (data.length - 1)) * (w - pad * 2)
    const y = pad + (1 - (v - min) / span) * (h - pad * 2)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  const zeroY = pad + (1 - (0 - min) / span) * (h - pad * 2)
  const stroke = positive ? "var(--profit)" : "var(--loss)"
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-9 w-[112px] shrink-0 overflow-visible" aria-hidden>
      <line x1={pad} y1={zeroY} x2={w - pad} y2={zeroY} stroke="var(--border)" strokeDasharray="2 2" strokeWidth="1" />
      <polyline fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={pts.join(" ")} />
    </svg>
  )
}

export default function Strategies() {
  const { strategies, trades, addStrategy, updateStrategy, deleteStrategy, isLoading } = useDashboard()
  const reduceMotion = useReducedMotion()
  const { resolvedTheme } = useTheme()

  const [showForm, setShowForm] = useState(false)
  const [editingStrategyId, setEditingStrategyId] = useState<string | null>(null)
  const [formData, setFormData] = useState<StrategyFormData>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)

  const [search, setSearch] = useState("")
  const [filter, setFilter] = useState<FilterMode>("all")
  const [sortBy, setSortBy] = useState<SortMode>("pnl")

  // Per-strategy pre-trade checklist state (kept locally per session)
  const [checks, setChecks] = useState<Record<string, Record<number, boolean>>>({})
  const [checklistModalId, setChecklistModalId] = useState<string | null>(null)

  const toggleCheck = (strategyId: string, idx: number) => {
    setChecks(prev => ({
      ...prev,
      [strategyId]: { ...(prev[strategyId] || {}), [idx]: !prev[strategyId]?.[idx] },
    }))
  }
  const resetChecks = (strategyId: string) => {
    setChecks(prev => ({ ...prev, [strategyId]: {} }))
  }

  const enriched = useMemo(
    () => strategies.map(s => ({ strategy: s, stats: buildStrategyStats(s.name, trades), checklist: parseChecklist(s.rules) })),
    [strategies, trades],
  )

  const summary = useMemo(() => {
    const names = new Set(strategies.map(s => s.name))
    const tagged = trades.filter(t => t.strategy && names.has(t.strategy)).length
    const unassigned = trades.length - tagged
    const withTrades = enriched.filter(e => e.stats.closedTrades > 0)
    const best = [...withTrades].sort((a, b) => b.stats.netPnl - a.stats.netPnl)[0] ?? null
    const bestPf = [...withTrades]
      .filter(e => Number.isFinite(e.stats.profitFactor) && e.stats.profitFactor > 0)
      .sort((a, b) => b.stats.profitFactor - a.stats.profitFactor)[0] ?? null
    return { best, bestPf, tagged, unassigned }
  }, [strategies, trades, enriched])

  const counts = useMemo(() => ({
    all: enriched.length,
    profitable: enriched.filter(e => e.stats.closedTrades > 0 && e.stats.netPnl > 0).length,
    losing: enriched.filter(e => e.stats.closedTrades > 0 && e.stats.netPnl <= 0).length,
    untested: enriched.filter(e => e.stats.closedTrades === 0).length,
  }), [enriched])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = enriched.filter(({ strategy, stats }) => {
      if (filter === "profitable" && !(stats.closedTrades > 0 && stats.netPnl > 0)) return false
      if (filter === "losing" && !(stats.closedTrades > 0 && stats.netPnl <= 0)) return false
      if (filter === "untested" && stats.closedTrades > 0) return false
      if (!q) return true
      return (
        strategy.name.toLowerCase().includes(q) ||
        (strategy.description || "").toLowerCase().includes(q) ||
        (strategy.rules || "").toLowerCase().includes(q) ||
        (strategy.markets || []).some(m => m.toLowerCase().includes(q))
      )
    })

    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case "pnl": return b.stats.netPnl - a.stats.netPnl || b.stats.closedTrades - a.stats.closedTrades
        case "winRate": return b.stats.winRate - a.stats.winRate || b.stats.closedTrades - a.stats.closedTrades
        case "pf": {
          const ap = a.stats.profitFactor === Infinity ? 9999 : a.stats.profitFactor
          const bp = b.stats.profitFactor === Infinity ? 9999 : b.stats.profitFactor
          return bp - ap
        }
        case "trades": return b.stats.totalTrades - a.stats.totalTrades
        case "name": return a.strategy.name.localeCompare(b.strategy.name)
      }
    })
  }, [enriched, search, filter, sortBy])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const payload = {
        ...formData,
        name: formData.name.trim(),
        riskPerTrade: Number.isFinite(formData.riskPerTrade) && formData.riskPerTrade > 0 ? formData.riskPerTrade : undefined,
      }
      if (editingStrategyId) {
        await updateStrategy(editingStrategyId, payload)
      } else {
        await addStrategy({
          ...payload,
          trades: 0,
          winRate: 0,
          avgWin: 0,
          avgLoss: 0,
        })
      }
      resetForm()
    } finally {
      setSaving(false)
    }
  }

  const resetForm = () => {
    setShowForm(false)
    setEditingStrategyId(null)
    setFormData(EMPTY_FORM)
  }

  const handleEditStrategy = (strategy: Strategy) => {
    setFormData({
      name: strategy.name,
      description: strategy.description,
      rules: strategy.rules || "",
      markets: strategy.markets || [],
      riskPerTrade: strategy.riskPerTrade || 1,
    })
    setEditingStrategyId(strategy.id)
    setShowForm(true)
  }

  const openNew = (template?: StrategyFormData) => {
    setEditingStrategyId(null)
    setFormData(template ?? EMPTY_FORM)
    setShowForm(true)
  }

  const toggleMarket = (id: string) => {
    setFormData(prev => ({
      ...prev,
      markets: prev.markets.includes(id) ? prev.markets.filter(m => m !== id) : [...prev.markets, id],
    }))
  }

  const checklistTarget = checklistModalId ? enriched.find(e => e.strategy.id === checklistModalId) : null
  const formRuleCount = parseChecklist(formData.rules).length

  return (
    <DashboardLayout>
      <Page>
        <PageHeader
          title="Strategies & Playbook"
          description="Define your edge, run pre-trade checklists, and track each setup's real performance"
          actions={
            <Button size="sm" onClick={() => openNew()}>
              <Plus /> New strategy
            </Button>
          }
        />

        {isLoading && strategies.length === 0 ? (
          <BounceLoader />
        ) : strategies.length > 0 ? (
          <>
            {/* KPI strip */}
            <div className="mb-4 grid grid-cols-2 gap-3 md:mb-6 md:gap-4 lg:grid-cols-4">
              <StatCard
                label="Playbooks"
                value={<AnimatedNumber value={strategies.length} format={n => String(Math.round(n))} />}
                icon={Target}
                sub={`${summary.tagged} of ${trades.length} trades tagged`}
              />
              <StatCard
                label="Top strategy"
                value={<span className="truncate font-sans">{summary.best?.strategy.name || "—"}</span>}
                tone={summary.best ? pnlTone(summary.best.stats.netPnl) : "default"}
                icon={Trophy}
                sub={summary.best ? `${formatMoney(summary.best.stats.netPnl, { sign: true })} · ${summary.best.stats.winRate.toFixed(0)}% WR` : "Log closed trades"}
              />
              <StatCard
                label="Best profit factor"
                value={summary.bestPf ? <AnimatedNumber value={summary.bestPf.stats.profitFactor} format={n => n.toFixed(2)} /> : "—"}
                tone={summary.bestPf && summary.bestPf.stats.profitFactor >= 1 ? "profit" : "default"}
                icon={Activity}
                sub={summary.bestPf ? summary.bestPf.strategy.name : "Needs winning & losing trades"}
              />
              <StatCard
                label="Untagged trades"
                value={<AnimatedNumber value={summary.unassigned} format={n => String(Math.round(n))} />}
                tone={summary.unassigned > 0 ? "loss" : "profit"}
                icon={AlertCircle}
                sub={
                  summary.unassigned > 0 ? (
                    <Link href="/journal" className="text-brand underline-offset-2 hover:underline">
                      Tag in Journal →
                    </Link>
                  ) : "Every trade is tagged"
                }
              />
            </div>

            {/* Filter, search & sort bar */}
            <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  { id: "all", label: `All (${counts.all})` },
                  { id: "profitable", label: `Profitable (${counts.profitable})` },
                  { id: "losing", label: `Needs work (${counts.losing})` },
                  { id: "untested", label: `Untested (${counts.untested})` },
                ] as { id: FilterMode; label: string }[]).map(f => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                      filter === f.id
                        ? "border-brand/40 bg-brand-soft text-brand"
                        : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 sm:w-52 sm:flex-none">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    placeholder="Search strategies…"
                    className="h-8 pl-8 text-xs"
                  />
                </div>
                <select
                  value={sortBy}
                  onChange={e => setSortBy(e.target.value as SortMode)}
                  aria-label="Sort strategies"
                  className="h-8 rounded-md border border-input bg-background px-2.5 text-xs outline-none focus-visible:border-ring"
                >
                  <option value="pnl">Sort: Net P&L</option>
                  <option value="winRate">Sort: Win rate</option>
                  <option value="pf">Sort: Profit factor</option>
                  <option value="trades">Sort: Most traded</option>
                  <option value="name">Sort: Name</option>
                </select>
              </div>
            </div>

            {visible.length === 0 ? (
              <Panel>
                <EmptyState
                  icon={Search}
                  title="No strategies match your filter"
                  description="Clear the search or switch back to All."
                  action={<Button size="sm" variant="outline" onClick={() => { setSearch(""); setFilter("all") }}>Reset filters</Button>}
                  className="py-12"
                />
              </Panel>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-2">
                {visible.map(({ strategy, stats, checklist }) => {
                  const decided = stats.wins + stats.losses
                  const isTop = summary.best?.strategy.id === strategy.id && stats.netPnl > 0
                  const checkedMap = checks[strategy.id] || {}
                  const checkedCount = checklist.filter((_, i) => checkedMap[i]).length
                  const allChecked = checklist.length > 0 && checkedCount === checklist.length

                  const card = (
                    <Panel className={cn("flex h-full flex-col p-5", isTop && "border-transparent")}>
                      {/* Header */}
                      <div className="mb-3 flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="truncate text-base font-semibold">{strategy.name}</h3>
                            {isTop && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand">
                                <Trophy className="size-3" /> Top edge
                              </span>
                            )}
                            {strategy.riskPerTrade != null && strategy.riskPerTrade > 0 && (
                              <span className="rounded-md bg-secondary px-2 py-0.5 font-mono text-[11px] text-muted-foreground tabular">
                                {strategy.riskPerTrade}% risk
                              </span>
                            )}
                          </div>
                          <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                            {strategy.description || "No description"}
                          </p>
                          {(strategy.markets?.length || stats.topSymbols.length > 0) && (
                            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                              {(strategy.markets || []).map(mkt => (
                                <span key={mkt} className="rounded-md border border-border bg-background/60 px-2 py-0.5 text-[11px] text-muted-foreground">
                                  {MARKET_LABEL[mkt] || mkt}
                                </span>
                              ))}
                              {stats.topSymbols.map(sym => (
                                <span key={sym.symbol} className="inline-flex items-center gap-1.5 rounded-md bg-secondary/70 px-2 py-0.5 text-[11px]">
                                  <SymbolLogo symbol={sym.symbol} size="xs" ringClassName="ring-secondary" />
                                  <span className="font-mono">{sym.symbol}</span>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="flex shrink-0 gap-1">
                          {checklist.length > 0 && (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => setChecklistModalId(strategy.id)}
                              title="Run pre-trade checklist"
                              aria-label="Run pre-trade checklist"
                            >
                              <CheckCircle2 className={allChecked ? "text-profit" : undefined} />
                            </Button>
                          )}
                          <Button variant="ghost" size="icon-sm" onClick={() => handleEditStrategy(strategy)} title="Edit strategy" aria-label="Edit strategy">
                            <Edit2 />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-muted-foreground hover:text-loss"
                            onClick={() => {
                              if (confirm(`Delete the strategy "${strategy.name}"?`)) deleteStrategy(strategy.id)
                            }}
                            title="Delete strategy"
                            aria-label="Delete strategy"
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      </div>

                      {/* Key metrics + equity sparkline */}
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background/40 p-3.5">
                        <div className="grid flex-1 grid-cols-2 gap-3 sm:grid-cols-4">
                          <div>
                            <p className="text-[11px] text-muted-foreground">Trades</p>
                            <p className="font-mono text-base font-semibold tabular">
                              {stats.closedTrades}
                              {stats.openCount > 0 && <span className="ml-1 text-xs font-normal text-muted-foreground">+{stats.openCount}</span>}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] text-muted-foreground">Win rate</p>
                            <p className={cn("font-mono text-base font-semibold tabular", decided ? (stats.winRate >= 50 ? "text-profit" : "text-loss") : "text-muted-foreground")}>
                              {decided ? `${stats.winRate.toFixed(1)}%` : "—"}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] text-muted-foreground">Profit factor</p>
                            <p className={cn("font-mono text-base font-semibold tabular", stats.profitFactor >= 1.2 ? "text-profit" : stats.profitFactor > 0 && stats.profitFactor < 1 ? "text-loss" : "text-muted-foreground")}>
                              {stats.closedTrades === 0 ? "—" : stats.profitFactor === Infinity ? "∞" : stats.profitFactor.toFixed(2)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[11px] text-muted-foreground">Net P&L</p>
                            <p className={cn("font-mono text-base font-semibold tabular", pnlTone(stats.netPnl) === "profit" && "text-profit", pnlTone(stats.netPnl) === "loss" && "text-loss")}>
                              {formatMoney(stats.netPnl, { sign: true })}
                            </p>
                          </div>
                        </div>
                        <MiniSparkline data={stats.curve} positive={stats.netPnl >= 0} />
                      </div>

                      {decided > 0 && (
                        <div className="mb-3 flex h-1.5 overflow-hidden rounded-full bg-secondary">
                          <div className="bg-profit" style={{ width: `${(stats.wins / decided) * 100}%` }} />
                          <div className="bg-loss/70" style={{ width: `${(stats.losses / decided) * 100}%` }} />
                        </div>
                      )}

                      <dl className="mb-4 grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-4">
                        <div>
                          <dt className="text-muted-foreground">W / L / BE</dt>
                          <dd className="font-mono font-medium tabular">{stats.wins} / {stats.losses} / {stats.breakevens}</dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">Expectancy</dt>
                          <dd className={cn("font-mono font-medium tabular", stats.expectancy > 0 ? "text-profit" : stats.expectancy < 0 ? "text-loss" : "")}>
                            {stats.closedTrades ? formatMoney(stats.expectancy, { sign: true }) : "—"}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">Avg win</dt>
                          <dd className="font-mono font-medium tabular text-profit">{formatMoney(stats.avgWin)}</dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">Avg loss</dt>
                          <dd className="font-mono font-medium tabular text-loss">{formatMoney(-Math.abs(stats.avgLoss))}</dd>
                        </div>
                      </dl>

                      {/* Interactive Pre-Trade Checklist */}
                      {checklist.length > 0 && (
                        <div className="mt-auto rounded-lg border border-border bg-secondary/35 p-3.5">
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-muted-foreground">
                              Pre-trade checklist ({checkedCount}/{checklist.length})
                            </span>
                            <div className="flex items-center gap-2">
                              {allChecked && (
                                <span className="rounded-full bg-profit/15 px-2 py-0.5 text-[11px] font-medium text-profit">
                                  Setup ready
                                </span>
                              )}
                              {checkedCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => resetChecks(strategy.id)}
                                  className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                                >
                                  <RotateCw className="size-3" /> Reset
                                </button>
                              )}
                            </div>
                          </div>
                          <ul className="space-y-1.5">
                            {checklist.map((rule, idx) => {
                              const done = !!checkedMap[idx]
                              return (
                                <li key={idx}>
                                  <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                                    <Checkbox
                                      checked={done}
                                      onCheckedChange={() => toggleCheck(strategy.id, idx)}
                                      className="mt-0.5"
                                    />
                                    <span className={cn("leading-snug transition-colors", done && "text-muted-foreground line-through")}>
                                      {rule}
                                    </span>
                                  </label>
                                </li>
                              )
                            })}
                          </ul>
                        </div>
                      )}

                      <div className={cn("flex items-center justify-between gap-2 border-t border-border pt-3", checklist.length > 0 ? "mt-3" : "mt-auto")}>
                        <span className="text-[11px] text-muted-foreground">
                          {stats.validRCount > 0 ? `Net ${stats.netR >= 0 ? "+" : ""}${stats.netR.toFixed(2)}R (${stats.validRCount} with SL)` : "Log SL on trades to track R"}
                        </span>
                        <Button variant="ghost" size="sm" asChild className="h-7 px-2 text-xs">
                          <Link href="/journal?new=1">
                            Log trade <ArrowRight className="size-3.5" />
                          </Link>
                        </Button>
                      </div>
                    </Panel>
                  )

                  return (
                    <motion.div
                      key={strategy.id}
                      initial={reduceMotion ? false : { opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25 }}
                    >
                      {isTop ? (
                        <BorderBeam size="md" colorVariant="forest" theme={resolvedTheme === "light" ? "light" : "dark"} strength={0.65}>
                          {card}
                        </BorderBeam>
                      ) : card}
                    </motion.div>
                  )
                })}
              </div>
            )}
          </>
        ) : (
          <Panel>
            <div className="mx-auto max-w-2xl px-6 py-14 text-center">
              <EmptyState
                icon={BookOpen}
                title="Build your trading playbook"
                description="Define each setup with clear rules and a pre-trade checklist, then tag trades in your journal to measure your true edge."
                action={
                  <Button size="sm" onClick={() => openNew()}>
                    <Plus /> Create your first strategy
                  </Button>
                }
              />
              <div className="mt-6 border-t border-border pt-6">
                <p className="mb-3 text-xs font-medium text-muted-foreground">Or start from a template</p>
                <div className="flex flex-wrap justify-center gap-2">
                  {TEMPLATES.map(tpl => (
                    <Button key={tpl.label} variant="outline" size="sm" onClick={() => openNew(tpl.data)}>
                      <Sparkles className="size-3.5 text-brand" /> {tpl.label}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          </Panel>
        )}

        {/* Pre-Trade Checklist Focus Modal */}
        <Dialog open={!!checklistTarget} onOpenChange={(o) => !o && setChecklistModalId(null)}>
          <DialogContent className="sm:max-w-md">
            {checklistTarget && (() => {
              const { strategy, checklist } = checklistTarget
              const checkedMap = checks[strategy.id] || {}
              const checkedCount = checklist.filter((_, i) => checkedMap[i]).length
              const allChecked = checklist.length > 0 && checkedCount === checklist.length
              return (
                <>
                  <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                      {strategy.name}
                      {strategy.riskPerTrade ? (
                        <span className="rounded-md bg-secondary px-2 py-0.5 font-mono text-xs font-normal text-muted-foreground">
                          {strategy.riskPerTrade}% risk
                        </span>
                      ) : null}
                    </DialogTitle>
                    <DialogDescription>
                      Pre-trade checklist — {checkedCount} of {checklist.length} rules confirmed
                    </DialogDescription>
                  </DialogHeader>

                  <div className="space-y-2.5 py-2">
                    <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
                      <div
                        className={cn("h-full transition-all", allChecked ? "bg-profit" : "bg-brand")}
                        style={{ width: `${checklist.length ? (checkedCount / checklist.length) * 100 : 0}%` }}
                      />
                    </div>
                    <ul className="space-y-2 pt-1">
                      {checklist.map((rule, idx) => {
                        const done = !!checkedMap[idx]
                        return (
                          <li key={idx}>
                            <label className={cn(
                              "flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors",
                              done ? "border-profit/30 bg-profit/5" : "border-border bg-background/50 hover:bg-accent/40",
                            )}>
                              <Checkbox checked={done} onCheckedChange={() => toggleCheck(strategy.id, idx)} className="mt-0.5" />
                              <span className={cn("leading-snug", done && "text-muted-foreground line-through")}>{rule}</span>
                            </label>
                          </li>
                        )
                      })}
                    </ul>
                  </div>

                  <DialogFooter className="gap-2 sm:justify-between">
                    <Button type="button" variant="ghost" size="sm" onClick={() => resetChecks(strategy.id)}>
                      <RotateCw className="size-3.5" /> Reset
                    </Button>
                    <div className="flex gap-2">
                      <Button type="button" variant="outline" onClick={() => setChecklistModalId(null)}>Close</Button>
                      <Button asChild disabled={!allChecked}>
                        <Link href="/journal?new=1">
                          {allChecked ? "Execute & log trade" : `Confirm all (${checkedCount}/${checklist.length})`}
                        </Link>
                      </Button>
                    </div>
                  </DialogFooter>
                </>
              )
            })()}
          </DialogContent>
        </Dialog>

        {/* Create / Edit Strategy Modal */}
        <Dialog open={showForm} onOpenChange={(o) => !o && resetForm()}>
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{editingStrategyId ? "Edit strategy" : "New strategy"}</DialogTitle>
              <DialogDescription>Each rule line becomes an interactive pre-trade checklist item.</DialogDescription>
            </DialogHeader>

            {!editingStrategyId && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs text-muted-foreground">Templates:</span>
                {TEMPLATES.map(tpl => (
                  <button
                    key={tpl.label}
                    type="button"
                    onClick={() => setFormData(tpl.data)}
                    className="rounded-full border border-border bg-secondary/50 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-brand/40 hover:bg-brand-soft hover:text-brand"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="strat-name">Name</Label>
                <Input
                  id="strat-name"
                  value={formData.name}
                  onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="e.g. London breakout"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="strat-desc">Description</Label>
                <Textarea
                  id="strat-desc"
                  value={formData.description}
                  onChange={(e) => setFormData((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="Brief overview of the setup..."
                  rows={2}
                  className="resize-none"
                />
              </div>

              <div className="space-y-1.5">
                <Label>Markets</Label>
                <div className="flex flex-wrap gap-1.5">
                  {MARKET_OPTIONS.map(m => {
                    const active = formData.markets.includes(m.id)
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => toggleMarket(m.id)}
                        className={cn(
                          "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                          active
                            ? "border-brand/40 bg-brand-soft text-brand"
                            : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
                        )}
                      >
                        {m.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="strat-rules">Playbook rules (1 item per line)</Label>
                  {formRuleCount > 0 && (
                    <span className="text-[11px] text-muted-foreground">{formRuleCount} checklist {formRuleCount === 1 ? "item" : "items"}</span>
                  )}
                </div>
                <Textarea
                  id="strat-rules"
                  value={formData.rules}
                  onChange={(e) => setFormData((prev) => ({ ...prev, rules: e.target.value }))}
                  placeholder={"HTF bias aligned on 4H/Daily\nLiquidity sweep at key level\nClean MSS + FVG entry"}
                  rows={4}
                  className="resize-none"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="strat-risk">Risk per trade (%)</Label>
                <Input
                  id="strat-risk"
                  type="number"
                  step="0.1"
                  min="0.1"
                  max="10"
                  className="font-mono"
                  value={Number.isFinite(formData.riskPerTrade) ? formData.riskPerTrade : ""}
                  onChange={(e) => setFormData((prev) => ({ ...prev, riskPerTrade: e.target.value === "" ? NaN : parseFloat(e.target.value) }))}
                />
              </div>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={resetForm}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saving || !formData.name.trim()}>
                  {saving ? (editingStrategyId ? "Saving…" : "Creating…") : editingStrategyId ? "Save changes" : "Create strategy"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </Page>
    </DashboardLayout>
  )
}
