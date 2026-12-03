// AI trade insights: everything that doesn't touch the network or database.
//
// Statistics are computed here with the same helpers the Analytics page uses,
// and only this aggregated summary is sent to the model. The model writes the
// narrative; it never sees raw trades, notes or account details, and it is told
// not to compute numbers of its own.
import { z } from "zod"
import type { Trade } from "@/context/dashboard-context"
import { getEmotionalAnalytics } from "./analytics"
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

/* ---------- summary ---------- */

/**
 * Aggregated statistics for the model. `trades` must already be the closed
 * trades to analyse; `timeZone` is the trader's browser zone, used to match
 * trades to discipline-log days.
 */
export function buildTradeSummary(trades: Trade[], logs: DisciplineEntry[], timeZone?: string) {
  const m = calculateMetrics(trades as any)
  const times = trades.map(t => new Date(t.entryTime).getTime()).filter(Number.isFinite)

  // Performance
  const performance = {
    bySession: groupBy(trades, t => t.session),
    byDirection: groupBy(trades, t => (t.direction === "buy" ? "Buy" : t.direction === "sell" ? "Sell" : null)),
    bySymbol: groupBy(trades, t => t.symbol, 8),
    byEmotionalState: getEmotionalAnalytics(trades).slice(0, 8).map(e => ({
      key: e.emotion, trades: e.trades, winRatePct: e.winRate, netPnl: r2(e.netPnl), ...(e.trades < SMALL_SAMPLE ? { smallSample: true } : {}),
    })),
    byKillZone: groupBy(trades, t => t.killZone),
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
    mistakes,
    setups,
    emotions,
    discipline,
  }
}

export type TradeSummary = ReturnType<typeof buildTradeSummary>

/* ---------- prompt ---------- */

export function buildMessages(summary: TradeSummary) {
  const system = `You are a trading performance coach reviewing one trader's journal statistics.
You receive pre-computed statistics as JSON. Rules:
- Only quote numbers that appear in the data. Never calculate, estimate or invent statistics.
- Groups marked smallSample have too few trades to draw conclusions; say so instead of over-reading them.
- If a section has no data, say what the trader should start logging to unlock it.
- Discipline figures are approximate (matched by calendar day); mention that when you use them.
- Focus on the trader's behaviour and process. Never predict markets or recommend specific trades.
- Be specific, direct and brief. Each point is one sentence.

Respond with a single JSON object, no markdown, exactly this shape:
{
  "summary": "2-3 sentence overall read",
  "performance": { "headline": "...", "tone": "positive|negative|neutral", "points": ["..."] },
  "mistakes":    { "headline": "...", "tone": "...", "points": ["..."] },
  "setups":      { "headline": "...", "tone": "...", "points": ["..."] },
  "emotions":    { "headline": "...", "tone": "...", "points": ["..."] },
  "discipline":  { "headline": "...", "tone": "...", "points": ["..."] },
  "recommendations": [ { "title": "short action", "detail": "why, citing the data" } ]
}
performance covers win rate by session, direction, symbol and emotional state. mistakes covers the most common mistakes and when they happen. setups covers the best and worst strategies, entry models and HTF bias. emotions covers emotionBefore/After versus results. discipline covers rule-following and emotional control versus profitability.
Give 2-4 points per section and exactly 3 recommendations, most impactful first.`

  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: `Statistics for my last ${summary.overview.closedTrades} closed trades:\n${JSON.stringify(summary)}` },
  ]
}

/* ---------- response ---------- */

const text = (max: number) => z.string().trim().min(1).transform(s => s.slice(0, max))

const Section = z.object({
  headline: text(160),
  tone: z.enum(["positive", "negative", "neutral"]).catch("neutral"),
  // Blank bullets are dropped rather than failing the whole response.
  points: z.array(z.string()).transform(p => p.map(x => x.trim().slice(0, 400)).filter(Boolean).slice(0, 5)),
})

export const InsightsSchema = z.object({
  summary: text(700),
  performance: Section,
  mistakes: Section,
  setups: Section,
  emotions: Section,
  discipline: Section,
  recommendations: z.array(z.object({ title: text(120), detail: text(500) })).min(1).transform(r => r.slice(0, 3)),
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
}
