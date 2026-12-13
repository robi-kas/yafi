"use client"

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import dynamic from "next/dynamic"
import Link from "next/link"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { ThinkingOrb } from "thinking-orbs"
import { DashboardLayout } from "@/components/dashboard/dashboard-layout"
import { useDashboard } from "@/context/dashboard-context"
import { Page, PageHeader, Panel, PanelBody, PanelHeader, EmptyState, formatMoney } from "@/components/kit"
import { Button } from "@/components/ui/button"
import { CandlestickChart, Settings, AlertCircle, CheckCircle2, Loader2, Save, Trash2, History } from "@/components/icons"
import { SetupForm, type SavedSetup } from "@/components/backtest/setup-form"
import { BacktestResults } from "@/components/backtest/results"
import { BacktestConfigSchema, defaultConfig, type BacktestConfig } from "@/lib/backtest/config"
import type { BacktestResultPayload } from "@/lib/backtest/stats"
import { cleanTicker } from "@/lib/market-data/symbols"
import { SymbolLogo } from "@/components/symbol-logo"
import { cn } from "@/lib/utils"

// lightweight-charts needs the browser.
const PriceChart = dynamic(() => import("@/components/backtest/price-chart"), {
  ssr: false,
  loading: () => <div className="h-[300px] animate-pulse rounded-xl border border-border bg-card md:h-[460px]" />,
})

type Step = "fetching" | "running" | "stats"
const STEPS: { id: Step; label: string }[] = [
  { id: "fetching", label: "Fetching data" },
  { id: "running", label: "Running engine" },
  { id: "stats", label: "Calculating stats" },
]

interface SavedResult {
  id: string
  setupId: string | null
  setupName: string | null
  summary: { symbol: string; timeframe: string; range: { from: string; to: string }; config: { name?: string } }
  tradeCount: number
  winRate: number
  profitFactor: number | null
  netPnl: number
  maxDrawdown: number
  sharpeRatio: number | null
  createdAt: string
}

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`)
  return body as T
}

function RunProgress({ step, detail }: { step: Step; detail: string | null }) {
  const idx = STEPS.findIndex(s => s.id === step)
  return (
    <Panel>
      <div className="flex flex-col items-center gap-5 px-6 py-10 sm:flex-row sm:justify-center sm:gap-10" aria-live="polite">
        <ThinkingOrb state={step === "fetching" ? "searching" : step === "running" ? "working" : "solving"} size={64} aria-label="Running backtest" />
        <ol className="space-y-2.5">
          {STEPS.map((s, i) => (
            <li key={s.id} className={cn("flex items-center gap-2.5 text-sm", i > idx && "text-muted-foreground/60")}>
              {i < idx ? <CheckCircle2 className="size-4 text-profit" /> : i === idx ? <Loader2 className="size-4 animate-spin text-brand" /> : <span className="size-4 rounded-full border border-border" />}
              {s.label}{i === idx ? "…" : ""}
            </li>
          ))}
          {detail && <li className="pl-6 text-xs text-muted-foreground">{detail}</li>}
        </ol>
      </div>
    </Panel>
  )
}

function BacktestInner() {
  const { trades, accounts, addNotification } = useDashboard()
  const reduceMotion = useReducedMotion()
  const [hasKey, setHasKey] = useState<boolean | null>(null)
  const [config, setConfig] = useState<BacktestConfig>(() => defaultConfig())
  const [balanceTouched, setBalanceTouched] = useState(false)
  const [setups, setSetups] = useState<SavedSetup[]>([])
  const [savingSetup, setSavingSetup] = useState(false)
  const [step, setStep] = useState<Step | null>(null)
  const [detail, setDetail] = useState<string | null>(null)
  const [error, setError] = useState<{ message: string; code?: string } | null>(null)
  const [result, setResult] = useState<BacktestResultPayload | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [history, setHistory] = useState<SavedResult[]>([])
  const [savingResult, setSavingResult] = useState(false)
  const chartRef = useRef<HTMLDivElement>(null)

  // Most traded symbols first in the picker.
  const symbols = useMemo(() => {
    const counts = new Map<string, number>()
    for (const t of trades) if (t.symbol) counts.set(cleanTicker(t.symbol), (counts.get(cleanTicker(t.symbol)) ?? 0) + 1)
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([s]) => s)
  }, [trades])

  // Defaults from the user's data: top symbol and first account balance.
  useEffect(() => {
    if (balanceTouched) return
    const bal = accounts[0]?.balance
    setConfig(c => ({ ...c, ...(bal && bal > 0 ? { startingBalance: Math.round(bal * 100) / 100 } : {}), ...(symbols[0] && c.symbol === "EURUSD" ? { symbol: symbols[0] } : {}) }))
  }, [accounts, symbols, balanceTouched])

  const loadHistory = useCallback(() => {
    fetch("/api/backtest/results").then(r => json<SavedResult[]>(r)).then(setHistory).catch(() => {})
  }, [])

  useEffect(() => {
    fetch("/api/market-data/key").then(r => json<any>(r)).then(s => setHasKey(!!(s.twelvedata?.configured || s.alphavantage?.configured))).catch(() => setHasKey(false))
    fetch("/api/backtest/setups").then(r => json<SavedSetup[]>(r)).then(setSetups).catch(() => {})
    loadHistory()
  }, [loadHistory])

  const onChange = (c: BacktestConfig) => {
    if (c.startingBalance !== config.startingBalance) setBalanceTouched(true)
    setConfig(c)
  }

  const run = async () => {
    const parsed = BacktestConfigSchema.safeParse(config)
    if (!parsed.success) {
      const i = parsed.error.issues[0]
      setError({ message: `Check “${String(i.path[0] ?? "the form")}”: ${i.message === "Expected number, received nan" ? "enter a number" : i.message}` })
      return
    }
    setError(null)
    setResult(null)
    setSelectedId(null)
    setStep("fetching")
    setDetail(null)
    try {
      const res = await fetch("/api/backtest/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config: parsed.data }) })
      if (res.status === 401) { window.location.assign("/login"); return }
      if (!res.body) throw new Error("No response from the server.")
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buf = ""
      let done = false
      while (!done) {
        const chunk = await reader.read()
        done = chunk.done
        buf += decoder.decode(chunk.value ?? new Uint8Array(), { stream: !done })
        let nl: number
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim()
          buf = buf.slice(nl + 1)
          if (!line) continue
          const msg = JSON.parse(line)
          if (msg.type === "step") {
            setStep(msg.step)
            if (msg.step === "running") setDetail(`${Number(msg.candles).toLocaleString()} candles`)
            if (msg.step === "stats") setDetail(`${Number(msg.trades).toLocaleString()} trades simulated`)
          } else if (msg.type === "result") {
            setResult(msg.result)
          } else if (msg.type === "error") {
            setError({ message: msg.message, code: msg.code })
          }
        }
      }
    } catch (err: any) {
      setError({ message: err?.message || "Couldn’t reach the server." })
    } finally {
      setStep(null)
    }
  }

  const saveSetup = async () => {
    setSavingSetup(true)
    try {
      const saved = await json<SavedSetup>(await fetch("/api/backtest/setups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config }) }))
      setSetups(list => [saved, ...list.filter(s => s.id !== saved.id)])
      addNotification({ title: "Setup saved", message: `“${saved.name}” is in Load setup.`, type: "success" })
    } catch (err: any) {
      addNotification({ title: "Setup not saved", message: err.message, type: "error" })
    } finally {
      setSavingSetup(false)
    }
  }

  const loadSetup = (s: SavedSetup) => {
    const parsed = BacktestConfigSchema.safeParse(s.config)
    if (!parsed.success) return addNotification({ title: "Couldn’t load setup", message: "It was saved by an older version.", type: "error" })
    setConfig(parsed.data)
    setBalanceTouched(true)
  }

  const saveResult = async () => {
    if (!result) return
    setSavingResult(true)
    try {
      const setupId = setups.find(s => s.name === result.config.name.trim())?.id ?? null
      const stats = Object.fromEntries(Object.entries(result.stats).map(([k, v]) => [k, typeof v === "number" && Number.isFinite(v) ? v : null]))
      await json(await fetch("/api/backtest/results", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ setupId, summary: { symbol: result.symbol.key, timeframe: result.config.timeframe, range: result.range, stats, config: result.config } }),
      }))
      loadHistory()
      addNotification({ title: "Result saved", message: "It’s in your backtest history below.", type: "success" })
    } catch (err: any) {
      addNotification({ title: "Result not saved", message: err.message, type: "error" })
    } finally {
      setSavingResult(false)
    }
  }

  const deleteResult = async (id: string) => {
    await fetch(`/api/backtest/results?id=${id}`, { method: "DELETE" })
    setHistory(h => h.filter(x => x.id !== id))
  }

  const selectTrade = (id: number) => {
    setSelectedId(id)
    chartRef.current?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" })
  }

  if (hasKey === false) {
    return (
      <Page>
        <PageHeader title="Backtest" description="Test a strategy on real historical prices before risking money on it." />
        <Panel>
          <EmptyState
            icon={CandlestickChart}
            title="Add your Alpha Vantage key in Settings to unlock backtesting"
            description="Backtests run on real historical candles fetched with your own free key. Twelve Data's free key also works and includes intraday timeframes (M15–H4); Alpha Vantage's free key covers daily candles."
            action={<Button asChild><Link href="/settings#market-data"><Settings /> Open Settings</Link></Button>}
            className="py-16"
          />
        </Panel>
      </Page>
    )
  }

  const running = step !== null

  return (
    <Page className="max-w-[1600px]">
      <PageHeader
        title="Backtest"
        description="Test a strategy on real historical prices, then compare it with how you actually trade."
        actions={result && (
          <Button variant="outline" onClick={saveResult} disabled={savingResult}>
            {savingResult ? <Loader2 className="animate-spin" /> : <Save />} Save results
          </Button>
        )}
      />

      <div className="grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)] lg:gap-6">
        <aside className="lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:self-start lg:overflow-y-auto lg:pr-1">
          <SetupForm
            value={config}
            onChange={onChange}
            symbols={symbols}
            running={running}
            onRun={run}
            setups={setups}
            onLoadSetup={loadSetup}
            onSaveSetup={saveSetup}
            savingSetup={savingSetup}
          />
        </aside>

        <section className="min-w-0 space-y-4">
          {error && (
            <div role="alert" className="flex items-start gap-3 rounded-xl border border-loss/25 bg-loss/5 p-4">
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-loss" />
              <div className="text-sm">
                <p>{error.message}</p>
                {(error.code === "KEY_INVALID" || error.code === "PREMIUM_ONLY" || error.code === "UNSUPPORTED") && (
                  <Link href="/settings#market-data" className="mt-1 inline-block font-medium text-brand underline-offset-2 hover:underline">Go to Settings → Market Data</Link>
                )}
              </div>
            </div>
          )}

          <AnimatePresence mode="wait">
            {running ? (
              <motion.div key="progress" initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <RunProgress step={step!} detail={detail} />
              </motion.div>
            ) : result ? (
              <motion.div key={result.range.from + result.trades.length} initial={reduceMotion ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
                {result.symbol.proxyNote && <p className="text-xs text-muted-foreground">{result.symbol.proxyNote}</p>}
                <div ref={chartRef} className="scroll-mt-20">
                  <PriceChart
                    candles={result.candles}
                    trades={result.trades}
                    baseTimeframe={result.config.timeframe}
                    symbol={result.symbol.key}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                  />
                </div>
                <BacktestResults result={result} selectedId={selectedId} onSelectTrade={selectTrade} />
              </motion.div>
            ) : hasKey !== null ? (
              <motion.div key="empty" initial={false} animate={{ opacity: 1 }}>
                <Panel>
                  <EmptyState
                    icon={CandlestickChart}
                    title="Set up a strategy and run your first backtest"
                    description="Pick a symbol, timeframe and rules on the left. Results appear here with a candlestick chart of every simulated trade, five analysis tabs and a comparison with your real trades."
                    className="py-16"
                  />
                </Panel>
              </motion.div>
            ) : null}
          </AnimatePresence>

          {history.length > 0 && (
            <Panel>
              <PanelHeader title="Backtest history" description="Saved results, newest first" icon={History} />
              <PanelBody className="overflow-x-auto p-0 pb-2">
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="text-xs text-muted-foreground">
                    <tr>{["Saved", "Setup", "Market", "Trades", "Win rate", "PF", "Net P&L", "Max DD", "Sharpe", ""].map((h, i) => <th key={i} className={cn("px-4 py-2 font-medium", i > 2 ? "text-right" : "text-left")}>{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {history.map(h => (
                      <tr key={h.id} className="border-t border-border">
                        <td className="px-4 py-2 whitespace-nowrap text-muted-foreground">{new Date(h.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</td>
                        <td className="px-4 py-2">{h.setupName ?? h.summary.config?.name ?? "Untitled"}</td>
                        <td className="px-4 py-2 font-mono text-xs">
                          <span className="inline-flex items-center gap-2">
                            <SymbolLogo symbol={h.summary.symbol} size="xs" />
                            <span>{h.summary.symbol} · {h.summary.timeframe}</span>
                          </span>
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular">{h.tradeCount}</td>
                        <td className="px-4 py-2 text-right font-mono tabular">{h.winRate.toFixed(1)}%</td>
                        <td className="px-4 py-2 text-right font-mono tabular">{h.profitFactor == null ? "∞" : h.profitFactor.toFixed(2)}</td>
                        <td className={cn("px-4 py-2 text-right font-mono tabular", h.netPnl > 0 ? "text-profit" : h.netPnl < 0 ? "text-loss" : "")}>{formatMoney(h.netPnl, { sign: true })}</td>
                        <td className="px-4 py-2 text-right font-mono tabular">{h.maxDrawdown.toFixed(1)}%</td>
                        <td className="px-4 py-2 text-right font-mono tabular">{h.sharpeRatio == null ? "—" : h.sharpeRatio.toFixed(2)}</td>
                        <td className="px-2 py-2 text-right">
                          <button onClick={() => deleteResult(h.id)} className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-loss" aria-label="Delete saved result"><Trash2 className="size-4" /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </PanelBody>
            </Panel>
          )}
        </section>
      </div>
    </Page>
  )
}

export default function BacktestPage() {
  return (
    <DashboardLayout>
      <BacktestInner />
    </DashboardLayout>
  )
}
