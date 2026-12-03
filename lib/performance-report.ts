// Weekly / monthly performance PDF report (client-side, jsPDF).
//
// buildReportData() picks the period's trades and runs the shared analytics
// helpers on them; renderReportPdf() only lays the numbers out. No metric is
// calculated in this file.
import type { Trade } from "@/context/dashboard-context"
import type { Insights } from "@/lib/ai-insights"
import {
  getAllMetrics, getSessionPerformance, getPerformanceBySymbol, getStrategyPerformance,
  getEquityCurveData, getSharpeRatio,
  type SessionStat, type SymbolStat, type StrategyStat, type EquityCurvePoint,
} from "@/lib/analytics"
import { calculateMetrics, isClosedTrade } from "@/lib/trading-metrics"

/* ---------- period ---------- */

export type ReportRange = "week" | "month" | "last-month" | "all"

export const REPORT_RANGES: { value: ReportRange; label: string }[] = [
  { value: "week", label: "This Week" },
  { value: "month", label: "This Month" },
  { value: "last-month", label: "Last Month" },
  { value: "all", label: "All Time" },
]

export interface ReportPeriod {
  range: ReportRange
  label: string
  /** Inclusive start (local midnight); null for all time. */
  start: Date | null
  /** Exclusive end. */
  end: Date
}

/** Calendar periods in the user's local time; weeks start on Monday. */
export function resolvePeriod(range: ReportRange, now = new Date()): ReportPeriod {
  const y = now.getFullYear()
  const m = now.getMonth()
  const label = REPORT_RANGES.find(r => r.value === range)!.label
  switch (range) {
    case "week": {
      const start = new Date(y, m, now.getDate() - ((now.getDay() + 6) % 7))
      return { range, label, start, end: new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7) }
    }
    case "month":
      return { range, label, start: new Date(y, m, 1), end: new Date(y, m + 1, 1) }
    case "last-month":
      return { range, label, start: new Date(y, m - 1, 1), end: new Date(y, m, 1) }
    case "all":
      return { range, label, start: null, end: new Date(now.getTime() + 1) }
  }
}

/* ---------- data ---------- */

/** A trade belongs to the period it was closed in. */
const closedAt = (t: Trade) => new Date(t.exitTime || t.entryTime).getTime()

export interface ReportData {
  period: ReportPeriod
  /** First / last close time of the trades included (null if none). */
  firstTrade: Date | null
  lastTrade: Date | null
  metrics: ReturnType<typeof getAllMetrics>
  maxDrawdown: number
  maxDrawdownPct: number
  sharpe: number | null
  sessions: SessionStat[]
  symbols: SymbolStat[]
  strategies: StrategyStat[]
  equity: EquityCurvePoint[]
  startingBalance: number
}

/**
 * @param totalDeposit account capital (as on the Analytics page); the period's
 *   starting balance adds the P&L of trades closed before the period.
 */
export function buildReportData(allTrades: Trade[], period: ReportPeriod, totalDeposit: number): ReportData {
  const closed = allTrades.filter(isClosedTrade)
  const startMs = period.start?.getTime() ?? -Infinity
  const endMs = period.end.getTime()
  const trades = closed.filter(t => closedAt(t) >= startMs && closedAt(t) < endMs)
  const before = closed.filter(t => closedAt(t) < startMs)
  const startingBalance = totalDeposit + before.reduce((s, t) => s + (t.profitLoss || 0), 0)
  const m = calculateMetrics(trades as any, startingBalance)
  const times = trades.map(closedAt)

  return {
    period,
    firstTrade: times.length ? new Date(Math.min(...times)) : null,
    lastTrade: times.length ? new Date(Math.max(...times)) : null,
    metrics: getAllMetrics(trades),
    maxDrawdown: m.maxDrawdown,
    maxDrawdownPct: m.maxDrawdownPct,
    sharpe: getSharpeRatio(trades, startingBalance),
    sessions: getSessionPerformance(trades),
    symbols: getPerformanceBySymbol(trades),
    strategies: getStrategyPerformance(trades),
    equity: getEquityCurveData(trades, startingBalance),
    startingBalance,
  }
}

/* ---------- formatting ---------- */

/**
 * jsPDF's built-in Helvetica only covers Latin-1 / WinAnsi. Map common
 * typography (AI text often has non-breaking hyphens, arrows, etc.) and drop
 * anything else so it can't render as garbage.
 */
export function pdfSafe(s: string): string {
  return s
    .replace(/[\u2010-\u2015\u2212]/g, "-") // hyphens, dashes, minus
    .replace(/[\u2018\u2019\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201F]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/[\u2192\u27A1]/g, "->")
    .replace(/\u2190/g, "<-")
    .replace(/\u2264/g, "<=")
    .replace(/\u2265/g, ">=")
    .replace(/\u2248/g, "~")
    .replace(/[\u00A0\u2007\u2009\u202F]/g, " ")
    // Keep printable ASCII, Latin-1 (includes the middle dot) and the bullet.
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A1-\u00FF\u2022]/g, "")
}

const money = (n: number, sign = false) => {
  const abs = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return n < 0 ? `-$${abs}` : `${sign && n > 0 ? "+" : ""}$${abs}`
}
const pct = (n: number) => `${n.toFixed(1)}%`
const pf = (n: number) => (n === Infinity ? "Inf" : n ? n.toFixed(2) : "-")
const signedR = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}R`
const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })

export function periodSubtitle(data: ReportData): string {
  const { period } = data
  if (period.start) return `${day(period.start)} - ${day(new Date(period.end.getTime() - 1))}`
  return data.firstTrade && data.lastTrade ? `${day(data.firstTrade)} - ${day(data.lastTrade)}` : "No trades yet"
}

/* ---------- PDF ---------- */

type RGB = [number, number, number]
const C = {
  bg: [10, 10, 10] as RGB, // #0a0a0a
  card: [20, 20, 22] as RGB,
  line: [40, 40, 44] as RGB,
  text: [237, 237, 238] as RGB,
  muted: [150, 150, 158] as RGB,
  brand: [106, 214, 47] as RGB,
  profit: [74, 222, 128] as RGB,
  loss: [248, 113, 113] as RGB,
}
const tone = (n: number): RGB => (n > 0 ? C.profit : n < 0 ? C.loss : C.text)

export interface ReportExtras {
  email?: string | null
  /** PNG data URL of the YAFI logo mark. */
  logo?: string | null
  /** PNG data URL of the equity chart, with its pixel size. */
  equityChart?: { dataUrl: string; width: number; height: number } | null
  /** From the cached AI insights; the section is skipped when absent. */
  ai?: { recommendations: Insights["recommendations"]; generatedAt: string | null; tradeCount: number } | null
  generatedAt?: Date
}

export async function renderReportPdf(data: ReportData, extras: ReportExtras = {}) {
  const { jsPDF } = await import("jspdf")
  const { default: autoTable } = await import("jspdf-autotable")

  const doc = new jsPDF({ unit: "mm", format: "a4" })
  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  const M = 16 // page margin
  const FOOTER = 14
  const generatedAt = extras.generatedAt ?? new Date()

  // Dark background on every page, painted before anything else is drawn.
  const paint = () => {
    doc.setFillColor(...C.bg)
    doc.rect(0, 0, W, H, "F")
  }
  paint()
  ;(doc.internal as any).events.subscribe("addPage", paint)

  const text = (s: string, x: number, y: number, o: { size?: number; color?: RGB; bold?: boolean; align?: "left" | "right" | "center"; maxWidth?: number } = {}) => {
    doc.setFont("helvetica", o.bold ? "bold" : "normal")
    doc.setFontSize(o.size ?? 10)
    doc.setTextColor(...(o.color ?? C.text))
    doc.text(pdfSafe(s), x, y, { align: o.align, maxWidth: o.maxWidth })
  }
  const heading = (title: string, y: number, sub?: string) => {
    doc.setFillColor(...C.brand)
    doc.rect(M, y - 4.2, 1.2, 5.2, "F")
    text(title, M + 4, y, { size: 13, bold: true })
    if (sub) text(sub, W - M, y, { size: 8, color: C.muted, align: "right" })
    return y + 6
  }
  const ensureSpace = (y: number, needed: number) => {
    if (y + needed <= H - FOOTER - 4) return y
    doc.addPage()
    return M + 6
  }

  /* 1. Cover */
  doc.setFillColor(...C.brand)
  doc.rect(0, 0, W, 2, "F")
  if (extras.logo) doc.addImage(extras.logo, "PNG", M, 34, 22, 22)
  text("YAFI Journal", M + (extras.logo ? 27 : 0), 43, { size: 16, bold: true })
  text("Trading journal & performance analytics", M + (extras.logo ? 27 : 0), 50, { size: 9, color: C.muted })

  text("Performance Report", M, 100, { size: 30, bold: true })
  text(data.period.label, M, 112, { size: 16, color: C.brand, bold: true })
  text(periodSubtitle(data), M, 120, { size: 11, color: C.muted })

  // Headline strip
  const m = data.metrics
  const strip = [
    { label: "NET P&L", value: money(m.totalPnl, true), color: tone(m.totalPnl) },
    { label: "WIN RATE", value: pct(m.winRate), color: C.text },
    { label: "TRADES", value: String(m.totalTrades), color: C.text },
  ]
  const sw = (W - 2 * M - 8) / 3
  strip.forEach((s, i) => {
    const x = M + i * (sw + 4)
    doc.setFillColor(...C.card)
    doc.setDrawColor(...C.line)
    doc.roundedRect(x, 136, sw, 24, 2, 2, "FD")
    text(s.label, x + 5, 144, { size: 8, color: C.muted })
    text(s.value, x + 5, 154, { size: 15, bold: true, color: s.color })
  })

  const metaY = H - 60
  doc.setDrawColor(...C.line)
  doc.line(M, metaY - 8, W - M, metaY - 8)
  if (extras.email) {
    text("PREPARED FOR", M, metaY, { size: 8, color: C.muted })
    text(extras.email, M, metaY + 6, { size: 11 })
  }
  text("GENERATED", W / 2, metaY, { size: 8, color: C.muted })
  text(generatedAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }), W / 2, metaY + 6, { size: 11 })

  /* 2. Performance summary */
  doc.addPage()
  let y = heading("Performance summary", M + 6, `${m.totalTrades} closed trades`)
  const tiles: { label: string; value: string; color?: RGB; sub?: string }[] = [
    { label: "Total trades", value: String(m.totalTrades), sub: `${m.wins}W · ${m.losses}L · ${m.breakeven} BE` },
    { label: "Win rate", value: pct(m.winRate), sub: "Excludes breakevens" },
    { label: "Profit factor", value: pf(m.profitFactor), color: m.profitFactor >= 1 ? C.profit : m.profitFactor > 0 ? C.loss : C.text },
    { label: "Net P&L", value: money(m.totalPnl, true), color: tone(m.totalPnl), sub: `Net ${signedR(m.netR)}` },
    { label: "Avg win", value: money(m.avgWin), color: m.avgWin ? C.profit : C.text },
    { label: "Avg loss", value: money(-Math.abs(m.avgLoss)), color: m.avgLoss ? C.loss : C.text },
    { label: "Max drawdown", value: money(-data.maxDrawdown), color: data.maxDrawdown > 0 ? C.loss : C.text, sub: data.maxDrawdownPct ? pct(data.maxDrawdownPct) + " of peak" : undefined },
    { label: "Sharpe ratio", value: data.sharpe == null ? "-" : data.sharpe.toFixed(2), sub: "Per trade, not annualised" },
  ]
  const tw = (W - 2 * M - 3 * 4) / 4
  tiles.forEach((t, i) => {
    const x = M + (i % 4) * (tw + 4)
    const ty = y + Math.floor(i / 4) * 27
    doc.setFillColor(...C.card)
    doc.setDrawColor(...C.line)
    doc.roundedRect(x, ty, tw, 23, 2, 2, "FD")
    text(t.label, x + 4, ty + 6.5, { size: 7.5, color: C.muted })
    text(t.value, x + 4, ty + 14, { size: 12.5, bold: true, color: t.color ?? C.text })
    if (t.sub) text(t.sub, x + 4, ty + 19.5, { size: 6.5, color: C.muted })
  })
  y += 2 * 27 + 6

  // Shared dark table styling. Columns named in `pnlCols` are coloured by sign.
  const table = (head: string[], body: (string | number)[][], opts: { pnlCols?: number[]; tags?: (string | null)[]; colWidths?: Record<number, number> } = {}) => {
    autoTable(doc, {
      startY: y,
      margin: { left: M, right: M, bottom: FOOTER + 4 },
      head: [head],
      body: body.map(r => r.map(c => pdfSafe(String(c)))),
      theme: "plain",
      styles: { font: "helvetica", fontSize: 8.5, textColor: C.text, cellPadding: { top: 2.4, bottom: 2.4, left: 3, right: 3 }, lineColor: C.line },
      headStyles: { textColor: C.muted, fontStyle: "bold", fontSize: 7.5, fillColor: C.card },
      alternateRowStyles: { fillColor: [15, 15, 17] },
      columnStyles: Object.fromEntries(
        head.map((_, i) => [i, { halign: i === 0 ? "left" : "right", ...(opts.colWidths?.[i] ? { cellWidth: opts.colWidths[i] } : {}) }])
      ) as any,
      didParseCell: hook => {
        if (hook.section !== "body") return
        const raw = body[hook.row.index]?.[hook.column.index]
        if (opts.pnlCols?.includes(hook.column.index)) {
          const n = parseFloat(String(raw).replace(/[^0-9.-]/g, ""))
          if (!Number.isNaN(n)) hook.cell.styles.textColor = tone(n)
        }
        const tag = opts.tags?.[hook.row.index]
        if (hook.column.index === 0 && tag) {
          hook.cell.styles.textColor = tag === "BEST" ? C.profit : C.loss
          hook.cell.styles.fontStyle = "bold"
        }
      },
    })
    y = (doc as any).lastAutoTable.finalY + 10
  }
  const emptyNote = (msg: string) => {
    text(msg, M, y + 2, { size: 9, color: C.muted })
    y += 12
  }
  // Best first, worst last; tag them when there is more than one row.
  const tagsFor = (n: number) => Array.from({ length: n }, (_, i) => (n > 1 && i === 0 ? "BEST" : n > 1 && i === n - 1 ? "WORST" : null))
  const tagged = (name: string, tag: string | null) => (tag ? `${name}  (${tag.toLowerCase()})` : name)

  /* 3. Sessions */
  y = ensureSpace(y, 40)
  y = heading("Best / worst sessions", y, "Ranked by net P&L")
  const sessions = [...data.sessions].sort((a, b) => b.netPnl - a.netPnl)
  if (sessions.length) {
    const tags = tagsFor(sessions.length)
    table(
      ["Session", "Trades", "Win rate", "Profit factor", "Avg R", "Net P&L"],
      sessions.map((s, i) => [tagged(s.session, tags[i]), s.trades, pct(s.winRate), pf(s.profitFactor), signedR(s.avgRR), money(s.netPnl, true)]),
      { pnlCols: [4, 5], tags },
    )
  } else emptyNote("No session data for this period. Tag trades with a session when journaling to unlock this.")

  /* 4. Symbols */
  y = ensureSpace(y, 40)
  const symbols = data.symbols // already best -> worst by net P&L
  const shown = symbols.length > 10 ? [...symbols.slice(0, 5), ...symbols.slice(-5)] : symbols
  y = heading("Best / worst symbols", y, symbols.length > 10 ? `Top 5 and bottom 5 of ${symbols.length}` : "Ranked by net P&L")
  if (shown.length) {
    const tags = tagsFor(shown.length)
    table(
      ["Symbol", "Trades", "Win rate", "Profit factor", "Net R", "Net P&L"],
      shown.map((s, i) => [tagged(s.symbol, tags[i]), s.totalTrades, pct(s.winRate), pf(s.profitFactor), signedR(s.netR), money(s.netPnl, true)]),
      { pnlCols: [4, 5], tags },
    )
  } else emptyNote("No trades in this period.")

  /* 5. Strategies */
  y = ensureSpace(y, 40)
  y = heading("Strategy breakdown", y)
  if (data.strategies.length) {
    table(
      ["Strategy", "Trades", "Wins", "Losses", "Win rate", "Profit factor", "Net P&L"],
      data.strategies.map(s => [s.strategy, s.totalTrades, s.wins, s.losses, pct(s.winRate), pf(s.profitFactor), money(s.netPnl, true)]),
      { pnlCols: [6] },
    )
  } else emptyNote("No trades in this period.")

  /* 6. Equity curve */
  const chart = extras.equityChart
  const chartW = W - 2 * M
  const chartH = chart ? (chartW * chart.height) / chart.width : 0
  y = ensureSpace(y, (chart ? chartH : 10) + 12)
  y = heading("Equity curve", y, data.equity.length ? `Start ${money(data.startingBalance)} · End ${money(data.equity[data.equity.length - 1].balance)}` : undefined)
  if (chart && data.equity.length > 1) {
    doc.addImage(chart.dataUrl, "PNG", M, y, chartW, chartH)
    y += chartH + 10
  } else emptyNote("Not enough trades in this period to draw an equity curve.")

  /* 7. AI recommendations (only when cached insights exist) */
  const recs = extras.ai?.recommendations ?? []
  if (recs.length) {
    y = ensureSpace(y, 50)
    const when = extras.ai?.generatedAt ? new Date(extras.ai.generatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : null
    y = heading("Top 3 AI recommendations", y, `From your latest AI review${when ? ` (${when})` : ""}`)
    text(`Based on your last ${extras.ai?.tradeCount ?? ""} closed trades, not only this period. AI can be wrong.`, M, y, { size: 7.5, color: C.muted })
    y += 6
    recs.slice(0, 3).forEach((r, i) => {
      doc.setFont("helvetica", "normal")
      doc.setFontSize(9)
      const lines = doc.splitTextToSize(pdfSafe(r.detail), W - 2 * M - 16)
      const h = 10 + lines.length * 4.2
      y = ensureSpace(y, h + 4)
      doc.setFillColor(...C.card)
      doc.setDrawColor(...C.line)
      doc.roundedRect(M, y, W - 2 * M, h, 2, 2, "FD")
      doc.setFillColor(...C.brand)
      doc.circle(M + 6, y + 6, 3, "F")
      text(String(i + 1), M + 6, y + 7.1, { size: 8, bold: true, color: C.bg, align: "center" })
      text(r.title, M + 12, y + 7, { size: 10, bold: true })
      // Back to the font the lines were measured with.
      doc.setFont("helvetica", "normal")
      doc.setFontSize(9)
      doc.setTextColor(...C.muted)
      doc.text(lines, M + 12, y + 12.5)
      y += h + 4
    })
  }

  /* 8. Footer on every page */
  const pages = doc.getNumberOfPages()
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p)
    doc.setDrawColor(...C.line)
    doc.line(M, H - FOOTER, W - M, H - FOOTER)
    text("Generated by YAFI Journal · yafijournal.com", M, H - FOOTER + 6, { size: 7.5, color: C.muted })
    text(`Page ${p} of ${pages}`, W - M, H - FOOTER + 6, { size: 7.5, color: C.muted, align: "right" })
  }

  return doc
}
