import { Trade } from "@/context/dashboard-context"
import { rMultiple, initialRiskUsd } from "./instruments"
import {
  calculateMetrics,
  calcResult,
  getWinLossCounts,
  calculateWinRate,
  calculateProfitFactor,
  calculateAvgRR,
  calculateNetR,
  calculateAvgWin,
  calculateAvgLoss,
} from "./trading-metrics"

export const SESSIONS = ["Asia", "London", "New York", "London/New York Overlap"] as const
export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const
export const MISTAKE_TYPES = [
  "FOMO", "Revenge Trading", "Ignored Rules", "Chasing Price",
  "Entered Early", "Entered Late", "Moved Stop Loss", "Overtraded",
] as const
export const EMOTIONS = ["Fear", "FOMO", "Revenge", "Overconfidence", "Hesitation"] as const
export const ENTRY_MODELS = [
  "Order Block", "FVG", "IFVG", "Breaker Block", "MSS", "Liquidity Sweep", "HTF POI",
] as const

// R buckets by how many R a trade made or lost: a -1.0R stop-out is
// "-1R to 0R", a +2.0R winner "+1R to +2R"; |R| < 0.05 counts as breakeven.
export const R_BUCKETS = [
  { key: "< -4R", min: -Infinity, max: -4 },
  { key: "-4R to -3R", min: -4, max: -3 },
  { key: "-3R to -2R", min: -3, max: -2 },
  { key: "-2R to -1R", min: -2, max: -1 },
  { key: "-1R to 0R", min: -1, max: 0 },
  { key: "0R (Breakeven)", min: 0, max: 0 },
  { key: "0R to +1R", min: 0, max: 1 },
  { key: "+1R to +2R", min: 1, max: 2 },
  { key: "+2R to +3R", min: 2, max: 3 },
  { key: "+3R to +4R", min: 3, max: 4 },
  { key: "> +4R", min: 4, max: Infinity },
] as const

const BREAKEVEN_R = 0.05

/** Bucket key for an R multiple (losses: [min, max), wins: (min, max]). */
export function rBucketKey(r: number): string {
  if (Math.abs(r) < BREAKEVEN_R) return "0R (Breakeven)"
  if (r > 0) {
    const k = Math.ceil(r - 1e-9)
    return k > 4 ? "> +4R" : k === 1 ? "0R to +1R" : `+${k - 1}R to +${k}R`
  }
  const k = Math.ceil(-r - 1e-9)
  return k > 4 ? "< -4R" : k === 1 ? "-1R to 0R" : `-${k}R to -${k - 1}R`
}

export function isLegacyTrade(trade: Trade): boolean {
  return !trade.entryModel || trade.entryModel === "UNKNOWN"
}

export function hasEnhancedData(trade: Trade): boolean {
  return !isLegacyTrade(trade) || !!trade.session || !!trade.htfBias || !!trade.entryModel
}

export function getEnhancedTrades(trades: Trade[]): Trade[] {
  return trades.filter(t => hasEnhancedData(t))
}

function getRMultiple(trade: Trade): number | null {
  return rMultiple(trade as any)
}

function sumR(subset: Trade[]): number {
  return subset.reduce((s, t) => s + (getRMultiple(t) ?? 0), 0)
}

function getDayName(dateStr: string): string {
  try {
    const d = new Date(dateStr)
    // Local time, matching the calendar (the trader's own day, not UTC).
    return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d.getDay()]
  } catch { return "Unknown" }
}

function getMonthKey(dateStr: string): string {
  try {
    const d = new Date(dateStr)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`
  } catch { return "Unknown" }
}

export function getSetupScore(trade: Trade): number {
  let score = 0
  if (trade.htfPoi) score++
  if (trade.liquiditySweep) score++
  if (trade.mssConfirmed) score++
  if (trade.fvgPresent) score++
  if (trade.ifvgPresent) score++
  if (trade.breakerBlockRetest) score++
  if (trade.orderBlockRetest) score++
  if (trade.fibonacciRetracement) score++
  return score
}

export interface RBucketStat {
  key: string
  count: number
  totalPnl: number
  netR: number
  trades: Trade[]
}

export function getPerformanceByRMultiple(trades: Trade[]): RBucketStat[] {
  const buckets = R_BUCKETS.map(b => ({ ...b, count: 0, totalPnl: 0, netR: 0, trades: [] as Trade[] }))
  for (const t of trades) {
    const r = getRMultiple(t)
    if (r === null) continue
    const key = rBucketKey(r)
    const bucket = buckets.find(b => b.key === key)
    if (bucket) {
      bucket.count++
      bucket.totalPnl += t.profitLoss || 0
      bucket.netR += r
      bucket.trades.push(t)
    }
  }
  return buckets.filter(b => b.count > 0)
}

export interface SymbolStat {
  symbol: string
  totalTrades: number
  wins: number
  losses: number
  winRate: number
  netPnl: number
  profitFactor: number
  netR: number
}

export function getPerformanceBySymbol(trades: Trade[]): SymbolStat[] {
  const map = new Map<string, Trade[]>()
  for (const t of trades) {
    const sym = t.symbol || "Unknown"
    if (!map.has(sym)) map.set(sym, [])
    map.get(sym)!.push(t)
  }
  const results: SymbolStat[] = []
  for (const [symbol, symTrades] of map) {
    const { wins, losses } = getWinLossCounts(symTrades)
    const netPnl = symTrades.reduce((s, t) => s + (t.profitLoss || 0), 0)
    results.push({
      symbol,
      totalTrades: symTrades.length,
      wins,
      losses,
      winRate: calculateWinRate(wins, losses),
      netPnl,
      profitFactor: calculateProfitFactor(symTrades),
      netR: sumR(symTrades),
    })
  }
  return results.sort((a, b) => b.netPnl - a.netPnl)
}

export interface StrategyStat {
  strategy: string
  totalTrades: number
  wins: number
  losses: number
  winRate: number
  netPnl: number
  profitFactor: number
  netR: number
}

export function getStrategyPerformance(trades: Trade[]): StrategyStat[] {
  const map = new Map<string, Trade[]>()
  for (const t of trades) {
    const name = t.strategy?.trim() || "No strategy"
    if (!map.has(name)) map.set(name, [])
    map.get(name)!.push(t)
  }
  return [...map].map(([strategy, subset]) => {
    const { wins, losses } = getWinLossCounts(subset)
    return {
      strategy,
      totalTrades: subset.length,
      wins,
      losses,
      winRate: calculateWinRate(wins, losses),
      netPnl: subset.reduce((s, t) => s + (t.profitLoss || 0), 0),
      profitFactor: calculateProfitFactor(subset),
      netR: sumR(subset),
    }
  }).sort((a, b) => b.netPnl - a.netPnl)
}

/**
 * Sharpe ratio of per-trade returns (risk-free rate 0, not annualised). Each
 * return is the trade's P&L as a fraction of the balance before it; without a
 * positive starting balance (or if the balance ever hits zero) raw P&L is used
 * instead. null with fewer than 2 trades or no variation.
 */
export function getSharpeRatio(trades: Trade[], startingBalance = 0): number | null {
  const sorted = [...trades].sort(
    (a, b) => new Date(a.exitTime || a.entryTime).getTime() - new Date(b.exitTime || b.entryTime).getTime()
  )
  if (sorted.length < 2) return null
  const pnls = sorted.map(t => t.profitLoss || 0)
  let returns = pnls
  if (startingBalance > 0) {
    let balance = startingBalance
    const pct: number[] = []
    for (const p of pnls) {
      if (balance <= 0) break
      pct.push(p / balance)
      balance += p
    }
    if (pct.length === pnls.length) returns = pct
  }
  const mean = returns.reduce((s, r) => s + r, 0) / returns.length
  const variance = returns.reduce((s, r) => s + (r - mean) ** 2, 0) / (returns.length - 1)
  const sd = Math.sqrt(variance)
  return sd > 0 ? mean / sd : null
}

export interface DayDistribution {
  day: string
  wins: number
  losses: number
  breakevens: number
  total: number
}

export function getTradeDistributionByDay(trades: Trade[]): DayDistribution[] {
  const map = new Map<string, Trade[]>()
  for (const t of trades) {
    if (!t.entryTime) continue
    const day = getDayName(t.entryTime)
    if (!map.has(day)) map.set(day, [])
    map.get(day)!.push(t)
  }
  return DAYS.map(day => {
    const dayTrades = map.get(day) || []
    const { wins, losses, breakevens } = getWinLossCounts(dayTrades)
    return { day, wins, losses, breakevens, total: dayTrades.length }
  })
}

export interface WeekdayStat {
  day: string
  trades: number
  wins: number
  losses: number
  breakevens: number
  winRate: number
  netPnl: number
  avgRR: number
}

export function getWeekdayPerformance(trades: Trade[]): WeekdayStat[] {
  const map = new Map<string, Trade[]>()
  for (const t of trades) {
    if (!t.entryTime) continue
    const day = getDayName(t.entryTime)
    if (!map.has(day)) map.set(day, [])
    map.get(day)!.push(t)
  }
  return DAYS.map(day => {
    const dayTrades = map.get(day) || []
    const { wins, losses, breakevens } = getWinLossCounts(dayTrades)
    return {
      day,
      trades: dayTrades.length,
      wins,
      losses,
      breakevens,
      winRate: calculateWinRate(wins, losses),
      netPnl: dayTrades.reduce((s, t) => s + (t.profitLoss || 0), 0),
      avgRR: calculateAvgRR(dayTrades),
    }
  })
}

export interface SessionStat {
  session: string
  trades: number
  winRate: number
  profitFactor: number
  netPnl: number
  avgRR: number
}

export function getSessionPerformance(trades: Trade[]): SessionStat[] {
  return SESSIONS.map(session => {
    const subset = trades.filter(t => t.session === session)
    const { wins, losses } = getWinLossCounts(subset)
    return {
      session,
      trades: subset.length,
      winRate: calculateWinRate(wins, losses),
      profitFactor: calculateProfitFactor(subset),
      netPnl: subset.reduce((s, t) => s + (t.profitLoss || 0), 0),
      avgRR: calculateAvgRR(subset),
    }
  }).filter(s => s.trades > 0)
}

export interface HtfBiasStat {
  bias: string
  trades: number
  winRate: number
  netPnl: number
}

export function getHtfBiasAccuracy(trades: Trade[]): HtfBiasStat[] {
  const biases = ["Bullish", "Bearish"]
  return biases.map(bias => {
    const subset = trades.filter(t => t.htfBias === bias)
    const { wins, losses } = getWinLossCounts(subset)
    return {
      bias,
      trades: subset.length,
      winRate: calculateWinRate(wins, losses),
      netPnl: subset.reduce((s, t) => s + (t.profitLoss || 0), 0),
    }
  }).filter(s => s.trades > 0)
}

export interface EntryModelStat {
  model: string
  trades: number
  winRate: number
  profitFactor: number
  netPnl: number
  avgRR: number
}

export function getEntryModelPerformance(trades: Trade[]): EntryModelStat[] {
  return ENTRY_MODELS.map(model => {
    const subset = trades.filter(t => t.entryModel === model)
    const { wins, losses } = getWinLossCounts(subset)
    return {
      model,
      trades: subset.length,
      winRate: calculateWinRate(wins, losses),
      profitFactor: calculateProfitFactor(subset),
      netPnl: subset.reduce((s, t) => s + (t.profitLoss || 0), 0),
      avgRR: calculateAvgRR(subset),
    }
  })
    .filter(s => s.trades > 0)
    .sort((a, b) => b.winRate - a.winRate)
}

export interface SetupScorePoint {
  score: number
  trades: number
  wins: number
  losses: number
  winRate: number
  netPnl: number
}

export function getSetupScoreAnalytics(trades: Trade[]): {
  data: SetupScorePoint[]
  avgScoreWinners: number
  avgScoreLosers: number
} {
  const enhanced = trades.filter(t => !isLegacyTrade(t))
  const byScore = new Map<number, Trade[]>()
  for (const t of enhanced) {
    const score = getSetupScore(t)
    if (!byScore.has(score)) byScore.set(score, [])
    byScore.get(score)!.push(t)
  }
  const data: SetupScorePoint[] = []
  for (let i = 0; i <= 8; i++) {
    const subset = byScore.get(i) || []
    const { wins, losses } = getWinLossCounts(subset)
    data.push({
      score: i,
      trades: subset.length,
      wins,
      losses,
      winRate: calculateWinRate(wins, losses),
      netPnl: subset.reduce((s, t) => s + (t.profitLoss || 0), 0),
    })
  }

  const winners = enhanced.filter(t => calcResult(t) === "win")
  const losers = enhanced.filter(t => calcResult(t) === "loss")
  const avgScoreWinners = winners.length > 0
    ? winners.reduce((s, t) => s + getSetupScore(t), 0) / winners.length
    : 0
  const avgScoreLosers = losers.length > 0
    ? losers.reduce((s, t) => s + getSetupScore(t), 0) / losers.length
    : 0

  return { data, avgScoreWinners, avgScoreLosers }
}

export interface MistakeStat {
  mistake: string
  frequency: number
  winRate: number
  netPnl: number
}

export function getMistakeAnalysis(trades: Trade[]): MistakeStat[] {
  const map = new Map<string, Trade[]>()
  for (const t of trades) {
    const tags = new Set<string>()
    if (t.mistakeTags) t.mistakeTags.forEach(m => tags.add(m))
    if (t.mistakes) t.mistakes.forEach(m => tags.add(m))
    for (const tag of tags) {
      if (!map.has(tag)) map.set(tag, [])
      map.get(tag)!.push(t)
    }
  }
  const results: MistakeStat[] = []
  for (const [mistake, subset] of map) {
    const { wins, losses } = getWinLossCounts(subset)
    results.push({
      mistake,
      frequency: subset.length,
      winRate: calculateWinRate(wins, losses),
      netPnl: subset.reduce((s, t) => s + (t.profitLoss || 0), 0),
    })
  }
  return results.sort((a, b) => b.frequency - a.frequency)
}

export interface EmotionStat {
  emotion: string
  trades: number
  winRate: number
  netPnl: number
}

export function getEmotionalAnalytics(trades: Trade[]): EmotionStat[] {
  const map = new Map<string, Trade[]>()
  for (const t of trades) {
    let emotion = t.emotionalState?.toLowerCase()
    if (t.emotionTags && t.emotionTags.length > 0) {
      for (const tag of t.emotionTags) {
        if (!map.has(tag)) map.set(tag, [])
        map.get(tag)!.push(t)
      }
    } else if (emotion) {
      if (!map.has(emotion)) map.set(emotion, [])
      map.get(emotion)!.push(t)
    }
  }
  const results: EmotionStat[] = []
  for (const [emotion, subset] of map) {
    const { wins, losses } = getWinLossCounts(subset)
    results.push({
      emotion: emotion.charAt(0).toUpperCase() + emotion.slice(1),
      trades: subset.length,
      winRate: calculateWinRate(wins, losses),
      netPnl: subset.reduce((s, t) => s + (t.profitLoss || 0), 0),
    })
  }
  return results.sort((a, b) => b.trades - a.trades)
}

export interface EquityCurvePoint {
  tradeNumber: number
  date: string
  balance: number
  runningPnl: number
  drawdown: number
  profitLoss: number
}

export function getEquityCurveData(trades: Trade[], totalDeposit: number): EquityCurvePoint[] {
  const sorted = [...trades].sort((a, b) => new Date(a.entryTime).getTime() - new Date(b.entryTime).getTime())
  let runningPnl = 0
  let peak = totalDeposit
  const points: EquityCurvePoint[] = []
  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i]
    runningPnl += t.profitLoss || 0
    const balance = totalDeposit + runningPnl
    if (balance > peak) peak = balance
    const drawdown = peak > 0 ? ((peak - balance) / peak) * 100 : 0
    points.push({
      tradeNumber: i + 1,
      date: t.entryTime,
      balance,
      runningPnl,
      drawdown,
      profitLoss: t.profitLoss || 0,
    })
  }
  return points
}

export interface MonthlyStat {
  month: string
  trades: number
  winRate: number
  netPnl: number
  netR: number
}

export function getMonthlyPerformance(trades: Trade[]): MonthlyStat[] {
  const map = new Map<string, Trade[]>()
  for (const t of trades) {
    if (!t.entryTime) continue
    // Realised P&L is booked in the month the trade closed.
    const key = getMonthKey(t.exitTime || t.entryTime)
    if (!map.has(key)) map.set(key, [])
    map.get(key)!.push(t)
  }
  const results: MonthlyStat[] = []
  for (const [month, subset] of map) {
    const { wins, losses } = getWinLossCounts(subset)
    results.push({
      month,
      trades: subset.length,
      winRate: calculateWinRate(wins, losses),
      netPnl: subset.reduce((s, t) => s + (t.profitLoss || 0), 0),
      netR: sumR(subset),
    })
  }
  return results.sort((a, b) => a.month.localeCompare(b.month))
}

export interface ExpectancyData {
  expectancyPerTrade: number
  expectancyInR: number
  winRate: number
  lossRate: number
  avgWin: number
  avgLoss: number
}

// Standard definitions (MetaTrader "expected payoff", Van Tharp expectancy):
// $ expectancy = net P&L / closed trades; R expectancy = average R per closed
// trade with breakevens counted as 0R. Win/loss rates are shares of ALL closed
// trades here so that winRate*avgWin - lossRate*avgLoss equals the $ figure.
export function getExpectancy(trades: Trade[]): ExpectancyData {
  const m = calculateMetrics(trades as any)
  const closed = m.closedTrades
  return {
    expectancyPerTrade: m.expectancyPerClosed,
    expectancyInR: m.expectancyInR,
    winRate: closed > 0 ? (m.wins / closed) * 100 : 0,
    lossRate: closed > 0 ? (m.losses / closed) * 100 : 0,
    avgWin: m.averageWinner,
    avgLoss: m.averageLoser,
  }
}

export interface RiskManagement {
  avgRiskPerTrade: number
  avgRRPlanned: number
  avgRRAchieved: number
  largestWin: number
  largestLoss: number
  avgWinVal: number
  avgLossVal: number
}

export function getRiskManagement(trades: Trade[]): RiskManagement {
  const risks = trades.map(t => initialRiskUsd(t as any)).filter((r): r is number => r != null)
  const avgRiskPerTrade = risks.length > 0 ? risks.reduce((a, b) => a + b, 0) / risks.length : 0

  const withRR = trades.filter(t => t.riskToReward && t.riskToReward > 0)
  const avgRRPlanned = withRR.length > 0
    ? withRR.reduce((s, t) => s + (t.riskToReward || 0), 0) / withRR.length
    : 0

  const withAchieved = trades.filter(t => t.rrAchieved && t.rrAchieved !== 0)
  const avgRRAchieved = withAchieved.length > 0
    ? withAchieved.reduce((s, t) => s + (t.rrAchieved || 0), 0) / withAchieved.length
    : 0

  const pls = trades.map(t => t.profitLoss || 0)
  const largestWin = pls.length > 0 ? Math.max(...pls) : 0
  const largestLoss = pls.length > 0 ? Math.min(...pls) : 0

  return {
    avgRiskPerTrade,
    avgRRPlanned,
    avgRRAchieved,
    largestWin,
    largestLoss,
    avgWinVal: calculateAvgWin(trades),
    avgLossVal: calculateAvgLoss(trades),
  }
}

export interface Insight {
  type: "positive" | "negative" | "neutral"
  title: string
  description: string
  category?: "symbol" | "timing" | "edge" | "mistake" | "risk" | "streak"
  metric?: string
  symbol?: string
}

export function getInsights(trades: Trade[]): Insight[] {
  const insights: Insight[] = []
  if (trades.length === 0) return insights

  const metrics = calculateMetrics(trades as any)
  const { wins, losses, breakevens } = metrics
  const totalDecisive = wins + losses
  const winRate = metrics.winRateExcludingBreakevens

  // 1. Payoff ratio & expectancy (explains profitability even below 50% WR)
  if (totalDecisive > 0) {
    const ratio = metrics.averageLoser > 0 ? metrics.averageWinner / metrics.averageLoser : Infinity
    const exp = metrics.expectancyPerClosed
    insights.push({
      type: exp >= 0 ? "positive" : "negative",
      category: "edge",
      title: exp >= 0 ? "Positive Expectancy" : "Negative Expectancy",
      metric: `${exp >= 0 ? "+" : "-"}$${Math.abs(exp).toFixed(2)}/trade`,
      description: Number.isFinite(ratio)
        ? `Avg win ($${metrics.averageWinner.toFixed(2)}) is ${ratio.toFixed(2)}× your avg loss ($${metrics.averageLoser.toFixed(2)}) at ${winRate.toFixed(1)}% WR.`
        : `${winRate.toFixed(1)}% win rate (${wins}W/${losses}L/${breakevens}BE) across ${trades.length} closed trades.`,
    })
  }

  // 2. Symbols
  const symbols = getPerformanceBySymbol(trades)
  if (symbols.length > 0) {
    const best = symbols[0]
    const worst = symbols[symbols.length - 1]
    if (best.netPnl > 0) {
      insights.push({
        type: "positive",
        category: "symbol",
        symbol: best.symbol,
        title: `Top Pair: ${best.symbol}`,
        metric: `+$${best.netPnl.toFixed(2)}`,
        description: `${best.wins}W/${best.losses}L (${best.winRate.toFixed(0)}% WR) across ${best.totalTrades} trades.`,
      })
    }
    if (worst.netPnl < 0 && worst.symbol !== best.symbol) {
      insights.push({
        type: "negative",
        category: "symbol",
        symbol: worst.symbol,
        title: `Biggest Drag: ${worst.symbol}`,
        metric: `-$${Math.abs(worst.netPnl).toFixed(2)}`,
        description: `${worst.wins}W/${worst.losses}L (${worst.winRate.toFixed(0)}% WR) across ${worst.totalTrades} trades.`,
      })
    }
  }

  // 3. Weekdays
  const days = getWeekdayPerformance(trades)
  const activeDays = days.filter(d => d.trades > 0)
  const bestDay = [...activeDays].sort((a, b) => b.netPnl - a.netPnl)[0]
  const worstDay = [...activeDays].sort((a, b) => a.netPnl - b.netPnl)[0]
  if (bestDay) {
    insights.push({
      type: bestDay.netPnl >= 0 ? "positive" : "negative",
      category: "timing",
      title: `Best Day: ${bestDay.day}`,
      metric: `${bestDay.netPnl >= 0 ? "+" : "-"}$${Math.abs(bestDay.netPnl).toFixed(2)}`,
      description: `${bestDay.wins}W/${bestDay.losses}L (${bestDay.winRate.toFixed(0)}% WR) across ${bestDay.trades} trades.`,
    })
  }
  if (worstDay && worstDay.day !== bestDay?.day && worstDay.netPnl < 0) {
    insights.push({
      type: "negative",
      category: "timing",
      title: `Weakest Day: ${worstDay.day}`,
      metric: `-$${Math.abs(worstDay.netPnl).toFixed(2)}`,
      description: `${worstDay.wins}W/${worstDay.losses}L (${worstDay.winRate.toFixed(0)}% WR) across ${worstDay.trades} trades.`,
    })
  }

  // 4. Sessions & entry models
  const sessions = getSessionPerformance(trades)
  if (sessions.length > 0) {
    const bestSession = [...sessions].sort((a, b) => b.netPnl - a.netPnl)[0]
    insights.push({
      type: bestSession.netPnl >= 0 ? "positive" : "negative",
      category: "timing",
      title: `Best Session: ${bestSession.session}`,
      metric: `${bestSession.netPnl >= 0 ? "+" : "-"}$${Math.abs(bestSession.netPnl).toFixed(2)}`,
      description: `${bestSession.winRate.toFixed(0)}% win rate over ${bestSession.trades} trade(s).`,
    })
  }

  const models = getEntryModelPerformance(trades)
  if (models.length > 0) {
    const bestModel = models[0]
    insights.push({
      type: bestModel.netPnl >= 0 ? "positive" : "negative",
      category: "edge",
      title: `Top Model: ${bestModel.model}`,
      metric: `${bestModel.winRate.toFixed(0)}% WR`,
      description: `${bestModel.netPnl >= 0 ? "+" : "-"}$${Math.abs(bestModel.netPnl).toFixed(2)} across ${bestModel.trades} trades.`,
    })
  }

  // 5. Streaks
  if (totalDecisive >= 3) {
    const ordered = [...trades].sort((a, b) => new Date(a.entryTime).getTime() - new Date(b.entryTime).getTime())
    let maxW = 0, maxL = 0, curType: "win" | "loss" | null = null, curLen = 0
    for (const tr of ordered) {
      const r = calcResult(tr)
      if (r !== "win" && r !== "loss") continue
      if (r === curType) curLen++
      else { curType = r; curLen = 1 }
      if (r === "win") maxW = Math.max(maxW, curLen)
      else maxL = Math.max(maxL, curLen)
    }
    if (curType) {
      insights.push({
        type: curType === "win" ? "positive" : maxL >= 4 ? "negative" : "neutral",
        category: "streak",
        title: curType === "win" ? `${curLen}-Trade Win Streak` : `${curLen}-Trade Loss Streak`,
        metric: `Max ${maxW}W / ${maxL}L`,
        description: `Currently on ${curLen} consecutive ${curType === "win" ? "wins" : "losses"}. Longest run: ${maxW}W, ${maxL}L.`,
      })
    }
  }

  // 6. Mistakes
  const mistakes = getMistakeAnalysis(trades)
  if (mistakes.length > 0) {
    const mostCostly = [...mistakes].sort((a, b) => a.netPnl - b.netPnl)[0]
    if (mostCostly.netPnl < 0) {
      insights.push({
        type: "negative",
        category: "mistake",
        title: `Costliest Mistake: ${mostCostly.mistake}`,
        metric: `-$${Math.abs(mostCostly.netPnl).toFixed(2)}`,
        description: `Repeated ${mostCostly.frequency} time(s) — cutting this alone lifts net P&L.`,
      })
    }
  }

  // 7. Stop-loss / R coverage notice
  if (trades.length >= 3 && metrics.validRCount < trades.length) {
    insights.push({
      type: "neutral",
      category: "risk",
      title: "Incomplete Stop-Loss Data",
      metric: `${metrics.validRCount}/${trades.length} with SL`,
      description: `Only ${metrics.validRCount} of ${trades.length} trades have a Stop Loss or achieved R, so R-multiples only reflect those trades.`,
    })
  }

  // 8. Best & worst single trade
  const pls = trades.map(t => t.profitLoss || 0)
  const largestWin = pls.length > 0 ? Math.max(...pls) : 0
  const largestLoss = pls.length > 0 ? Math.min(...pls) : 0
  if (largestWin > 0) {
    insights.push({
      type: "positive",
      category: "risk",
      title: "Best Single Trade",
      metric: `+$${largestWin.toFixed(2)}`,
      description: `Largest winning trade out of ${trades.length} closed positions.`,
    })
  }
  if (largestLoss < 0) {
    insights.push({
      type: "negative",
      category: "risk",
      title: "Largest Loss",
      metric: `-$${Math.abs(largestLoss).toFixed(2)}`,
      description: `Worst single drawdown trade — check if position size exceeded plan.`,
    })
  }

  return insights
}

export function getAllMetrics(trades: Trade[]): {
  totalTrades: number
  wins: number
  losses: number
  breakeven: number
  winRate: number
  totalPnl: number
  profitFactor: number
  avgWin: number
  avgLoss: number
  avgRR: number
  netR: number
  validRCount: number
  expectancy: number
} {
  const m = calculateMetrics(trades as any)
  return {
    totalTrades: m.totalTrades,
    wins: m.wins,
    losses: m.losses,
    breakeven: m.breakevens,
    winRate: m.winRateExcludingBreakevens,
    totalPnl: m.netPnl,
    profitFactor: m.profitFactor,
    avgWin: m.averageWinner,
    avgLoss: m.averageLoser,
    avgRR: m.expectancyInR,
    netR: m.totalR,
    validRCount: m.validRCount,
    expectancy: m.expectancyPerClosed,
  }
}
