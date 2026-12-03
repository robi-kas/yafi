import { describe, it, expect } from 'vitest'
import { getSharpeRatio, getStrategyPerformance, getAllMetrics } from '../lib/analytics'
import { buildReportData, resolvePeriod, pdfSafe, renderReportPdf } from '../lib/performance-report'

let n = 0
const trade = (o: Partial<any>) => ({
  id: `t${n++}`,
  symbol: 'EURUSD',
  market: 'forex',
  direction: 'buy',
  entryPrice: 1.1,
  stopLoss: 1.099,
  takeProfit: 1.103,
  lotSize: 1,
  exitPrice: 1.102,
  tradeStatus: 'closed',
  strategy: 'Breakout',
  tags: [],
  ...o,
}) as any

const local = (y: number, m: number, d: number, h = 12) => new Date(y, m, d, h).toISOString()

describe('report periods (local time, Monday weeks)', () => {
  it('this week runs Monday to next Monday, including on a Sunday', () => {
    const wed = resolvePeriod('week', new Date(2026, 11, 2, 15)) // Wed 2 Dec 2026
    expect(wed.start).toEqual(new Date(2026, 10, 30))
    expect(wed.end).toEqual(new Date(2026, 11, 7))
    const sun = resolvePeriod('week', new Date(2026, 11, 6, 23))
    expect(sun.start).toEqual(new Date(2026, 10, 30))
  })

  it('this month / last month, across a year boundary', () => {
    const now = new Date(2026, 0, 15)
    expect(resolvePeriod('month', now).start).toEqual(new Date(2026, 0, 1))
    expect(resolvePeriod('month', now).end).toEqual(new Date(2026, 1, 1))
    expect(resolvePeriod('last-month', now).start).toEqual(new Date(2025, 11, 1))
    expect(resolvePeriod('last-month', now).end).toEqual(new Date(2026, 0, 1))
    expect(resolvePeriod('all', now).start).toBeNull()
  })
})

describe('report data', () => {
  const trades = [
    trade({ profitLoss: 100, entryTime: local(2026, 9, 20), exitTime: local(2026, 9, 21) }), // October
    trade({ profitLoss: 200, entryTime: local(2026, 10, 30), exitTime: local(2026, 11, 1), session: 'London' }), // opened Nov, closed Dec
    trade({ profitLoss: -50, entryTime: local(2026, 11, 2), exitTime: local(2026, 11, 2), session: 'New York', symbol: 'XAUUSD', strategy: '' }),
    trade({ profitLoss: 75, entryTime: local(2026, 11, 3), exitTime: local(2026, 11, 3), session: 'London' }),
    trade({ profitLoss: 999, entryTime: local(2026, 11, 3), exitTime: undefined, exitPrice: undefined, tradeStatus: 'open' }),
  ]
  const period = resolvePeriod('month', new Date(2026, 11, 3))
  const data = buildReportData(trades, period, 1000)

  it('counts closed trades by close date and skips open ones', () => {
    expect(data.metrics.totalTrades).toBe(3)
    expect(data.metrics.totalPnl).toBe(225)
  })

  it('uses the shared analytics for the metrics', () => {
    const inPeriod = trades.slice(1, 4)
    expect(data.metrics).toEqual(getAllMetrics(inPeriod))
  })

  it('starts the equity curve from deposits plus earlier P&L', () => {
    expect(data.startingBalance).toBe(1100)
    expect(data.equity.at(-1)!.balance).toBe(1325)
    expect(data.maxDrawdown).toBe(50)
  })

  it('breaks down sessions, symbols and strategies', () => {
    expect(data.sessions.find(s => s.session === 'London')!.netPnl).toBe(275)
    expect(data.symbols[0].symbol).toBe('EURUSD')
    expect(data.strategies.map(s => s.strategy)).toEqual(['Breakout', 'No strategy'])
  })
})

describe('analytics additions', () => {
  it('Sharpe ratio: mean / sample sd of per-trade returns', () => {
    // Raw P&L 100, -50, 75: mean 41.67, sd 80.36 -> 0.5185
    const ts = [100, -50, 75].map((p, i) => trade({ profitLoss: p, entryTime: local(2026, 0, i + 1) }))
    expect(getSharpeRatio(ts)!).toBeCloseTo(0.5185, 3)
    // With a balance, returns are relative to the balance before each trade.
    const withBal = getSharpeRatio(ts, 1000)!
    const r = [100 / 1000, -50 / 1100, 75 / 1050]
    const mean = r.reduce((a, b) => a + b) / 3
    const sd = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / 2)
    expect(withBal).toBeCloseTo(mean / sd, 10)
  })

  it('Sharpe ratio is null without enough data or variation', () => {
    expect(getSharpeRatio([trade({ profitLoss: 10, entryTime: local(2026, 0, 1) })])).toBeNull()
    expect(getSharpeRatio([10, 10].map(p => trade({ profitLoss: p, entryTime: local(2026, 0, 1) })))).toBeNull()
  })

  it('strategy performance groups unnamed trades', () => {
    const s = getStrategyPerformance([trade({ profitLoss: 10, strategy: 'A' }), trade({ profitLoss: -5, strategy: undefined })])
    expect(s.map(x => [x.strategy, x.totalTrades])).toEqual([['A', 1], ['No strategy', 1]])
  })
})

describe('pdf rendering', () => {
  it('pdfSafe maps typography Helvetica cannot draw', () => {
    expect(pdfSafe('higher‑timeframe — “ok” → 5…')).toBe('higher-timeframe - "ok" -> 5...')
    expect(pdfSafe('café · 漢字')).toBe('café · ')
  })

  it('renders cover, sections and a footer on every page', async () => {
    const trades = Array.from({ length: 30 }, (_, i) =>
      trade({ profitLoss: i % 3 ? 40 : -25, entryTime: local(2026, 11, 1 + (i % 3), 9), exitTime: local(2026, 11, 1 + (i % 3), 10), session: ['London', 'New York', 'Asia'][i % 3], symbol: `SYM${i % 12}` }))
    const data = buildReportData(trades, resolvePeriod('month', new Date(2026, 11, 3)), 5000)
    const doc = await renderReportPdf(data, {
      email: 'trader@example.com',
      ai: { recommendations: [{ title: 'Cut FOMO', detail: 'Wait for the close — your FOMO trades lose.' }], generatedAt: new Date(2026, 11, 2).toISOString(), tradeCount: 30 },
      generatedAt: new Date(2026, 11, 3, 9),
    })
    const pages = doc.getNumberOfPages()
    expect(pages).toBeGreaterThanOrEqual(2)
    const out = doc.output()
    expect(out.split('Generated by YAFI Journal').length - 1).toBe(pages)
    expect(out).toContain(`Page ${pages} of ${pages}`)
    expect(out).toContain('Performance Report')
    expect(out).toContain('Top 3 AI recommendations')
    expect(out).toContain('Top 5 and bottom 5 of 12')
  })

  it('skips the AI section when there are no cached insights', async () => {
    const data = buildReportData([trade({ profitLoss: 10, entryTime: local(2026, 11, 1), exitTime: local(2026, 11, 1) })], resolvePeriod('all'), 0)
    const out = (await renderReportPdf(data)).output()
    expect(out).not.toContain('AI recommendations')
  })
})
