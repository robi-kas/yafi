// Backtest engine: pure functions, no I/O. Everything is decided from
// completed candles only (no look-ahead), and ambiguous intrabar outcomes are
// resolved against the trader:
//   - if a candle touches both SL and TP, the SL is assumed hit first;
//   - a gap through the stop fills at the open (worse than the stop);
//   - the trailing stop only moves after a candle has closed.
// One position at a time; no spread or commission is modelled.
import type { BacktestConfig, SessionFilter } from "./config"
import { contractValue, type SymbolSpec } from "@/lib/market-data/symbols"

export interface Candle {
  /** Open time, unix seconds (UTC). */
  time: number
  open: number
  high: number
  low: number
  close: number
  volume?: number
}

export type ExitReason = "tp" | "sl" | "trail" | "end"

export interface SimTrade {
  id: number
  direction: "buy" | "sell"
  entryTime: number
  exitTime: number
  entry: number
  /** Stop and target at entry (the stop may later trail). */
  sl: number
  tp: number
  exit: number
  exitReason: ExitReason
  lots: number
  pnl: number
  /** P&L in multiples of the initial risk. */
  r: number
  balance: number
  session: string
  weekday: number // 1 = Monday ... 7 = Sunday
}

/* ---------- time helpers ---------- */

const NY_FMT = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" })

/** Hour of day in New York (DST-aware), for ICT kill zones. */
export function nyHour(unixSec: number): number {
  return Number(NY_FMT.format(new Date(unixSec * 1000))) % 24
}

const utcHour = (t: number) => new Date(t * 1000).getUTCHours()
export const utcDay = (t: number) => new Date(t * 1000).toISOString().slice(0, 10)
export const weekday = (t: number) => ((new Date(t * 1000).getUTCDay() + 6) % 7) + 1

/** Trading-session windows in UTC hours [start, end). */
const SESSION_WINDOWS: Record<Exclude<SessionFilter, "any">, [number, number]> = {
  asian: [0, 8],
  london: [7, 16],
  newyork: [12, 21],
  overlap: [12, 16],
}

export function inSession(t: number, session: SessionFilter): boolean {
  if (session === "any") return true
  const [a, b] = SESSION_WINDOWS[session]
  const h = utcHour(t)
  return h >= a && h < b
}

/** Single session bucket for reports (matches the journal's session names). */
export function sessionLabel(t: number): string {
  const h = utcHour(t)
  if (h < 7) return "Asia"
  if (h < 12) return "London"
  if (h < 16) return "London/New York Overlap"
  if (h < 21) return "New York"
  return "After Hours"
}

/** ICT kill zones in New York time: London 02:00-05:00, New York 07:00-10:00. */
export function inKillZone(t: number): boolean {
  const h = nyHour(t)
  return (h >= 2 && h < 5) || (h >= 7 && h < 10)
}

/** Major-news heuristic: Non-Farm Payrolls, released the first Friday of each month. */
export function isNewsDay(t: number): boolean {
  const d = new Date(t * 1000)
  return d.getUTCDay() === 5 && d.getUTCDate() <= 7
}

/* ---------- indicators ---------- */

/** Wilder's ATR; atr[i] uses candles up to and including i (NaN until warmed up). */
export function atrSeries(candles: Candle[], period = 14): number[] {
  const out = new Array<number>(candles.length).fill(NaN)
  let sum = 0
  let prev = NaN
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1]
    const tr = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close))
    if (i <= period) {
      sum += tr
      if (i === period) out[i] = prev = sum / period // seed: simple average of the first N true ranges
    } else {
      out[i] = prev = (prev * (period - 1) + tr) / period
    }
  }
  return out
}

/* ---------- engine ---------- */

interface Position {
  direction: "buy" | "sell"
  entryTime: number
  entry: number
  sl: number
  initialSl: number
  tp: number
  lots: number
  risk: number
  best: number // most favourable price since entry (for trailing)
  trailed: boolean
}

export interface RunOptions {
  /** Only enter on candles at or after this time (earlier candles warm up the ATR). */
  startTime?: number
}

/** Entry signal on candle i, decided from candle i-1 (closed) and price action within i. */
function signal(c: Candle, prev: Candle, cfg: BacktestConfig): { direction: "buy" | "sell"; price: number } | null {
  const allowBuy = cfg.direction !== "sell"
  const allowSell = cfg.direction !== "buy"
  switch (cfg.entryType) {
    case "open": {
      // Enter at the candle open; with "both", follow the previous candle's colour.
      if (cfg.direction === "both") {
        if (prev.close === prev.open) return null
        return { direction: prev.close > prev.open ? "buy" : "sell", price: c.open }
      }
      return { direction: cfg.direction, price: c.open }
    }
    case "breakout": {
      const up = allowBuy && c.high > prev.high
      const down = allowSell && c.low < prev.low
      if (up && down) return null // both broke: order unknown, skip
      if (up) return { direction: "buy", price: Math.max(c.open, prev.high) }
      if (down) return { direction: "sell", price: Math.min(c.open, prev.low) }
      return null
    }
    case "pullback": {
      // Trend candle: body at least 60% of its range. Enter on a 50% retrace of
      // its body during the very next candle.
      const range = prev.high - prev.low
      const body = prev.close - prev.open
      if (range <= 0 || Math.abs(body) < 0.6 * range) return null
      const level = prev.close - body / 2
      if (body > 0 && allowBuy && c.low <= level) return { direction: "buy", price: Math.min(c.open, level) }
      if (body < 0 && allowSell && c.high >= level) return { direction: "sell", price: Math.max(c.open, level) }
      return null
    }
  }
}

/** Checks the position against candle c; returns the exit or null (and trails the stop). */
function manage(p: Position, c: Candle, entryCandle: boolean, trailDist: number): { price: number; reason: ExitReason } | null {
  const buy = p.direction === "buy"
  const stopReason: ExitReason = p.trailed ? "trail" : "sl"
  if (!entryCandle) {
    // Gaps: the open is the first price we can get.
    if (buy ? c.open <= p.sl : c.open >= p.sl) return { price: c.open, reason: stopReason }
    if (buy ? c.open >= p.tp : c.open <= p.tp) return { price: c.open, reason: "tp" }
  }
  const slHit = buy ? c.low <= p.sl : c.high >= p.sl
  const tpHit = buy ? c.high >= p.tp : c.low <= p.tp
  if (slHit) return { price: p.sl, reason: stopReason } // worst case when both are touched
  if (tpHit) return { price: p.tp, reason: "tp" }

  if (trailDist > 0 && !entryCandle) {
    p.best = buy ? Math.max(p.best, c.high) : Math.min(p.best, c.low)
    const next = buy ? p.best - trailDist : p.best + trailDist
    if (buy ? next > p.sl : next < p.sl) {
      p.sl = next
      p.trailed = true
    }
  }
  return null
}

export function runBacktest(candles: Candle[], cfg: BacktestConfig, spec: SymbolSpec, opts: RunOptions = {}): SimTrade[] {
  const atr = atrSeries(candles)
  const trades: SimTrade[] = []
  let balance = cfg.startingBalance
  let pos: Position | null = null
  let posOpenedAt = -1
  const trailDist = cfg.trailing.enabled ? cfg.trailing.pips * spec.pip : 0
  const daily = new Map<string, { count: number; pnl: number; startBalance: number }>()

  const close = (exitPrice: number, reason: ExitReason, t: number) => {
    const p = pos!
    const dir = p.direction === "buy" ? 1 : -1
    const pnl = (exitPrice - p.entry) * dir * p.lots * contractValue(spec, exitPrice)
    balance += pnl
    const day = daily.get(utcDay(p.entryTime))
    if (day) day.pnl += pnl
    trades.push({
      id: trades.length + 1,
      direction: p.direction,
      entryTime: p.entryTime,
      exitTime: t,
      entry: p.entry,
      sl: p.initialSl,
      tp: p.tp,
      exit: exitPrice,
      exitReason: reason,
      lots: p.lots,
      pnl,
      r: p.risk > 0 ? pnl / p.risk : 0,
      balance,
      session: sessionLabel(p.entryTime),
      weekday: weekday(p.entryTime),
    })
    pos = null
  }

  for (let i = 1; i < candles.length; i++) {
    const c = candles[i]
    if (pos) {
      const exit = manage(pos, c, false, trailDist)
      if (exit) close(exit.price, exit.reason, c.time)
      continue // never re-enter on the candle a trade closed
    }
    if (opts.startTime != null && c.time < opts.startTime) continue
    if (balance <= 0) break

    // Filters, all known at the candle's open.
    if (!cfg.days.includes(weekday(c.time))) continue
    if (!inSession(c.time, cfg.session)) continue
    if (cfg.killZoneOnly && !inKillZone(c.time)) continue
    if (cfg.avoidNews && isNewsDay(c.time)) continue
    const prevAtr = atr[i - 1]
    if (cfg.minAtrPips > 0 && !(prevAtr / spec.pip >= cfg.minAtrPips)) continue
    if (cfg.stopLoss.mode === "atr" && !(prevAtr > 0)) continue

    const dayKey = utcDay(c.time)
    const day = daily.get(dayKey) ?? { count: 0, pnl: 0, startBalance: balance }
    if (cfg.maxTradesPerDay > 0 && day.count >= cfg.maxTradesPerDay) continue
    if (cfg.maxDailyLossPct > 0 && day.pnl <= -(cfg.maxDailyLossPct / 100) * day.startBalance) continue

    const sig = signal(c, candles[i - 1], cfg)
    if (!sig) continue

    const slDist = cfg.stopLoss.mode === "pips" ? cfg.stopLoss.value * spec.pip : cfg.stopLoss.value * prevAtr
    const tpDist = cfg.takeProfit.mode === "pips" ? cfg.takeProfit.value * spec.pip : cfg.takeProfit.value * slDist
    if (!(slDist > 0) || !(tpDist > 0)) continue

    const riskAmount = balance * (cfg.riskPct / 100)
    const perLot = slDist * contractValue(spec, sig.price)
    const lots = Math.floor((riskAmount / perLot) * 100) / 100 // broker lot step 0.01
    if (!(lots >= 0.01)) continue

    const buy = sig.direction === "buy"
    const sl = buy ? sig.price - slDist : sig.price + slDist
    pos = {
      direction: sig.direction,
      entryTime: c.time,
      entry: sig.price,
      sl,
      initialSl: sl,
      tp: buy ? sig.price + tpDist : sig.price - tpDist,
      lots,
      risk: lots * perLot,
      best: sig.price,
      trailed: false,
    }
    posOpenedAt = i
    day.count++
    daily.set(dayKey, day)

    // The rest of the entry candle can already hit the stop or target.
    const exit = manage(pos, c, true, trailDist)
    if (exit) close(exit.price, exit.reason, c.time)
  }

  if (pos && posOpenedAt >= 0) {
    const last = candles[candles.length - 1]
    close(last.close, "end", last.time)
  }
  return trades
}
