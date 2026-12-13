"use client"

// EvilCharts-inspired animated Recharts components styled for YAFI:
// 1) Clipped / hover-scrub Area Chart (Equity curve)
// 2) Diagonal-hatched Bar Chart (Daily / trade P&L)
// 3) Rounded Donut Ring (Win / Loss / Breakeven split)
// 4) Glowing Radar Chart (5-axis Trading Edge Profile)
import React, { useId, useMemo, useRef, useState } from "react"
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart,
  PolarAngleAxis, PolarGrid, Radar, RadarChart, ReferenceLine, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from "recharts"
import { useDashboard } from "@/context/dashboard-context"
import { calculateMetrics, calcResult, isClosedTrade } from "@/lib/trading-metrics"
import { formatMoney } from "@/components/kit"
import { cn } from "@/lib/utils"

const AXIS_STYLE = { stroke: "var(--muted-foreground)", fontSize: 10, tickLine: false, axisLine: false }

type EquityPoint = {
  idx: number
  tradeNum: number
  label: string
  balance: number
  pnl: number
  symbol: string
  date: string
}

export function EvilClippedEquityChart({
  height = 270,
  range = "all",
}: {
  height?: number
  range?: "10" | "30" | "90" | "all"
}) {
  const uid = useId().replace(/:/g, "")
  const { trades, performanceMetrics } = useDashboard()
  const startingBalance = performanceMetrics.totalDeposit || 0
  const wrapRef = useRef<HTMLDivElement>(null)
  const [hoverX, setHoverX] = useState<number | null>(null)
  const [hoverPoint, setHoverPoint] = useState<EquityPoint | null>(null)

  const { data, isProfit } = useMemo(() => {
    const closed = [...trades]
      .filter(isClosedTrade)
      .sort((a, b) => new Date(a.entryTime).getTime() - new Date(b.entryTime).getTime())

    let running = startingBalance
    const full: EquityPoint[] = [
      { idx: 0, tradeNum: 0, label: "Start", balance: startingBalance, pnl: 0, symbol: "Starting balance", date: "" },
      ...closed.map((t, i) => {
        running += t.profitLoss || 0
        return {
          idx: i + 1,
          tradeNum: i + 1,
          label: `#${i + 1}`,
          balance: running,
          pnl: t.profitLoss || 0,
          symbol: t.symbol || "Trade",
          date: new Date(t.entryTime).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
        }
      }),
    ]

    const limit = range === "10" ? 10 : range === "30" ? 30 : range === "90" ? 90 : Infinity
    const sliced = limit === Infinity || full.length <= limit + 1 ? full : full.slice(full.length - (limit + 1))
    const reindexed = sliced.map((p, i) => ({ ...p, idx: i }))
    const firstBal = reindexed[0]?.balance ?? startingBalance
    const lastBal = reindexed[reindexed.length - 1]?.balance ?? startingBalance
    return { data: reindexed, isProfit: lastBal >= firstBal }
  }, [trades, startingBalance, range])

  const stroke = isProfit ? "var(--brand)" : "var(--loss)"
  const active = hoverPoint ?? data[data.length - 1]
  const widthPx = wrapRef.current?.clientWidth ?? 1200
  const clipWidth = hoverX != null ? Math.max(0, hoverX) : widthPx

  return (
    <div className="space-y-2">
      {/* Live scrubbed readout strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className={cn("size-2 rounded-full", isProfit ? "bg-brand" : "bg-loss")} />
          <span className="font-medium">
            {active?.tradeNum === 0 ? "Starting balance" : `Trade #${active?.tradeNum} · ${active?.symbol}`}
          </span>
          {active?.date && <span className="text-muted-foreground">{active.date}</span>}
        </div>
        <div className="flex items-center gap-3 font-mono tabular">
          {active && active.tradeNum !== 0 && (
            <span className={active.pnl >= 0 ? "text-profit" : "text-loss"}>
              {formatMoney(active.pnl, { sign: true })}
            </span>
          )}
          <span className="font-semibold text-foreground">{formatMoney(active?.balance ?? startingBalance)}</span>
        </div>
      </div>

      <div ref={wrapRef} className="w-full" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={data}
            margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
            onMouseMove={(state: any) => {
              const x = state?.activeCoordinate?.x
              const payload = state?.activePayload?.[0]?.payload as EquityPoint | undefined
              if (typeof x === "number") setHoverX(x)
              if (payload) setHoverPoint(payload)
            }}
            onMouseLeave={() => {
              setHoverX(null)
              setHoverPoint(null)
            }}
          >
            <defs>
              <linearGradient id={`evil-eq-grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={stroke} stopOpacity={0.34} />
                <stop offset="100%" stopColor={stroke} stopOpacity={0.02} />
              </linearGradient>
              <clipPath id={`evil-eq-clip-${uid}`}>
                <rect x={0} y={0} width={clipWidth} height={height + 40} />
              </clipPath>
            </defs>

            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
            <XAxis dataKey="label" {...AXIS_STYLE} minTickGap={24} />
            <YAxis {...AXIS_STYLE} width={58} domain={["auto", "auto"]} tickFormatter={(v: number) => `$${Math.round(v).toLocaleString()}`} />

            {/* Muted full-range ghost line behind the clipped active area */}
            <Area
              type="monotone"
              dataKey="balance"
              stroke={stroke}
              strokeOpacity={0.22}
              strokeDasharray="4 4"
              strokeWidth={1.5}
              fill="none"
              isAnimationActive={false}
              dot={false}
              activeDot={false}
            />

            {/* Clipped vibrant area up to cursor */}
            <Area
              type="monotone"
              dataKey="balance"
              stroke={stroke}
              strokeWidth={2.25}
              fill={`url(#evil-eq-grad-${uid})`}
              clipPath={`url(#evil-eq-clip-${uid})`}
              dot={false}
              activeDot={{ r: 5, stroke: stroke, strokeWidth: 2, fill: "var(--card)" }}
            />

            <Tooltip
              cursor={{ stroke, strokeWidth: 1, strokeDasharray: "3 3", strokeOpacity: 0.65 }}
              content={() => null}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

export function EvilHatchedPnlBarChart({ height = 220 }: { height?: number }) {
  const uid = useId().replace(/:/g, "")
  const { trades } = useDashboard()
  const [activeIdx, setActiveIdx] = useState<number | null>(null)

  const bars = useMemo(() => {
    const closed = [...trades]
      .filter(isClosedTrade)
      .sort((a, b) => new Date(a.exitTime || a.entryTime).getTime() - new Date(b.exitTime || b.entryTime).getTime())

    // Group by local day; if fewer than 4 active days, fall back to individual trades so chart stays informative.
    const dayMap = new Map<string, { label: string; pnl: number; count: number; wins: number }>()
    for (const t of closed) {
      const d = new Date(t.exitTime || t.entryTime)
      const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
      const label = d.toLocaleDateString(undefined, { month: "short", day: "numeric" })
      const cur = dayMap.get(key) ?? { label, pnl: 0, count: 0, wins: 0 }
      cur.pnl += t.profitLoss || 0
      cur.count++
      if (calcResult(t) === "win") cur.wins++
      dayMap.set(key, cur)
    }

    if (dayMap.size >= 4) {
      return [...dayMap.values()].slice(-14)
    }
    return closed.slice(-14).map((t, i) => ({
      label: t.symbol || `#${i + 1}`,
      pnl: t.profitLoss || 0,
      count: 1,
      wins: calcResult(t) === "win" ? 1 : 0,
    }))
  }, [trades])

  if (!bars.length) {
    return (
      <div className="flex items-center justify-center text-xs text-muted-foreground" style={{ height }}>
        No closed trades yet
      </div>
    )
  }

  return (
    <div className="w-full" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={bars}
          margin={{ top: 8, right: 6, left: 0, bottom: 0 }}
          onMouseLeave={() => setActiveIdx(null)}
        >
          <defs>
            <pattern id={`evil-hatch-profit-${uid}`} width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
              <rect width="6" height="6" fill="var(--profit)" fillOpacity={0.18} />
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--profit)" strokeWidth="2.4" strokeOpacity={0.85} />
            </pattern>
            <pattern id={`evil-hatch-loss-${uid}`} width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
              <rect width="6" height="6" fill="var(--loss)" fillOpacity={0.18} />
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--loss)" strokeWidth="2.4" strokeOpacity={0.85} />
            </pattern>
          </defs>

          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
          <ReferenceLine y={0} stroke="var(--border)" />
          <XAxis dataKey="label" {...AXIS_STYLE} minTickGap={12} />
          <YAxis {...AXIS_STYLE} width={44} tickFormatter={(v: number) => `$${Math.round(v)}`} />
          <Tooltip
            cursor={{ fill: "var(--accent)", fillOpacity: 0.35 }}
            content={({ active, payload }: any) => {
              if (!active || !payload?.length) return null
              const d = payload[0].payload
              return (
                <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-xl">
                  <p className="font-medium">{d.label}</p>
                  <p className={cn("mt-0.5 font-mono font-semibold tabular", d.pnl >= 0 ? "text-profit" : "text-loss")}>
                    {formatMoney(d.pnl, { sign: true })}
                  </p>
                  <p className="text-muted-foreground">{d.wins}/{d.count} wins</p>
                </div>
              )
            }}
          />
          <Bar
            dataKey="pnl"
            radius={[5, 5, 5, 5]}
            onMouseEnter={(_, idx) => setActiveIdx(idx)}
          >
            {bars.map((b, i) => {
              const dimmed = activeIdx !== null && activeIdx !== i
              return (
                <Cell
                  key={i}
                  fill={b.pnl >= 0 ? `url(#evil-hatch-profit-${uid})` : `url(#evil-hatch-loss-${uid})`}
                  stroke={b.pnl >= 0 ? "var(--profit)" : "var(--loss)"}
                  strokeWidth={activeIdx === i ? 1.5 : 0.75}
                  fillOpacity={dimmed ? 0.35 : 1}
                />
              )
            })}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

export function EvilOutcomeDonutChart({ height = 220 }: { height?: number }) {
  const { trades } = useDashboard()
  const { wins, losses, breakevens, winRate } = useMemo(() => {
    const closed = trades.filter(isClosedTrade)
    const m = calculateMetrics(closed as any)
    return {
      wins: m.wins,
      losses: m.losses,
      breakevens: m.breakevens,
      winRate: m.winRateExcludingBreakevens,
    }
  }, [trades])

  const total = wins + losses + breakevens
  const slices = [
    { name: "Wins", value: wins, color: "var(--profit)" },
    { name: "Losses", value: losses, color: "var(--loss)" },
    ...(breakevens > 0 ? [{ name: "Breakeven", value: breakevens, color: "var(--warning)" }] : []),
  ].filter(s => s.value > 0)

  if (!total) {
    return (
      <div className="flex items-center justify-center text-xs text-muted-foreground" style={{ height }}>
        No closed trades yet
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center justify-between gap-2" style={{ height }}>
      <div className="relative h-[170px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={slices}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              innerRadius={50}
              outerRadius={72}
              paddingAngle={slices.length > 1 ? 4 : 0}
              cornerRadius={6}
              stroke="none"
            >
              {slices.map((s, i) => (
                <Cell key={i} fill={s.color} />
              ))}
            </Pie>
            <Tooltip
              content={({ active, payload }: any) => {
                if (!active || !payload?.length) return null
                const s = payload[0].payload
                return (
                  <div className="rounded-lg border border-border bg-popover px-3 py-1.5 text-xs shadow-xl">
                    <span className="font-medium">{s.name}: </span>
                    <span className="font-mono tabular">{s.value} ({((s.value / total) * 100).toFixed(0)}%)</span>
                  </div>
                )
              }}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-mono text-xl font-bold tabular">{winRate.toFixed(0)}%</span>
          <span className="text-[11px] text-muted-foreground">Win rate</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3 text-xs">
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <span className="size-2 rounded-full bg-profit" /> Wins <span className="font-mono font-medium text-foreground tabular">{wins}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <span className="size-2 rounded-full bg-loss" /> Losses <span className="font-mono font-medium text-foreground tabular">{losses}</span>
        </span>
        {breakevens > 0 && (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <span className="size-2 rounded-full bg-warning" /> BE <span className="font-mono font-medium text-foreground tabular">{breakevens}</span>
          </span>
        )}
      </div>
    </div>
  )
}

export function EvilEdgeRadarChart({ height = 220 }: { height?: number }) {
  const uid = useId().replace(/:/g, "")
  const { trades, performanceMetrics } = useDashboard()

  const profile = useMemo(() => {
    const closed = trades.filter(isClosedTrade)
    if (!closed.length) return []
    const m = calculateMetrics(closed as any, performanceMetrics.totalDeposit)

    const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v)))
    const wrScore = clamp(m.winRateExcludingBreakevens)
    const payoff = m.averageLoser > 0 ? m.averageWinner / m.averageLoser : m.averageWinner > 0 ? 2 : 0
    const payoffScore = clamp((payoff / 2.5) * 100)
    const pfVal = Number.isFinite(m.profitFactor) ? m.profitFactor : m.wins > 0 ? 2.5 : 0
    const pfScore = clamp((pfVal / 2.5) * 100)
    const cleanTrades = closed.filter(t => !(t.mistakeTags?.length || t.mistakes?.length)).length
    const disciplineScore = clamp((cleanTrades / closed.length) * 100)
    const slTrades = closed.filter(t => Number(t.stopLoss) > 0).length
    const riskScore = clamp((slTrades / closed.length) * 100)

    return [
      { axis: "Win Rate", score: wrScore },
      { axis: "Payoff", score: payoffScore },
      { axis: "Profit Factor", score: pfScore },
      { axis: "Discipline", score: disciplineScore },
      { axis: "SL Risk", score: riskScore },
    ]
  }, [trades, performanceMetrics.totalDeposit])

  if (!profile.length) {
    return (
      <div className="flex items-center justify-center text-xs text-muted-foreground" style={{ height }}>
        No closed trades yet
      </div>
    )
  }

  return (
    <div className="w-full" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart data={profile} cx="50%" cy="50%" outerRadius="72%">
          <defs>
            <filter id={`evil-radar-glow-${uid}`} x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="3.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <PolarGrid stroke="var(--border)" strokeDasharray="3 3" />
          <PolarAngleAxis dataKey="axis" tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} />
          <Radar
            name="Edge"
            dataKey="score"
            stroke="var(--brand)"
            strokeWidth={2}
            fill="var(--brand)"
            fillOpacity={0.22}
            filter={`url(#evil-radar-glow-${uid})`}
          />
          <Tooltip
            content={({ active, payload }: any) => {
              if (!active || !payload?.length) return null
              const d = payload[0].payload
              return (
                <div className="rounded-lg border border-border bg-popover px-3 py-1.5 text-xs shadow-xl">
                  <span className="font-medium">{d.axis}: </span>
                  <span className="font-mono font-semibold text-brand tabular">{d.score}/100</span>
                </div>
              )
            }}
          />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  )
}
