"use client"

import React, { useCallback, useEffect, useMemo, useState } from "react"
import { motion, useReducedMotion, type Variants } from "framer-motion"
import { useTheme } from "next-themes"
import { BorderBeam } from "border-beam"
import { MetalFx } from "metal-fx"
import { ThinkingOrb } from "thinking-orbs"
import { formatDistanceToNow } from "date-fns"
import Link from "next/link"
import { DashboardLayout } from "@/components/dashboard/dashboard-layout"
import { useDashboard } from "@/context/dashboard-context"
import { AnimatedNumber } from "@/components/animated-number"
import { SymbolWithLogo } from "@/components/symbol-logo"
import { Button } from "@/components/ui/button"
import { Page, PageHeader, Panel, PanelHeader, PanelBody, EmptyState, formatMoney, pnlTone } from "@/components/kit"
import {
  Sparkles, Target, AlertTriangle, AlertCircle, Trophy, Brain, ShieldCheck, Info, Settings,
  CheckCircle2, XCircle, Zap, Flame, Copy, Check, RefreshCw, TrendingUp, BookOpen, Upload,
  type IconComponent,
} from "@/components/icons"
import {
  AI_COOLDOWN_MS, AI_MIN_TRADES, AI_TRADE_LIMIT,
  type AiErrorCode, type InsightsResponse, type InsightSectionKey, type Insights,
} from "@/lib/ai-insights"
import { cn } from "@/lib/utils"

const SECTIONS: { key: InsightSectionKey; title: string; description: string; icon: IconComponent }[] = [
  { key: "performance", title: "Performance", description: "Session, weekday, symbol & streaks", icon: Target },
  { key: "mistakes", title: "Mistakes", description: "Costliest leaks and when they happen", icon: AlertTriangle },
  { key: "setups", title: "Strategies & setups", description: "Your best and worst edges", icon: Trophy },
  { key: "emotions", title: "Emotional patterns", description: "Feelings before & after vs. results", icon: Brain },
  { key: "discipline", title: "Discipline & risk", description: "Rules, stop losses & trade frequency", icon: ShieldCheck },
]

const TONE: Record<Insights["performance"]["tone"], { dot: string; label: string; chip: string }> = {
  positive: { dot: "bg-profit", label: "Strength", chip: "border-profit/25 bg-profit/10 text-profit" },
  negative: { dot: "bg-loss", label: "Leak", chip: "border-loss/25 bg-loss/10 text-loss" },
  neutral: { dot: "bg-muted-foreground", label: "Mixed", chip: "border-border bg-secondary text-muted-foreground" },
}

const GENERATING_STEPS = [
  "Aggregating your last 50 closed trades…",
  "Scoring edge, discipline & risk consistency…",
  "Scanning sessions, weekdays & mistake clusters…",
  "Drafting your next-session game plan…",
]

type ApiResult = InsightsResponse & { error?: string; code?: AiErrorCode }
type ToneFilter = "all" | "negative" | "positive" | "neutral"

const SETTINGS_HREF = "/settings#ai-insights"

function prettyModel(id?: string | null): string | null {
  if (!id) return null
  if (id.includes("llama-3.3-70b")) return "Llama 3.3 70B"
  if (id.includes("gpt-oss-120b")) return "GPT-OSS 120B"
  if (id.includes("gpt-oss-20b")) return "GPT-OSS 20B"
  if (id.includes("llama-3.1-8b")) return "Llama 3.1 8B"
  return id
}

async function callApi(method: "GET" | "POST"): Promise<{ ok: boolean; status: number; body: Partial<ApiResult> }> {
  const res = await fetch("/api/ai/insights", {
    method,
    headers: { "Content-Type": "application/json" },
    body: method === "POST" ? JSON.stringify({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }) : undefined,
  })
  if (res.status === 401) {
    window.location.assign("/login")
    return { ok: false, status: 401, body: { error: "Your session has expired. Please sign in again." } }
  }
  const body = await res.json().catch(() => ({ error: `Unexpected server response (${res.status}).` }))
  return { ok: res.ok, status: res.status, body }
}

/** Seconds left until `iso`, ticking every second; 0 when passed or null. */
function useSecondsUntil(iso: string | null) {
  const calc = useCallback(() => (iso ? Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 1000)) : 0), [iso])
  const [left, setLeft] = useState(calc)
  useEffect(() => {
    setLeft(calc())
    if (!iso) return
    const id = setInterval(() => {
      const v = calc()
      setLeft(v)
      if (v === 0) clearInterval(id)
    }, 1000)
    return () => clearInterval(id)
  }, [iso, calc])
  return left
}

function CooldownRing({ secondsLeft }: { secondsLeft: number }) {
  const total = AI_COOLDOWN_MS / 1000
  const r = 6.5
  const c = 2 * Math.PI * r
  const done = Math.min(1, Math.max(0, (total - secondsLeft) / total))
  return (
    <svg viewBox="0 0 16 16" className="size-4 -rotate-90" aria-hidden>
      <circle cx="8" cy="8" r={r} fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth="2" />
      <circle
        cx="8" cy="8" r={r} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c * (1 - done)}
        className="text-brand motion-safe:transition-[stroke-dashoffset] motion-safe:duration-1000 motion-safe:ease-linear"
      />
    </svg>
  )
}

function MetalButton({ children, onClick, disabled }: { children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  const { resolvedTheme } = useTheme()
  return (
    <MetalFx variant="button" preset="silver" theme={resolvedTheme === "light" ? "light" : "dark"} paused={disabled} strength={disabled ? 0.4 : 1}>
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className="inline-flex h-10 items-center gap-2 rounded-full bg-card px-5 text-sm font-medium text-foreground transition-opacity disabled:cursor-not-allowed disabled:opacity-60"
      >
        {children}
      </button>
    </MetalFx>
  )
}

/** Radial score gauge for the coach scorecard. */
function ScoreGauge({ score, grade }: { score: number; grade: string }) {
  const r = 40
  const c = 2 * Math.PI * r
  const pct = Math.max(0, Math.min(100, score)) / 100
  const tone = score >= 75 ? "text-profit" : score >= 55 ? "text-brand" : "text-loss"
  return (
    <div className="relative flex size-24 shrink-0 items-center justify-center">
      <svg viewBox="0 0 96 96" className="size-full -rotate-90" aria-hidden>
        <circle cx="48" cy="48" r={r} fill="none" stroke="currentColor" strokeWidth="7" className="text-secondary" />
        <motion.circle
          cx="48" cy="48" r={r} fill="none" stroke="currentColor" strokeWidth="7" strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c * (1 - pct) }}
          transition={{ duration: 0.9, ease: [0.16, 1, 0.36, 1] }}
          className={tone}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className={cn("font-mono text-2xl font-bold leading-none tabular", tone)}>{grade}</span>
        <span className="mt-1 font-mono text-[11px] text-muted-foreground tabular">{score}/100</span>
      </div>
    </div>
  )
}

function SubScoreBar({ label, value }: { label: string; value: number }) {
  const tone = value >= 75 ? "bg-profit" : value >= 55 ? "bg-brand" : "bg-loss"
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono font-medium tabular">{value}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
        <motion.div
          className={cn("h-full rounded-full", tone)}
          initial={{ width: 0 }}
          animate={{ width: `${Math.max(0, Math.min(100, value))}%` }}
          transition={{ duration: 0.8, ease: [0.16, 1, 0.36, 1] }}
        />
      </div>
    </div>
  )
}

function GeneratingPanel() {
  const [stepIdx, setStepIdx] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setStepIdx(i => (i + 1) % GENERATING_STEPS.length), 2400)
    return () => clearInterval(id)
  }, [])
  return (
    <Panel>
      <div className="flex flex-col items-center justify-center px-6 py-16 text-center" aria-live="polite">
        <ThinkingOrb state="solving" size={64} aria-label="Analysing your trades" />
        <p className="mt-5 text-sm font-medium">{GENERATING_STEPS[stepIdx]}</p>
        <p className="mt-1.5 max-w-md text-xs text-muted-foreground">
          Computing your edge scorecard, leak audit and next-session game plan from aggregated statistics only.
        </p>
      </div>
    </Panel>
  )
}

function SnapshotStrip({ snapshot }: { snapshot: NonNullable<InsightsResponse["snapshot"]> }) {
  const pf = snapshot.profitFactor
  const tone = pnlTone(snapshot.netPnl)
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 md:gap-4">
        <Panel className="p-4">
          <p className="text-xs text-muted-foreground">Win rate</p>
          <p className={cn("mt-1.5 font-mono text-xl font-semibold tabular", snapshot.winRatePct >= 50 ? "text-profit" : "text-loss")}>
            <AnimatedNumber value={snapshot.winRatePct} format={n => `${n.toFixed(1)}%`} />
          </p>
          <p className="mt-1 text-xs text-muted-foreground tabular">
            {snapshot.wins}W · {snapshot.losses}L · {snapshot.breakevens}BE
          </p>
        </Panel>
        <Panel className="p-4">
          <p className="text-xs text-muted-foreground">Net P&L (last {snapshot.closedTrades})</p>
          <p className={cn("mt-1.5 font-mono text-xl font-semibold tabular", tone === "profit" && "text-profit", tone === "loss" && "text-loss")}>
            <AnimatedNumber value={snapshot.netPnl} format={n => formatMoney(n, { sign: true })} />
          </p>
          <p className="mt-1 text-xs text-muted-foreground tabular">
            {snapshot.from && snapshot.to ? `${snapshot.from} → ${snapshot.to}` : "Closed trades"}
          </p>
        </Panel>
        <Panel className="p-4">
          <p className="text-xs text-muted-foreground">Profit factor</p>
          <p className={cn("mt-1.5 font-mono text-xl font-semibold tabular", pf != null && pf >= 1.2 ? "text-profit" : pf != null && pf < 1 ? "text-loss" : "")}>
            {pf == null ? "—" : <AnimatedNumber value={pf} format={n => n.toFixed(2)} />}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {pf == null ? "No losing trades yet" : pf >= 1.5 ? "Strong expectancy" : pf >= 1 ? "Net positive" : "Below breakeven"}
          </p>
        </Panel>
        <Panel className="p-4">
          <p className="text-xs text-muted-foreground">Net R-multiple</p>
          <p className={cn("mt-1.5 font-mono text-xl font-semibold tabular", snapshot.totalR > 0 ? "text-profit" : snapshot.totalR < 0 ? "text-loss" : "")}>
            <AnimatedNumber value={snapshot.totalR} format={n => `${n > 0 ? "+" : ""}${n.toFixed(2)}R`} />
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {snapshot.currentStreak
              ? `${snapshot.currentStreak.count} ${snapshot.currentStreak.type === "win" ? "win" : "loss"} streak`
              : "No active streak"}
          </p>
        </Panel>
      </div>

      {(snapshot.bestSymbol || snapshot.worstSymbol || snapshot.bestSession) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {snapshot.bestSymbol && (
            <span className="inline-flex items-center gap-2 rounded-full border border-profit/25 bg-profit/5 px-3 py-1">
              <span className="text-muted-foreground">Top pair</span>
              <SymbolWithLogo symbol={snapshot.bestSymbol.symbol} size="xs" labelClassName="font-semibold" ringClassName="ring-background" />
              <span className="font-mono text-profit tabular">{formatMoney(snapshot.bestSymbol.netPnl, { sign: true })}</span>
            </span>
          )}
          {snapshot.worstSymbol && snapshot.worstSymbol.netPnl < 0 && (
            <span className="inline-flex items-center gap-2 rounded-full border border-loss/25 bg-loss/5 px-3 py-1">
              <span className="text-muted-foreground">Biggest drag</span>
              <SymbolWithLogo symbol={snapshot.worstSymbol.symbol} size="xs" labelClassName="font-semibold" ringClassName="ring-background" />
              <span className="font-mono text-loss tabular">{formatMoney(snapshot.worstSymbol.netPnl, { sign: true })}</span>
            </span>
          )}
          {snapshot.bestSession && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/60 px-3 py-1">
              <span className="text-muted-foreground">Best session</span>
              <span className="font-medium">{snapshot.bestSession.session}</span>
              <span className="font-mono text-muted-foreground tabular">({snapshot.bestSession.winRatePct.toFixed(0)}% WR)</span>
            </span>
          )}
        </div>
      )}
    </div>
  )
}

function InsightsInner() {
  const reduceMotion = useReducedMotion()
  const { resolvedTheme } = useTheme()
  const { addNotification } = useDashboard()
  const [data, setData] = useState<InsightsResponse | null>(null)
  const [loadingSaved, setLoadingSaved] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState<{ message: string; code?: AiErrorCode } | null>(null)
  const [filter, setFilter] = useState<ToneFilter>("all")
  const [copiedBrief, setCopiedBrief] = useState(false)
  const cooldown = useSecondsUntil(data?.cooldownUntil ?? null)

  useEffect(() => {
    let cancelled = false
    callApi("GET")
      .then(({ ok, body }) => {
        if (cancelled) return
        if (ok) setData(body as InsightsResponse)
        else setError({ message: body.error || "Couldn’t load saved insights." })
      })
      .catch(() => !cancelled && setError({ message: "Couldn’t reach the server. Check your connection." }))
      .finally(() => !cancelled && setLoadingSaved(false))
    return () => { cancelled = true }
  }, [])

  const generate = async () => {
    setGenerating(true)
    setError(null)
    try {
      const { ok, body } = await callApi("POST")
      // Error responses still carry the last saved result and cooldown when available.
      if ("insights" in body) setData(prev => ({ ...(prev as InsightsResponse), ...(body as InsightsResponse) }))
      if (!ok) setError({ message: body.error || "Couldn’t generate insights.", code: body.code })
    } catch {
      setError({ message: "Couldn’t reach the server. Check your connection." })
    } finally {
      setGenerating(false)
    }
  }

  const insights = data?.insights ?? null
  const snapshot = data?.snapshot ?? null
  const newTrades = data?.newTradesSince ?? 0
  const hasKey = !!data?.hasApiKey
  const keyProblem = error?.code === "NO_API_KEY" || error?.code === "KEY_REJECTED"

  const copyBrief = async () => {
    if (!insights) return
    const lines: string[] = [
      `YAFI AI Coach Brief${insights.coachScore ? ` (Grade ${insights.coachScore.grade} · ${insights.coachScore.overall}/100)` : ""}`,
      "",
      insights.summary,
    ]
    if (insights.nextSessionPlan) {
      lines.push(
        "",
        "NEXT SESSION PLAN:",
        `- Focus: ${insights.nextSessionPlan.focus}`,
        `- Non-negotiable rule: ${insights.nextSessionPlan.ruleToFollow}`,
        `- Trade cap: ${insights.nextSessionPlan.maxTradesSuggestion}`,
        ...(insights.nextSessionPlan.avoidWindow ? [`- Avoid: ${insights.nextSessionPlan.avoidWindow}`] : []),
      )
    }
    lines.push(
      "",
      "TOP 3 ACTIONS:",
      ...insights.recommendations.map((r, i) => `${i + 1}. ${r.title} — ${r.detail}`),
    )
    await navigator.clipboard.writeText(lines.join("\n"))
    setCopiedBrief(true)
    addNotification({ title: "Coach brief copied", message: "Your next-session rules are on your clipboard.", type: "success" })
    setTimeout(() => setCopiedBrief(false), 2000)
  }

  const toneCounts = useMemo(() => {
    if (!insights) return { negative: 0, positive: 0, neutral: 0 }
    return SECTIONS.reduce(
      (acc, sec) => {
        acc[insights[sec.key].tone]++
        return acc
      },
      { negative: 0, positive: 0, neutral: 0 },
    )
  }, [insights])

  const visibleSections = useMemo(() => {
    if (!insights || filter === "all") return SECTIONS
    return SECTIONS.filter(sec => insights[sec.key].tone === filter)
  }, [insights, filter])

  const settingsButton = (
    <Button variant="outline" asChild>
      <Link href={SETTINGS_HREF}>
        <Settings /> Open Settings
      </Link>
    </Button>
  )
  const buttonLabel = cooldown > 0 ? `Ready in ${cooldown}s` : insights ? "Regenerate" : "Generate insights"
  const button = (
    <MetalButton onClick={generate} disabled={generating || loadingSaved || cooldown > 0 || (snapshot != null && snapshot.closedTrades < AI_MIN_TRADES)}>
      {cooldown > 0 && !generating ? <CooldownRing secondsLeft={cooldown} /> : <Sparkles className="size-4" />}
      <span className="tabular">{generating ? "Analysing…" : buttonLabel}</span>
    </MetalButton>
  )

  const container: Variants = {
    hidden: {},
    show: { transition: { staggerChildren: reduceMotion ? 0 : 0.06 } },
  }
  const item: Variants = reduceMotion
    ? { hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 0.2 } } }
    : { hidden: { opacity: 0, y: 16 }, show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: [0.22, 1, 0.36, 1] } } }

  const modelName = prettyModel(data?.model)

  return (
    <Page>
      <PageHeader
        title="AI Insights"
        description={`An AI performance coach auditing your last ${AI_TRADE_LIMIT} closed trades: scorecard, leaks and next-session rules.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {insights && (
              <Button variant="outline" size="sm" onClick={copyBrief}>
                {copiedBrief ? <Check className="text-profit" /> : <Copy />}
                {copiedBrief ? "Copied brief" : "Copy brief"}
              </Button>
            )}
            {hasKey ? (insights || generating || (snapshot && snapshot.closedTrades >= AI_MIN_TRADES) ? button : undefined) : insights ? settingsButton : undefined}
          </div>
        }
      />

      {error && (
        <div role="alert" className="mb-6 flex items-start gap-3 rounded-xl border border-loss/25 bg-loss/5 p-4">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-loss" />
          <div className="min-w-0 flex-1">
            <p className="text-sm">{error.message}</p>
            {keyProblem && (
              <Link href={SETTINGS_HREF} className="mt-1 inline-block text-sm font-medium text-brand underline-offset-2 hover:underline">
                Go to Settings →
              </Link>
            )}
          </div>
        </div>
      )}

      {generating ? (
        <GeneratingPanel />
      ) : loadingSaved ? (
        <Panel>
          <div className="flex justify-center py-16">
            <div className="size-8 animate-spin rounded-full border-2 border-brand/30 border-t-brand" />
          </div>
        </Panel>
      ) : !insights && !hasKey ? (
        <div className="space-y-4">
          {snapshot && snapshot.closedTrades > 0 && <SnapshotStrip snapshot={snapshot} />}
          <Panel>
            <div className="grid gap-6 p-6 lg:grid-cols-[1.2fr_1fr] lg:items-center lg:p-8">
              <div className="space-y-4">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/25 bg-brand-soft px-3 py-1 text-xs font-medium text-brand">
                  <Sparkles className="size-3.5" /> Bring your own free Groq key
                </span>
                <h2 className="text-xl font-semibold tracking-tight md:text-2xl">
                  Turn your trade history into an actionable coaching brief
                </h2>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  YAFI crunches your win rate, R-multiples, session/weekday edge, mistakes, emotions and discipline locally, then sends only aggregated statistics (never raw notes or account IDs) to Groq.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {settingsButton}
                  <Button variant="ghost" asChild>
                    <a href="https://console.groq.com/keys" target="_blank" rel="noopener noreferrer">Create free Groq key →</a>
                  </Button>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {[
                  { icon: Trophy, title: "0–100 Edge Scorecard", desc: "Graded across edge, discipline, risk and consistency" },
                  { icon: AlertTriangle, title: "Stop vs. Keep Doing", desc: "Isolates costly leaks and proven setups" },
                  { icon: Zap, title: "Next-Session Plan", desc: "Concrete rule, daily trade cap and avoid window" },
                  { icon: ShieldCheck, title: "Private by Design", desc: "Key encrypted at rest; zero raw notes shared" },
                ].map(f => (
                  <div key={f.title} className="rounded-lg border border-border bg-background/50 p-3.5">
                    <f.icon className="size-4 text-brand" />
                    <p className="mt-2 text-xs font-semibold">{f.title}</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{f.desc}</p>
                  </div>
                ))}
              </div>
            </div>
          </Panel>
        </div>
      ) : !insights ? (
        <div className="space-y-4">
          {snapshot && snapshot.closedTrades > 0 && <SnapshotStrip snapshot={snapshot} />}
          {snapshot && snapshot.closedTrades < AI_MIN_TRADES ? (
            <Panel>
              <div className="mx-auto max-w-md px-6 py-14 text-center">
                <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-brand-soft text-brand">
                  <Sparkles className="size-5" />
                </div>
                <h2 className="mt-4 text-lg font-semibold">Log {AI_MIN_TRADES - snapshot.closedTrades} more closed {AI_MIN_TRADES - snapshot.closedTrades === 1 ? "trade" : "trades"} to unlock AI coaching</h2>
                <p className="mt-1.5 text-sm text-muted-foreground">
                  You have {snapshot.closedTrades} of {AI_MIN_TRADES} minimum closed trades required for a statistically grounded review.
                </p>
                <div className="mt-4 h-2 overflow-hidden rounded-full bg-secondary">
                  <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${(snapshot.closedTrades / AI_MIN_TRADES) * 100}%` }} />
                </div>
                <div className="mt-6 flex justify-center gap-2">
                  <Button size="sm" asChild><Link href="/journal?new=1"><BookOpen /> Log trade</Link></Button>
                  <Button size="sm" variant="outline" asChild><Link href="/import"><Upload /> Import history</Link></Button>
                </div>
              </div>
            </Panel>
          ) : (
            <Panel>
              <EmptyState
                icon={Sparkles}
                title="Ready to audit your trading edge"
                description="Generate your first AI coaching report: 0–100 scorecard, Keep vs. Stop Doing split, deep-dive breakdowns and a next-session game plan."
                action={button}
                className="py-16"
              />
            </Panel>
          )}
        </div>
      ) : (
        <motion.div key={data?.generatedAt ?? "insights"} variants={container} initial="hidden" animate="show" className="space-y-4 md:space-y-6">
          {/* New trades available banner */}
          {newTrades > 0 && hasKey && (
            <motion.div variants={item} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand/25 bg-brand-soft px-4 py-3 text-sm">
              <div className="flex items-center gap-2.5">
                <RefreshCw className="size-4 shrink-0 text-brand" />
                <span>
                  <span className="font-semibold">{newTrades}</span> new closed {newTrades === 1 ? "trade" : "trades"} recorded since this review.
                </span>
              </div>
              <Button size="sm" variant="outline" onClick={generate} disabled={cooldown > 0 || generating}>
                {cooldown > 0 ? `Ready in ${cooldown}s` : "Refresh insights"}
              </Button>
            </motion.div>
          )}

          {/* Live KPI Snapshot */}
          {snapshot && snapshot.closedTrades > 0 && (
            <motion.div variants={item}>
              <SnapshotStrip snapshot={snapshot} />
            </motion.div>
          )}

          {/* Hero Coach Scorecard + Summary */}
          <motion.div variants={item}>
            <Panel className="overflow-hidden border-brand/25 bg-gradient-to-br from-brand-soft/80 via-card to-card">
              <PanelBody className="grid gap-6 lg:grid-cols-[1.4fr_1fr] lg:items-center">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/25 bg-brand-soft px-2.5 py-0.5 text-xs font-medium text-brand">
                      <Sparkles className="size-3.5" /> Coach Read
                    </span>
                    {modelName && (
                      <span className="rounded-full bg-secondary px-2.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                        {modelName}
                      </span>
                    )}
                    {data?.tradeCount ? (
                      <span className="rounded-full bg-secondary px-2.5 py-0.5 text-[11px] text-muted-foreground tabular">
                        {data.tradeCount} trades audited
                      </span>
                    ) : null}
                  </div>
                  <p className="text-sm leading-relaxed md:text-[15px]">{insights.summary}</p>
                  {insights.coachScore?.verdict && (
                    <p className="text-xs font-medium text-muted-foreground">{insights.coachScore.verdict}</p>
                  )}
                </div>

                {insights.coachScore ? (
                  <div className="flex flex-col gap-4 rounded-xl border border-border bg-card/80 p-4 sm:flex-row sm:items-center">
                    <ScoreGauge score={insights.coachScore.overall} grade={insights.coachScore.grade} />
                    <div className="grid flex-1 grid-cols-2 gap-x-4 gap-y-2.5">
                      <SubScoreBar label="Edge" value={insights.coachScore.edge} />
                      <SubScoreBar label="Discipline" value={insights.coachScore.discipline} />
                      <SubScoreBar label="Risk" value={insights.coachScore.risk} />
                      <SubScoreBar label="Consistency" value={insights.coachScore.consistency} />
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-start justify-between gap-3 rounded-xl border border-dashed border-border bg-card/60 p-4">
                    <p className="text-xs text-muted-foreground">
                      This review was generated before the Coach Scorecard upgrade. Regenerate to unlock your 0–100 grade, Stop/Keep Doing split and Next-Session Plan.
                    </p>
                    {hasKey && (
                      <Button size="sm" variant="outline" onClick={generate} disabled={cooldown > 0 || generating}>
                        <Sparkles className="size-3.5" /> {cooldown > 0 ? `Ready in ${cooldown}s` : "Upgrade report"}
                      </Button>
                    )}
                  </div>
                )}
              </PanelBody>
            </Panel>
          </motion.div>

          {/* Keep Doing vs Stop Doing */}
          {(insights.keepDoing?.length || insights.stopDoing?.length) ? (
            <motion.div variants={item} className="grid grid-cols-1 gap-4 lg:grid-cols-2 md:gap-6">
              {insights.keepDoing?.length ? (
                <Panel className="border-profit/20 bg-profit/[0.03]">
                  <PanelHeader title="Keep doing" description="Edges working in your data" icon={CheckCircle2} />
                  <PanelBody className="space-y-3">
                    {insights.keepDoing.map((k, i) => (
                      <div key={i} className="flex gap-2.5 rounded-lg border border-profit/15 bg-card/70 p-3">
                        <TrendingUp className="mt-0.5 size-4 shrink-0 text-profit" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{k.title}</p>
                          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{k.detail}</p>
                        </div>
                      </div>
                    ))}
                  </PanelBody>
                </Panel>
              ) : null}

              {insights.stopDoing?.length ? (
                <Panel className="border-loss/20 bg-loss/[0.03]">
                  <PanelHeader title="Stop doing" description="Habits draining expectancy" icon={XCircle} />
                  <PanelBody className="space-y-3">
                    {insights.stopDoing.map((s, i) => (
                      <div key={i} className="flex gap-2.5 rounded-lg border border-loss/15 bg-card/70 p-3">
                        <Flame className="mt-0.5 size-4 shrink-0 text-loss" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium">{s.title}</p>
                          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{s.detail}</p>
                        </div>
                      </div>
                    ))}
                  </PanelBody>
                </Panel>
              ) : null}
            </motion.div>
          ) : null}

          {/* Next Session Game Plan */}
          {insights.nextSessionPlan && (
            <motion.div variants={item}>
              <BorderBeam size="md" colorVariant="forest" theme={resolvedTheme === "light" ? "light" : "dark"} strength={0.6}>
                <Panel className="border-transparent">
                  <PanelHeader title="Next session game plan" description="Take this checklist into your next trading window" icon={Zap} />
                  <PanelBody>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="rounded-lg border border-border bg-background/50 p-3.5">
                        <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Primary focus</p>
                        <p className="mt-1.5 text-sm font-medium">{insights.nextSessionPlan.focus}</p>
                      </div>
                      <div className="rounded-lg border border-brand/25 bg-brand-soft/60 p-3.5">
                        <p className="text-[11px] font-medium uppercase tracking-wider text-brand">#1 process rule</p>
                        <p className="mt-1.5 text-sm font-medium">{insights.nextSessionPlan.ruleToFollow}</p>
                      </div>
                      <div className="rounded-lg border border-border bg-background/50 p-3.5">
                        <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Daily frequency cap</p>
                        <p className="mt-1.5 text-sm font-medium">{insights.nextSessionPlan.maxTradesSuggestion}</p>
                      </div>
                      <div className="rounded-lg border border-border bg-background/50 p-3.5">
                        <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Window to avoid</p>
                        <p className="mt-1.5 text-sm font-medium">
                          {insights.nextSessionPlan.avoidWindow || "No specific avoid window flagged"}
                        </p>
                      </div>
                    </div>
                  </PanelBody>
                </Panel>
              </BorderBeam>
            </motion.div>
          )}

          {/* Filter pills for the 5 audit cards */}
          <motion.div variants={item} className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <h2 className="text-sm font-semibold tracking-tight">Deep-dive audit</h2>
            <div className="flex flex-wrap gap-1.5">
              {([
                { id: "all", label: `All (${SECTIONS.length})` },
                { id: "negative", label: `Leaks (${toneCounts.negative})` },
                { id: "positive", label: `Strengths (${toneCounts.positive})` },
                { id: "neutral", label: `Mixed (${toneCounts.neutral})` },
              ] as { id: ToneFilter; label: string }[]).map(f => (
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
          </motion.div>

          {/* 5 Audit Cards */}
          {visibleSections.length === 0 ? (
            <Panel>
              <EmptyState icon={Info} title="No sections match this filter" description="Switch back to All to inspect every breakdown." className="py-10" />
            </Panel>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-6 lg:grid-cols-3">
              {visibleSections.map(sec => {
                const s = insights[sec.key]
                const tone = TONE[s.tone]
                return (
                  <motion.div key={sec.key} variants={item}>
                    <Panel className="flex h-full flex-col">
                      <PanelHeader
                        title={sec.title}
                        description={sec.description}
                        icon={sec.icon}
                        actions={
                          <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium", tone.chip)}>
                            <span className={cn("size-1.5 rounded-full", tone.dot)} />
                            {tone.label}
                          </span>
                        }
                      />
                      <PanelBody className="flex flex-1 flex-col">
                        {s.keyMetric && (
                          <span className="mb-2.5 inline-flex w-fit items-center rounded-md bg-secondary px-2 py-0.5 font-mono text-[11px] font-medium text-foreground">
                            {s.keyMetric}
                          </span>
                        )}
                        <p className="text-sm font-medium">{s.headline}</p>
                        <ul className="mt-3 space-y-2">
                          {s.points.map((p, i) => (
                            <li key={i} className="flex gap-2 text-sm text-muted-foreground">
                              <span className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground/60" />
                              <span>{p}</span>
                            </li>
                          ))}
                        </ul>
                        {s.action && (
                          <div className="mt-auto pt-4">
                            <div className="rounded-lg border border-border bg-background/50 px-3 py-2 text-xs">
                              <span className="font-semibold text-brand">Rule: </span>
                              <span className="text-muted-foreground">{s.action}</span>
                            </div>
                          </div>
                        )}
                        {sec.key === "discipline" && (
                          <p className="mt-3 flex items-start gap-1.5 text-[11px] text-muted-foreground/80">
                            <Info className="mt-px size-3.5 shrink-0" />
                            Approximate: matched by local trade calendar day.
                          </p>
                        )}
                      </PanelBody>
                    </Panel>
                  </motion.div>
                )
              })}
            </div>
          )}

          {/* Top 3 Recommendations */}
          <motion.div variants={item}>
            <Panel>
              <PanelHeader title="Top 3 priority actions" description="Highest impact changes first" icon={Target} />
              <PanelBody>
                <ol className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                  {insights.recommendations.map((r, i) => (
                    <li key={i} className="flex flex-col gap-2.5 rounded-lg border border-border bg-background/40 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-soft font-mono text-xs font-semibold text-brand">
                          {i + 1}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {r.metric && (
                            <span className="rounded-md bg-secondary px-2 py-0.5 text-[11px] text-muted-foreground">
                              {r.metric}
                            </span>
                          )}
                          {r.impact && (
                            <span
                              className={cn(
                                "rounded-md px-2 py-0.5 text-[11px] font-medium capitalize",
                                r.impact === "high" ? "bg-brand-soft text-brand" : "bg-secondary text-muted-foreground",
                              )}
                            >
                              {r.impact} impact
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{r.title}</p>
                        <p className="mt-1 text-sm text-muted-foreground">{r.detail}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </PanelBody>
            </Panel>
          </motion.div>

          <motion.p variants={item} className="text-xs text-muted-foreground">
            {data?.generatedAt && <>Generated {formatDistanceToNow(new Date(data.generatedAt), { addSuffix: true })} from {data.tradeCount} trades · </>}
            Only aggregated statistics (no notes or account details) are sent to Groq to write these insights. AI can be wrong; verify against your Analytics page.
          </motion.p>
        </motion.div>
      )}
    </Page>
  )
}

export default function InsightsPage() {
  return (
    <DashboardLayout>
      <InsightsInner />
    </DashboardLayout>
  )
}
