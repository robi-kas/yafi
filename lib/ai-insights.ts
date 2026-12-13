// AI trade insights: everything that doesn't touch the network or database.
//
// Statistics are computed here with the same helpers the Analytics page uses,
// and only this aggregated summary is sent to the model. The model writes the
// narrative; it never sees raw trades, notes or account details, and it is told
// not to compute numbers of its own.
import { z } from "zod"
import type { Trade } from "@/context/dashboard-context"
import { getEmotionalAnalytics } from "./analytics"
import { rMultiple } from "./instruments"
import { calculateMetrics, calcResult, getWinLossCounts, calculateWinRate, calculateProfitFactor, calculateNetR } from "./trading-metrics"

export const AI_TRADE_LIMIT = 50
export const AI_MIN_TRADES = 5
export const AI_COOLDOWN_MS = 60_000
/** Groups smaller than this are flagged so the model doesn't over-read them. */
const SMALL_SAMPLE = 3

export interface DisciplineEntry {
  date: string // YYYY-MM-DD, the trader's local day
  followedRules: boolean
  emotionalControl: number // 1-10
}

/* ---------- small helpers ---------- */

const r2 = (n: number): number | null => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null)
const pnlOf = (ts: Trade[]) => ts.reduce((s, t) => s + (t.profitLoss || 0), 0)
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** YYYY-MM-DD of an instant in the given IANA time zone (UTC if none/invalid). */
export function localDateKey(when: Date | string, timeZone?: string): string {
  const d = new Date(when)
  const tz = isValidTimeZone(timeZone) ? timeZone : "UTC"
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d)
}

function localWeekday(when: Date | string, timeZone?: string): string {
  const d = new Date(when)
  if (Number.isNaN(d.getTime())) return ""
  const tz = isValidTimeZone(timeZone) ? timeZone : "UTC"
  return new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(d)
}

export interface GroupStat {
  key: string
  trades: number
  winRatePct: number
  netPnl: number | null
  profitFactor: number | null
  netR: number | null
  smallSample?: true
}

function statFor(key: string, subset: Trade[]): GroupStat {
  const { wins, losses } = getWinLossCounts(subset)
  const s: GroupStat = {
    key,
    trades: subset.length,
    winRatePct: calculateWinRate(wins, losses),
    netPnl: r2(pnlOf(subset)),
    profitFactor: r2(calculateProfitFactor(subset)),
    netR: r2(calculateNetR(subset)),
  }
  if (subset.length < SMALL_SAMPLE) s.smallSample = true
  return s
}

function groupBy(trades: Trade[], keyOf: (t: Trade) => string | null | undefined, limit = 10): GroupStat[] {
  const map = new Map<string, Trade[]>()
  for (const t of trades) {
    const k = keyOf(t)?.trim()
    if (!k) continue
    if (!map.has(k)) map.set(k, [])
    map.get(k)!.push(t)
  }
  return [...map].map(([k, ts]) => statFor(k, ts)).sort((a, b) => b.trades - a.trades).slice(0, limit)
}

function mostCommon(values: (string | null | undefined)[]): string | null {
  const counts = new Map<string, number>()
  for (const v of values) if (v) counts.set(v, (counts.get(v) || 0) + 1)
  let best: string | null = null
  let n = 0
  for (const [k, c] of counts) if (c > n) { best = k; n = c }
  return best
}

const known = (v: string | null | undefined) => (v && v !== "UNKNOWN" ? v : null)
const mistakesOf = (t: Trade) => [...new Set([...(t.mistakeTags || []), ...(t.mistakes || [])])]
const score = (v: number | undefined | null) => (v && v >= 1 && v <= 10 ? v : null)

/** Pearson correlation; null when there are too few points or no variance. */
export function correlation(xs: number[], ys: number[]): number | null {
  const n = xs.length
  if (n < 5 || n !== ys.length) return null
  const mx = xs.reduce((a, b) => a + b, 0) / n
  const my = ys.reduce((a, b) => a + b, 0) / n
  let num = 0, dx = 0, dy = 0
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my)
    dx += (xs[i] - mx) ** 2
    dy += (ys[i] - my) ** 2
  }
  return dx && dy ? r2(num / Math.sqrt(dx * dy)) : null
}

function streaks(tradesNewestFirst: Trade[]) {
  const ordered = [...tradesNewestFirst].sort((a, b) => new Date(a.entryTime).getTime() - new Date(b.entryTime).getTime())
  let maxWinStreak = 0
  let maxLossStreak = 0
  let curType: "win" | "loss" | null = null
  let curCount = 0

  for (const t of ordered) {
    const res = calcResult(t)
    if (res !== "win" && res !== "loss") continue
    if (res === curType) {
      curCount++
    } else {
      curType = res
      curCount = 1
    }
    if (res === "win") maxWinStreak = Math.max(maxWinStreak, curCount)
    else maxLossStreak = Math.max(maxLossStreak, curCount)
  }
  return {
    currentStreak: curType ? { type: curType, count: curCount } : null,
    maxWinStreak,
    maxLossStreak,
  }
}

/* ---------- live snapshot (used for UI KPI strip even before generating) ---------- */

export interface InsightsSnapshot {
  closedTrades: number
  wins: number
  losses: number
  breakevens: number
  winRatePct: number
  netPnl: number
  profitFactor: number | null
  totalR: number
  bestSymbol: { symbol: string; netPnl: number; trades: number; winRatePct: number } | null
  worstSymbol: { symbol: string; netPnl: number; trades: number; winRatePct: number } | null
  bestSession: { session: string; netPnl: number; trades: number; winRatePct: number } | null
  currentStreak: { type: "win" | "loss"; count: number } | null
  from: string | null
  to: string | null
}

export function buildLiveSnapshot(trades: Trade[]): InsightsSnapshot {
  const m = calculateMetrics(trades as any)
  const times = trades.map(t => new Date(t.entryTime).getTime()).filter(Number.isFinite)
  const bySymbol = groupBy(trades, t => t.symbol, 20).filter(g => g.netPnl != null)
  const sortedSymbols = [...bySymbol].sort((a, b) => (b.netPnl ?? 0) - (a.netPnl ?? 0))
  const bySession = groupBy(trades, t => known(t.session), 10).filter(g => g.netPnl != null)
  const bestSessionRow = [...bySession].sort((a, b) => (b.netPnl ?? 0) - (a.netPnl ?? 0))[0]
  const st = streaks(trades)

  return {
    closedTrades: m.closedTrades,
    wins: m.wins,
    losses: m.losses,
    breakevens: m.breakevens,
    winRatePct: r2(m.winRateExcludingBreakevens) ?? 0,
    netPnl: r2(m.netPnl) ?? 0,
    profitFactor: r2(m.profitFactor),
    totalR: r2(m.totalR) ?? 0,
    bestSymbol: sortedSymbols[0]
      ? { symbol: sortedSymbols[0].key, netPnl: sortedSymbols[0].netPnl ?? 0, trades: sortedSymbols[0].trades, winRatePct: sortedSymbols[0].winRatePct }
      : null,
    worstSymbol: sortedSymbols.length > 1
      ? {
          symbol: sortedSymbols[sortedSymbols.length - 1].key,
          netPnl: sortedSymbols[sortedSymbols.length - 1].netPnl ?? 0,
          trades: sortedSymbols[sortedSymbols.length - 1].trades,
          winRatePct: sortedSymbols[sortedSymbols.length - 1].winRatePct,
        }
      : null,
    bestSession: bestSessionRow
      ? { session: bestSessionRow.key, netPnl: bestSessionRow.netPnl ?? 0, trades: bestSessionRow.trades, winRatePct: bestSessionRow.winRatePct }
      : null,
    currentStreak: st.currentStreak,
    from: times.length ? new Date(Math.min(...times)).toISOString().slice(0, 10) : null,
    to: times.length ? new Date(Math.max(...times)).toISOString().slice(0, 10) : null,
  }
}

/* ---------- summary ---------- */

/**
 * Aggregated statistics for the model. `trades` must already be the closed
 * trades to analyse; `timeZone` is the trader's browser zone, used to match
 * trades to discipline-log days.
 */
export function buildTradeSummary(trades: Trade[], logs: DisciplineEntry[], timeZone?: string) {
  const m = calculateMetrics(trades as any)
  const times = trades.map(t => new Date(t.entryTime).getTime()).filter(Number.isFinite)
  const orderedNewest = [...trades].sort((a, b) => new Date(b.entryTime).getTime() - new Date(a.entryTime).getTime())
  const st = streaks(orderedNewest)

  const recentSlice = orderedNewest.slice(0, Math.min(10, orderedNewest.length))
  const priorSlice = orderedNewest.slice(Math.min(10, orderedNewest.length))

  // Performance
  const performance = {
    bySession: groupBy(trades, t => t.session),
    byDirection: groupBy(trades, t => (t.direction === "buy" ? "Buy" : t.direction === "sell" ? "Sell" : null)),
    bySymbol: groupBy(trades, t => t.symbol, 8),
    byWeekday: groupBy(trades, t => localWeekday(t.entryTime, timeZone), 7),
    byEmotionalState: getEmotionalAnalytics(trades).slice(0, 8).map(e => ({
      key: e.emotion, trades: e.trades, winRatePct: e.winRate, netPnl: r2(e.netPnl), ...(e.trades < SMALL_SAMPLE ? { smallSample: true } : {}),
    })),
    byKillZone: groupBy(trades, t => t.killZone),
    recentForm: {
      last10: recentSlice.length ? statFor("last 10 trades", recentSlice) : null,
      earlier: priorSlice.length ? statFor("earlier trades", priorSlice) : null,
      ...st,
    },
  }

  // Risk & trade-frequency discipline
  const withSl = trades.filter(t => Number(t.stopLoss) > 0)
  const withoutSl = trades.filter(t => !(Number(t.stopLoss) > 0))
  const rValues = trades.map(t => ({ res: calcResult(t), r: rMultiple(t) })).filter((x): x is { res: "win" | "loss" | "breakeven"; r: number } => x.r != null)
  const winRs = rValues.filter(x => x.res === "win").map(x => x.r)
  const lossRs = rValues.filter(x => x.res === "loss").map(x => x.r)

  const dayMap = new Map<string, Trade[]>()
  for (const t of trades) {
    const day = localDateKey(t.entryTime, timeZone)
    if (!dayMap.has(day)) dayMap.set(day, [])
    dayMap.get(day)!.push(t)
  }
  const normalDays = [...dayMap.values()].filter(ts => ts.length <= 3).flat()
  const heavyDays = [...dayMap.values()].filter(ts => ts.length >= 4).flat()

  const risk = {
    tradesWithStopLoss: withSl.length,
    tradesWithoutStopLoss: withoutSl.length,
    withoutStopLossStat: withoutSl.length ? statFor("no stop loss", withoutSl) : null,
    avgWinR: r2(avg(winRs) ?? NaN),
    avgLossR: r2(avg(lossRs) ?? NaN),
    largestWinR: winRs.length ? r2(Math.max(...winRs)) : null,
    largestLossR: lossRs.length ? r2(Math.min(...lossRs)) : null,
    daysWith1to3Trades: normalDays.length ? statFor("1-3 trades/day", normalDays) : null,
    daysWith4PlusTrades: heavyDays.length ? statFor("4+ trades/day", heavyDays) : null,
  }

  // Mistakes, and when they happen
  const withMistakes = trades.filter(t => mistakesOf(t).length > 0)
  const clean = trades.filter(t => mistakesOf(t).length === 0)
  const byMistake = new Map<string, Trade[]>()
  for (const t of withMistakes) for (const tag of mistakesOf(t)) {
    if (!byMistake.has(tag)) byMistake.set(tag, [])
    byMistake.get(tag)!.push(t)
  }
  const mistakes = {
    tradesWithMistakes: withMistakes.length ? statFor("with mistakes", withMistakes) : null,
    tradesWithoutMistakes: clean.length ? statFor("no mistakes", clean) : null,
    byMistake: [...byMistake]
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 8)
      .map(([tag, ts]) => ({
        ...statFor(tag, ts),
        mostCommonSession: mostCommon(ts.map(t => t.session)),
        mostCommonEmotion: mostCommon(ts.flatMap(t => t.emotionTags || [])),
        mostCommonSymbol: mostCommon(ts.map(t => t.symbol)),
      })),
  }

  // Setups
  const setups = {
    byStrategy: groupBy(trades, t => t.strategy),
    byEntryModel: groupBy(trades, t => known(t.entryModel)),
    byHtfBias: groupBy(trades, t => known(t.htfBias)),
  }

  // Emotions: 1 = calm, 10 = extreme (as in the trade form)
  const scored = trades.filter(t => score(t.emotionBefore) != null)
  const intensity = (v: number) => (v <= 3 ? "Calm (1-3)" : v <= 6 ? "Moderate (4-6)" : "High (7-10)")
  const resultAvg = (field: "emotionBefore" | "emotionAfter", result: "win" | "loss") =>
    r2(avg(trades.filter(t => calcResult(t) === result).map(t => score(t[field])).filter((v): v is number => v != null)) ?? NaN)
  const emotions = {
    tradesWithEmotionScores: scored.length,
    scale: "1 = calm, 10 = extreme",
    avgEmotionBefore: { wins: resultAvg("emotionBefore", "win"), losses: resultAvg("emotionBefore", "loss") },
    avgEmotionAfter: { wins: resultAvg("emotionAfter", "win"), losses: resultAvg("emotionAfter", "loss") },
    byEmotionBeforeIntensity: groupBy(scored, t => intensity(score(t.emotionBefore)!)),
    byEmotionTag: performance.byEmotionalState,
  }

  // Discipline: approximate, matched by the trade's local calendar day
  const logByDate = new Map(logs.map(l => [l.date, l]))
  const tradesByDay = new Map<string, Trade[]>()
  for (const t of trades) {
    const day = localDateKey(t.entryTime, timeZone)
    if (!logByDate.has(day)) continue
    if (!tradesByDay.has(day)) tradesByDay.set(day, [])
    tradesByDay.get(day)!.push(t)
  }
  const days = [...tradesByDay].map(([date, ts]) => ({ log: logByDate.get(date)!, trades: ts, pnl: pnlOf(ts) }))
  const daysStat = (subset: typeof days) => {
    if (!subset.length) return null
    const { key: _key, ...stat } = statFor("", subset.flatMap(d => d.trades))
    return { days: subset.length, ...stat }
  }
  const control = (c: number) => (c <= 4 ? "Low (1-4)" : c <= 7 ? "Medium (5-7)" : "High (8-10)")
  const discipline = {
    approximate: "Matched by each trade's calendar day in the trader's time zone; may vary by timezone.",
    loggedDays: logs.length,
    daysWithTradesAndLog: days.length,
    followedRules: daysStat(days.filter(d => d.log.followedRules)),
    brokeRules: daysStat(days.filter(d => !d.log.followedRules)),
    byEmotionalControl: ["Low (1-4)", "Medium (5-7)", "High (8-10)"]
      .map(k => ({ bucket: k, stat: daysStat(days.filter(d => control(d.log.emotionalControl) === k)) }))
      .filter(b => b.stat),
    emotionalControlVsDailyPnlCorrelation: correlation(days.map(d => d.log.emotionalControl), days.map(d => d.pnl)),
  }

  return {
    overview: {
      closedTrades: m.closedTrades,
      wins: m.wins,
      losses: m.losses,
      breakevens: m.breakevens,
      winRatePct: r2(m.winRateExcludingBreakevens),
      netPnl: r2(m.netPnl),
      profitFactor: r2(m.profitFactor),
      expectancyPerTrade: r2(m.expectancyPerClosed),
      totalR: r2(m.totalR),
      avgWinner: r2(m.averageWinner),
      avgLoser: r2(m.averageLoser),
      largestWinner: r2(m.largestWinner),
      largestLoser: r2(m.largestLoser),
      from: times.length ? new Date(Math.min(...times)).toISOString().slice(0, 10) : null,
      to: times.length ? new Date(Math.max(...times)).toISOString().slice(0, 10) : null,
      notes: "Win rates exclude breakevens. Money is in account currency. smallSample = fewer than 3 trades.",
    },
    performance,
    risk,
    mistakes,
    setups,
    emotions,
    discipline,
  }
}

export type TradeSummary = ReturnType<typeof buildTradeSummary>

/* ---------- prompt ---------- */

export function buildMessages(summary: TradeSummary) {
  const system = `You are an elite trading performance coach auditing one trader's journal statistics.
You receive pre-computed statistics as JSON. Rules:
- Only quote numbers that appear in the data. Never calculate, estimate or invent statistics.
- Groups marked smallSample have too few trades to draw conclusions; say so instead of over-reading them.
- If a section has no data, say what the trader should start logging to unlock it.
- Discipline figures are approximate (matched by calendar day); mention that when you use them.
- Focus on the trader's behaviour, risk, execution and process. Never predict markets or recommend specific trades.
- Be specific, direct and concise. Each bullet is one crisp sentence.

Respond with a single JSON object, no markdown, matching this exact shape:
{
  "summary": "2-3 sentence executive diagnosis of the trader's current edge and main bottleneck",
  "coachScore": {
    "overall": 0-100 integer,
    "edge": 0-100 integer,
    "discipline": 0-100 integer,
    "risk": 0-100 integer,
    "consistency": 0-100 integer,
    "grade": "letter grade like A-, B+, C, D",
    "verdict": "one crisp sentence summarising their current tier"
  },
  "keepDoing": [ { "title": "short edge to press", "detail": "why, citing the data" } ],
  "stopDoing": [ { "title": "short leak to cut", "detail": "why, citing the data" } ],
  "nextSessionPlan": {
    "focus": "one clear priority for the next session",
    "ruleToFollow": "single non-negotiable process rule",
    "maxTradesSuggestion": "e.g. Cap at 3 trades/day (citing day-frequency stats if present)",
    "avoidWindow": "session, weekday or condition to skip or size down, or null if none"
  },
  "performance": { "headline": "...", "tone": "positive|negative|neutral", "keyMetric": "short 2-4 word stat badge", "points": ["..."], "action": "one immediate rule" },
  "mistakes":    { "headline": "...", "tone": "...", "keyMetric": "...", "points": ["..."], "action": "..." },
  "setups":      { "headline": "...", "tone": "...", "keyMetric": "...", "points": ["..."], "action": "..." },
  "emotions":    { "headline": "...", "tone": "...", "keyMetric": "...", "points": ["..."], "action": "..." },
  "discipline":  { "headline": "...", "tone": "...", "keyMetric": "...", "points": ["..."], "action": "..." },
  "recommendations": [ { "title": "short action", "impact": "high|medium", "metric": "short target e.g. Win Rate or Risk Control", "detail": "why, citing the data" } ]
}
Guidance:
- performance covers win rate/P&L by session, weekday, direction, symbol, recent form vs earlier trades, and streaks.
- mistakes covers the costliest mistakes and when/where they happen.
- setups covers the best and worst strategies, entry models and HTF bias.
- emotions covers emotionBefore/After scores and emotional tags versus results.
- discipline covers rule-following, emotional control correlation (note approximate matching), stop-loss usage and overtrading days (4+ trades/day vs 1-3).
- Give 2-4 points per section, 2-3 keepDoing items, 2-3 stopDoing items, and exactly 3 recommendations (highest impact first).`

  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: `Statistics for my last ${summary.overview.closedTrades} closed trades:\n${JSON.stringify(summary)}` },
  ]
}

/* ---------- response ---------- */

const text = (max: number) => z.string().trim().min(1).transform(s => s.slice(0, max))
const optText = (max: number) => z.string().trim().transform(s => s.slice(0, max)).optional().catch(undefined)
const clampScore = z.coerce.number().finite().transform(n => Math.max(0, Math.min(100, Math.round(n))))

const Section = z.object({
  headline: text(160),
  tone: z.enum(["positive", "negative", "neutral"]).catch("neutral"),
  keyMetric: optText(48),
  // Blank bullets are dropped rather than failing the whole response.
  points: z.array(z.string()).transform(p => p.map(x => x.trim().slice(0, 400)).filter(Boolean).slice(0, 5)),
  action: optText(240),
})

const CoachScore = z.object({
  overall: clampScore,
  edge: clampScore,
  discipline: clampScore,
  risk: clampScore,
  consistency: clampScore,
  grade: text(6),
  verdict: text(200),
}).optional().catch(undefined)

const BulletPair = z.object({
  title: text(100),
  detail: text(300),
})

const NextSessionPlan = z.object({
  focus: text(220),
  ruleToFollow: text(220),
  maxTradesSuggestion: text(140),
  avoidWindow: z.string().trim().nullable().optional().transform(v => (v ? v.slice(0, 140) : null)).catch(null),
}).optional().catch(undefined)

export const InsightsSchema = z.object({
  summary: text(700),
  coachScore: CoachScore,
  keepDoing: z.array(BulletPair).optional().transform(a => (a ? a.slice(0, 3) : undefined)).catch(undefined),
  stopDoing: z.array(BulletPair).optional().transform(a => (a ? a.slice(0, 3) : undefined)).catch(undefined),
  nextSessionPlan: NextSessionPlan,
  performance: Section,
  mistakes: Section,
  setups: Section,
  emotions: Section,
  discipline: Section,
  recommendations: z
    .array(z.object({
      title: text(120),
      impact: z.enum(["high", "medium"]).optional().catch(undefined),
      metric: optText(48),
      detail: text(500),
    }))
    .min(1)
    .transform(r => r.slice(0, 3)),
})

export type Insights = z.infer<typeof InsightsSchema>
export type InsightSectionKey = "performance" | "mistakes" | "setups" | "emotions" | "discipline"

export type AiErrorCode = "NO_API_KEY" | "KEY_REJECTED" | "RATE_LIMITED"

/** What GET/POST /api/ai/insights return. */
export interface InsightsResponse {
  /** Whether the user has saved a Groq API key in Settings. */
  hasApiKey: boolean
  insights: Insights | null
  model: string | null
  tradeCount: number
  generatedAt: string | null
  /** When the next generation is allowed (ISO), if still cooling down. */
  cooldownUntil: string | null
  /** Live stats computed from the user's current closed trades. */
  snapshot?: InsightsSnapshot | null
  /** Closed trades recorded after `generatedAt` (so the UI can suggest refreshing). */
  newTradesSince?: number
}
