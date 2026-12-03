// Turns simulated trades into the numbers and series the results panel shows.
// Win rate, profit factor, drawdown, expectancy and Sharpe come from the same
// helpers the journal uses, so backtest and real stats are directly comparable.
import { calculateMetrics } from "@/lib/trading-metrics"
import { getSharpeRatio } from "@/lib/analytics"
import type { BacktestConfig } from "./config"
import { runBacktest, utcDay, type Candle, type SimTrade } from "./engine"
import type { SymbolSpec } from "@/lib/market-data/symbols"

/** Shape the shared metric helpers expect. */
export function asJournalTrades(trades: SimTrade[]) {
  return trades.map(t => ({
    id: String(t.id),
    profitLoss: t.pnl,
    entryTime: new Date(t.entryTime * 1000).toISOString(),
    exitTime: new Date(t.exitTime * 1000).toISOString(),
    exitPrice: t.exit,
    tradeStatus: "closed",
    rrAchieved: t.r,
  }))
}

export interface BacktestStats {
  totalTrades: number
  wins: number
  losses: number
  breakevens: number
  winRate: number
  profitFactor: number | null // null = no losing trades
  netPnl: number
  netPnlPct: number
  maxDrawdown: number
  maxDrawdownPct: number
  sharpe: number | null
  avgR: number
  expectancy: number
  maxWinStreak: number
  maxLossStreak: number
  endingBalance: number
}

export function computeStats(trades: SimTrade[], startingBalance: number): BacktestStats {
  const m = calculateMetrics(asJournalTrades(trades) as any, startingBalance)
  let win = 0, loss = 0, maxWin = 0, maxLoss = 0
  for (const t of trades) {
    if (t.pnl > 0) { win++; loss = 0 } else if (t.pnl < 0) { loss++; win = 0 } else { win = 0; loss = 0 }
    maxWin = Math.max(maxWin, win)
    maxLoss = Math.max(maxLoss, loss)
  }
  const net = trades.reduce((s, t) => s + t.pnl, 0)
  return {
    totalTrades: trades.length,
    wins: m.wins,
    losses: m.losses,
    breakevens: m.breakevens,
    winRate: m.winRateExcludingBreakevens,
    profitFactor: Number.isFinite(m.profitFactor) ? m.profitFactor : trades.length ? null : 0,
    netPnl: net,
    netPnlPct: startingBalance > 0 ? (net / startingBalance) * 100 : 0,
    maxDrawdown: m.maxDrawdown,
    maxDrawdownPct: m.maxDrawdownPct,
    sharpe: getSharpeRatio(asJournalTrades(trades) as any, startingBalance),
    avgR: trades.length ? trades.reduce((s, t) => s + t.r, 0) / trades.length : 0,
    expectancy: m.expectancyPerClosed,
    maxWinStreak: maxWin,
    maxLossStreak: maxLoss,
    endingBalance: startingBalance + net,
  }
}

export interface EquityPoint {
  day: string // YYYY-MM-DD (UTC)
  balance: number
  /** Buy-and-hold of the same starting balance. */
  benchmark: number
  drawdownPct: number
}

/** One point per trading day: balance after that day's closed trades, plus buy & hold. */
export function equityCurve(trades: SimTrade[], candles: Candle[], startingBalance: number, startTime: number): EquityPoint[] {
  const inRange = candles.filter(c => c.time >= startTime)
  if (!inRange.length) return []
  const firstClose = inRange[0].open || inRange[0].close
  const dayClose = new Map<string, number>()
  for (const c of inRange) dayClose.set(utcDay(c.time), c.close)

  const pnlByDay = new Map<string, number>()
  for (const t of trades) pnlByDay.set(utcDay(t.exitTime), (pnlByDay.get(utcDay(t.exitTime)) ?? 0) + t.pnl)

  let balance = startingBalance
  let peak = startingBalance
  return [...dayClose].map(([day, close]) => {
    balance += pnlByDay.get(day) ?? 0
    peak = Math.max(peak, balance)
    return {
      day,
      balance,
      benchmark: startingBalance * (close / firstClose),
      drawdownPct: peak > 0 ? ((peak - balance) / peak) * 100 : 0,
    }
  })
}

export interface Breakdown {
  key: string
  trades: number
  wins: number
  losses: number
  winRate: number
  netPnl: number
}

function breakdown(trades: SimTrade[], keyOf: (t: SimTrade) => string, order?: string[]): Breakdown[] {
  const map = new Map<string, SimTrade[]>()
  for (const t of trades) {
    const k = keyOf(t)
    if (!map.has(k)) map.set(k, [])
    map.get(k)!.push(t)
  }
  const rows = [...map].map(([key, ts]) => {
    const wins = ts.filter(t => t.pnl > 0).length
    const losses = ts.filter(t => t.pnl < 0).length
    return { key, trades: ts.length, wins, losses, winRate: wins + losses ? Math.round((wins / (wins + losses)) * 1000) / 10 : 0, netPnl: ts.reduce((s, t) => s + t.pnl, 0) }
  })
  if (order) return rows.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
  return rows.sort((a, b) => a.key.localeCompare(b.key))
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const SESSIONS = ["Asia", "London", "London/New York Overlap", "New York", "After Hours"]

export function breakdowns(trades: SimTrade[]) {
  return {
    weekday: breakdown(trades, t => DAYS[t.weekday - 1], DAYS),
    session: breakdown(trades, t => t.session, SESSIONS),
    month: breakdown(trades, t => utcDay(t.entryTime).slice(0, 7)),
    direction: breakdown(trades, t => (t.direction === "buy" ? "Buy" : "Sell"), ["Buy", "Sell"]),
  }
}

/* ---------- optimisation ---------- */

export interface GridAxis { from: number; to: number; step: number }
export interface GridCell {
  sl: number
  tp: number
  trades: number
  winRate: number
  profitFactor: number | null
  netPnl: number
  maxDrawdownPct: number
}

export const MAX_GRID_CELLS = 100

export function axisValues(a: GridAxis): number[] {
  const out: number[] = []
  if (!(a.step > 0) || a.to < a.from) return out
  for (let v = a.from; v <= a.to + 1e-9 && out.length <= MAX_GRID_CELLS; v += a.step) out.push(Math.round(v * 1000) / 1000)
  return out
}

/** Same setup across fixed-pip SL x TP combinations. */
export function optimizeGrid(candles: Candle[], cfg: BacktestConfig, spec: SymbolSpec, sl: GridAxis, tp: GridAxis, startTime: number): GridCell[] {
  const sls = axisValues(sl), tps = axisValues(tp)
  if (sls.length * tps.length > MAX_GRID_CELLS) throw new Error(`Too many combinations (max ${MAX_GRID_CELLS}).`)
  const cells: GridCell[] = []
  for (const s of sls) for (const t of tps) {
    const trades = runBacktest(candles, { ...cfg, stopLoss: { mode: "pips", value: s }, takeProfit: { mode: "pips", value: t } }, spec, { startTime })
    const st = computeStats(trades, cfg.startingBalance)
    cells.push({ sl: s, tp: t, trades: st.totalTrades, winRate: st.winRate, profitFactor: st.profitFactor, netPnl: st.netPnl, maxDrawdownPct: st.maxDrawdownPct })
  }
  return cells
}

/* ---------- full result ---------- */

export interface BacktestResultPayload {
  config: BacktestConfig
  symbol: { key: string; pip: number; pipLabel: string; proxyNote?: string }
  range: { from: string; to: string }
  source: string
  /** [time, open, high, low, close] for the chart (whole fetched window). */
  candles: [number, number, number, number, number][]
  trades: SimTrade[]
  stats: BacktestStats
  byDirection: { buy: BacktestStats; sell: BacktestStats } | null
  equity: EquityPoint[]
  breakdowns: ReturnType<typeof breakdowns>
  warnings: string[]
}

export function buildResult(args: {
  candles: Candle[]; trades: SimTrade[]; cfg: BacktestConfig; spec: SymbolSpec; startTime: number
  range: { from: Date; to: Date }; source: string; warnings: string[]
}): BacktestResultPayload {
  const { candles, trades, cfg, spec, startTime } = args
  return {
    config: cfg,
    symbol: { key: spec.key, pip: spec.pip, pipLabel: spec.pipLabel, proxyNote: spec.proxyNote },
    range: { from: args.range.from.toISOString(), to: args.range.to.toISOString() },
    source: args.source,
    candles: candles.filter(c => c.time >= startTime).map(c => [c.time, c.open, c.high, c.low, c.close]),
    trades,
    stats: computeStats(trades, cfg.startingBalance),
    byDirection: cfg.direction === "both"
      ? {
          buy: computeStats(trades.filter(t => t.direction === "buy"), cfg.startingBalance),
          sell: computeStats(trades.filter(t => t.direction === "sell"), cfg.startingBalance),
        }
      : null,
    equity: equityCurve(trades, candles, cfg.startingBalance, startTime),
    breakdowns: breakdowns(trades),
    warnings: args.warnings,
  }
}
