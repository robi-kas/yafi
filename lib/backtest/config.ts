// Backtest setup: the form, the saved setups and the API all share this schema.
import { z } from "zod"

export const TIMEFRAMES = ["M15", "M30", "H1", "H4", "D1"] as const
export type Timeframe = (typeof TIMEFRAMES)[number]
export const TIMEFRAME_SECONDS: Record<Timeframe, number> = { M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 }

export const RANGE_PRESETS = ["3M", "6M", "1Y", "2Y", "custom"] as const
export const SESSION_FILTERS = ["any", "london", "newyork", "asian", "overlap"] as const
export type SessionFilter = (typeof SESSION_FILTERS)[number]
export const SESSION_LABELS: Record<SessionFilter, string> = {
  any: "Any session", london: "London", newyork: "New York", asian: "Asian", overlap: "London-NY overlap",
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

export const BacktestConfigSchema = z.object({
  name: z.string().trim().max(80).default(""),
  symbol: z.string().trim().min(1, "Pick a symbol").max(20).transform(s => s.toUpperCase()),
  timeframe: z.enum(TIMEFRAMES).default("H1"),
  range: z
    .object({ preset: z.enum(RANGE_PRESETS).default("6M"), from: isoDate.optional(), to: isoDate.optional() })
    .refine(r => r.preset !== "custom" || (r.from && r.to && r.from < r.to), "Pick a start date before the end date")
    .default({ preset: "6M" }),
  startingBalance: z.number().positive().max(1e9).default(10_000),
  riskPct: z.number().positive().max(100).default(1),

  direction: z.enum(["buy", "sell", "both"]).default("both"),
  session: z.enum(SESSION_FILTERS).default("any"),
  days: z.array(z.number().int().min(1).max(5)).min(1, "Pick at least one day").default([1, 2, 3, 4, 5]),
  entryType: z.enum(["open", "breakout", "pullback"]).default("breakout"),

  stopLoss: z.object({ mode: z.enum(["pips", "atr"]), value: z.number().positive().max(100_000) }).default({ mode: "atr", value: 1.5 }),
  takeProfit: z.object({ mode: z.enum(["pips", "rr"]), value: z.number().positive().max(100_000) }).default({ mode: "rr", value: 2 }),
  maxTradesPerDay: z.number().int().min(0).max(50).default(0), // 0 = unlimited
  maxDailyLossPct: z.number().min(0).max(100).default(0), // 0 = off
  trailing: z.object({ enabled: z.boolean(), pips: z.number().positive().max(100_000) }).default({ enabled: false, pips: 20 }),

  killZoneOnly: z.boolean().default(false),
  avoidNews: z.boolean().default(false),
  minAtrPips: z.number().min(0).max(100_000).default(0), // 0 = off
})

export type BacktestConfig = z.infer<typeof BacktestConfigSchema>
export type BacktestConfigInput = z.input<typeof BacktestConfigSchema>

export const defaultConfig = (overrides: Partial<BacktestConfigInput> = {}): BacktestConfig =>
  BacktestConfigSchema.parse({ symbol: "EURUSD", ...overrides })

/** Concrete [from, to) window for a config, in UTC. */
export function resolveRange(range: BacktestConfig["range"], now = new Date()): { from: Date; to: Date } {
  if (range.preset === "custom" && range.from && range.to) {
    const to = new Date(`${range.to}T00:00:00Z`)
    to.setUTCDate(to.getUTCDate() + 1) // inclusive end date
    return { from: new Date(`${range.from}T00:00:00Z`), to }
  }
  const months = { "3M": 3, "6M": 6, "1Y": 12, "2Y": 24, custom: 6 }[range.preset]
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, now.getUTCDate()))
  return { from, to: now }
}
