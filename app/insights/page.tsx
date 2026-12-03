"use client"

import React, { useCallback, useEffect, useState } from "react"
import { motion, useReducedMotion, type Variants } from "framer-motion"
import { useTheme } from "next-themes"
import { MetalFx } from "metal-fx"
import { ThinkingOrb } from "thinking-orbs"
import { formatDistanceToNow } from "date-fns"
import Link from "next/link"
import { DashboardLayout } from "@/components/dashboard/dashboard-layout"
import { Button } from "@/components/ui/button"
import { Page, PageHeader, Panel, PanelHeader, PanelBody, EmptyState } from "@/components/kit"
import { Sparkles, Target, AlertTriangle, AlertCircle, Trophy, Brain, ShieldCheck, Info, Settings, type IconComponent } from "@/components/icons"
import { AI_COOLDOWN_MS, AI_TRADE_LIMIT, type AiErrorCode, type InsightsResponse, type InsightSectionKey, type Insights } from "@/lib/ai-insights"
import { cn } from "@/lib/utils"

const SECTIONS: { key: InsightSectionKey; title: string; description: string; icon: IconComponent }[] = [
  { key: "performance", title: "Performance", description: "Session, direction, symbol, emotion", icon: Target },
  { key: "mistakes", title: "Mistakes", description: "What goes wrong, and when", icon: AlertTriangle },
  { key: "setups", title: "Strategies & setups", description: "Your best and worst edges", icon: Trophy },
  { key: "emotions", title: "Emotional patterns", description: "Feelings before and after vs. results", icon: Brain },
  { key: "discipline", title: "Discipline", description: "Rule-following vs. profitability", icon: ShieldCheck },
]

const TONE: Record<Insights["performance"]["tone"], { dot: string; label: string }> = {
  positive: { dot: "bg-profit", label: "Strength" },
  negative: { dot: "bg-loss", label: "Leak" },
  neutral: { dot: "bg-muted-foreground", label: "Mixed" },
}

type ApiResult = InsightsResponse & { error?: string; code?: AiErrorCode }

const SETTINGS_HREF = "/settings#ai-insights"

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

/** Small ring that fills as the cooldown runs out. */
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

function InsightsInner() {
  const reduceMotion = useReducedMotion()
  const [data, setData] = useState<InsightsResponse | null>(null)
  const [loadingSaved, setLoadingSaved] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState<{ message: string; code?: AiErrorCode } | null>(null)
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
  const hasKey = !!data?.hasApiKey
  const keyProblem = error?.code === "NO_API_KEY" || error?.code === "KEY_REJECTED"
  const settingsButton = (
    <Button variant="outline" asChild>
      <Link href={SETTINGS_HREF}>
        <Settings /> Open Settings
      </Link>
    </Button>
  )
  const buttonLabel = cooldown > 0 ? `Ready in ${cooldown}s` : insights ? "Regenerate" : "Generate insights"
  const button = (
    <MetalButton onClick={generate} disabled={generating || loadingSaved || cooldown > 0}>
      {cooldown > 0 && !generating ? <CooldownRing secondsLeft={cooldown} /> : <Sparkles className="size-4" />}
      <span className="tabular">{generating ? "Analysing…" : buttonLabel}</span>
    </MetalButton>
  )

  const container: Variants = {
    hidden: {},
    show: { transition: { staggerChildren: reduceMotion ? 0 : 0.07 } },
  }
  const item: Variants = reduceMotion
    ? { hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: 0.2 } } }
    : { hidden: { opacity: 0, y: 18 }, show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] } } }

  return (
    <Page>
      <PageHeader
        title="AI Insights"
        description={`An AI review of your last ${AI_TRADE_LIMIT} closed trades: patterns, leaks and what to work on next.`}
        actions={hasKey ? (insights || generating ? button : undefined) : insights ? settingsButton : undefined}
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
        <Panel>
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center" aria-live="polite">
            <ThinkingOrb state="solving" size={64} aria-label="Analysing your trades" />
            <p className="mt-5 text-sm font-medium">Analysing your trades…</p>
            <p className="mt-1 text-xs text-muted-foreground">Crunching your stats and looking for patterns. This usually takes a few seconds.</p>
          </div>
        </Panel>
      ) : loadingSaved ? (
        <Panel>
          <div className="flex justify-center py-16">
            <div className="size-8 animate-spin rounded-full border-2 border-brand/30 border-t-brand" />
          </div>
        </Panel>
      ) : !insights && !hasKey ? (
        <Panel>
          <EmptyState
            icon={Sparkles}
            title="Add your Groq API key in Settings to unlock AI insights"
            description="YAFI uses your own free Groq key, so you control it and its limits. It takes about a minute: create a key at console.groq.com, then paste it into Settings → AI Insights."
            action={settingsButton}
            className="py-16"
          />
        </Panel>
      ) : !insights ? (
        <Panel>
          <EmptyState
            icon={Sparkles}
            title="Get an AI review of your trading"
            description="We calculate your statistics and an AI coach turns them into patterns, leaks and three concrete things to work on. You need at least 5 closed trades."
            action={button}
            className="py-16"
          />
        </Panel>
      ) : (
        <motion.div key={data?.generatedAt ?? "insights"} variants={container} initial="hidden" animate="show" className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-6 lg:grid-cols-3">
          <motion.div variants={item} className="md:col-span-2 lg:col-span-3">
            <Panel className="border-brand/25 bg-brand-soft">
              <PanelBody className="flex gap-3">
                <Sparkles className="mt-0.5 size-5 shrink-0 text-brand" />
                <p className="text-sm leading-relaxed md:text-[15px]">{insights.summary}</p>
              </PanelBody>
            </Panel>
          </motion.div>

          {SECTIONS.map(sec => {
            const s = insights[sec.key]
            const tone = TONE[s.tone]
            return (
              <motion.div key={sec.key} variants={item}>
                <Panel className="h-full">
                  <PanelHeader
                    title={sec.title}
                    description={sec.description}
                    icon={sec.icon}
                    actions={
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                        <span className={cn("size-1.5 rounded-full", tone.dot)} />
                        {tone.label}
                      </span>
                    }
                  />
                  <PanelBody>
                    <p className="text-sm font-medium">{s.headline}</p>
                    <ul className="mt-3 space-y-2">
                      {s.points.map((p, i) => (
                        <li key={i} className="flex gap-2 text-sm text-muted-foreground">
                          <span className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground/60" />
                          <span>{p}</span>
                        </li>
                      ))}
                    </ul>
                    {sec.key === "discipline" && (
                      <p className="mt-4 flex items-start gap-1.5 text-xs text-muted-foreground/80">
                        <Info className="mt-px size-3.5 shrink-0" />
                        Approximate: based on trade date, may vary by timezone.
                      </p>
                    )}
                  </PanelBody>
                </Panel>
              </motion.div>
            )
          })}

          <motion.div variants={item} className="md:col-span-2 lg:col-span-3">
            <Panel>
              <PanelHeader title="Top 3 recommendations" description="Most impactful first" icon={Target} />
              <PanelBody>
                <ol className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                  {insights.recommendations.map((r, i) => (
                    <li key={i} className="flex gap-3 rounded-lg border border-border bg-background/40 p-4">
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-soft font-mono text-xs font-semibold text-brand">{i + 1}</span>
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

          <motion.p variants={item} className="text-xs text-muted-foreground md:col-span-2 lg:col-span-3">
            {data?.generatedAt && <>Generated {formatDistanceToNow(new Date(data.generatedAt), { addSuffix: true })} from {data.tradeCount} trades · </>}
            Only aggregated statistics (no notes or account details) are sent to Groq to write these insights. AI can be wrong; check it against your own analytics.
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
