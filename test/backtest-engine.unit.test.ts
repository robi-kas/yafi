import { describe, it, expect } from 'vitest'
import { runBacktest, atrSeries, inKillZone, isNewsDay, inSession, sessionLabel, type Candle, type SimTrade } from '../lib/backtest/engine'
import { computeStats, equityCurve, optimizeGrid, axisValues } from '../lib/backtest/stats'
import { defaultConfig, resolveRange } from '../lib/backtest/config'
import { resolveSymbol } from '../lib/market-data/symbols'

const EURUSD = resolveSymbol('EURUSD')
const H = 3600
const T0 = Date.UTC(2026, 2, 2, 8) / 1000 // Monday 2 Mar 2026, 08:00 UTC

/** Candles from [open, high, low, close], one hour apart. */
const bars = (rows: [number, number, number, number][], start = T0): Candle[] =>
  rows.map(([open, high, low, close], i) => ({ time: start + i * H, open, high, low, close }))

// Fixed 10-pip stop / 20-pip target, buy at each candle open, 1% risk on $10k:
// $100 risk / (0.0010 x $100,000 per lot) = 1.00 lot, so 1 pip = $10.
const cfg = (o: any = {}) => defaultConfig({
  symbol: 'EURUSD', entryType: 'open', direction: 'buy', startingBalance: 10_000, riskPct: 1,
  stopLoss: { mode: 'pips', value: 10 }, takeProfit: { mode: 'pips', value: 20 }, maxTradesPerDay: 1, ...o,
})
const prev: [number, number, number, number] = [1.0990, 1.1000, 1.0985, 1.0998]

describe('backtest engine: win / loss logic and P&L', () => {
  it('take profit: +2R, +$200 at 1.00 lot', () => {
    const [t] = runBacktest(bars([prev, [1.1000, 1.1025, 1.0995, 1.1022]]), cfg(), EURUSD)
    expect(t.lots).toBe(1)
    expect(t.exitReason).toBe('tp')
    expect(t.exit).toBeCloseTo(1.1020, 10)
    expect(t.pnl).toBeCloseTo(200, 6)
    expect(t.r).toBeCloseTo(2, 6)
    expect(t.balance).toBeCloseTo(10_200, 6)
  })

  it('stop loss: -1R, -$100', () => {
    const [t] = runBacktest(bars([prev, [1.1000, 1.1005, 1.0985, 1.0988]]), cfg(), EURUSD)
    expect(t.exitReason).toBe('sl')
    expect(t.pnl).toBeCloseTo(-100, 6)
    expect(t.r).toBeCloseTo(-1, 6)
  })

  it('SL and TP touched in the same candle counts as the worst case (SL)', () => {
    const [t] = runBacktest(bars([prev, [1.1000, 1.1030, 1.0980, 1.1010]]), cfg(), EURUSD)
    expect(t.exitReason).toBe('sl')
    expect(t.pnl).toBeCloseTo(-100, 6)
  })

  it('a gap through the stop fills at the open, losing more than 1R', () => {
    const trades = runBacktest(bars([prev, [1.1000, 1.1005, 1.0995, 1.1001], [1.0980, 1.0985, 1.0970, 1.0975]]), cfg(), EURUSD)
    expect(trades[0].exit).toBeCloseTo(1.0980, 10)
    expect(trades[0].pnl).toBeCloseTo(-200, 6)
    expect(trades[0].r).toBeCloseTo(-2, 6)
  })

  it('sell trades profit when price falls', () => {
    const [t] = runBacktest(bars([prev, [1.1000, 1.1005, 1.0975, 1.0978]]), cfg({ direction: 'sell' }), EURUSD)
    expect(t.direction).toBe('sell')
    expect(t.exitReason).toBe('tp')
    expect(t.pnl).toBeCloseTo(200, 6)
  })

  it('trailing stop only moves after a candle closes, then locks in profit', () => {
    const trades = runBacktest(bars([
      prev,
      [1.1000, 1.1008, 1.0995, 1.1005], // entry candle: no trailing yet
      [1.1006, 1.1030, 1.1010, 1.1028], // best 1.1030 -> stop trails to 1.1020
      [1.1027, 1.1029, 1.1015, 1.1016], // trailed stop hit
    ]), cfg({ takeProfit: { mode: 'pips', value: 50 }, trailing: { enabled: true, pips: 10 } }), EURUSD)
    expect(trades[0].exitReason).toBe('trail')
    expect(trades[0].exit).toBeCloseTo(1.1020, 10)
    expect(trades[0].pnl).toBeCloseTo(200, 6)
  })

  it('closes an open trade at the last close when data ends', () => {
    const [t] = runBacktest(bars([prev, [1.1000, 1.1005, 1.0995, 1.1003]]), cfg(), EURUSD)
    expect(t.exitReason).toBe('end')
    expect(t.pnl).toBeCloseTo(30, 6)
  })

  it('compounds: position size follows the running balance', () => {
    const day2 = T0 + 24 * H
    const candles = [...bars([prev, [1.1000, 1.1025, 1.0995, 1.1022]]), ...bars([prev, [1.1000, 1.1025, 1.0995, 1.1022]], day2)]
    const trades = runBacktest(candles, cfg(), EURUSD)
    expect(trades).toHaveLength(2)
    expect(trades[1].lots).toBe(1.02) // 1% of $10,200
    expect(trades[1].balance).toBeCloseTo(10_404, 6)
  })

  it('values JPY pairs and gold with the right pip and contract size', () => {
    const jpy = runBacktest(bars([[150.0, 150.1, 149.9, 150.05], [150.00, 150.25, 149.95, 150.2]]), cfg({ symbol: 'USDJPY' }), resolveSymbol('USDJPY'))[0]
    expect(jpy.exit).toBeCloseTo(150.20, 6) // 20 pips of 0.01
    expect(jpy.r).toBeCloseTo(2, 2)
    const gold = runBacktest(bars([[2400, 2401, 2399, 2400.5], [2400, 2402.5, 2399.5, 2402]]), cfg({ symbol: 'XAUUSD' }), resolveSymbol('XAUUSDm'))[0]
    expect(gold.exit).toBeCloseTo(2402, 6) // 20 pips of 0.1
    expect(gold.lots).toBe(1) // $100 / (1.0 x 100 oz)
    expect(gold.pnl).toBeCloseTo(200, 6)
  })
})

describe('backtest engine: entries and filters', () => {
  it('breakout enters at the previous high; skips when both sides break', () => {
    const [t] = runBacktest(bars([prev, [1.0999, 1.1030, 1.0995, 1.1025]]), cfg({ entryType: 'breakout', direction: 'both' }), EURUSD)
    expect(t.direction).toBe('buy')
    expect(t.entry).toBeCloseTo(1.1000, 10)
    expect(runBacktest(bars([prev, [1.0995, 1.1010, 1.0980, 1.0990]]), cfg({ entryType: 'breakout', direction: 'both' }), EURUSD)).toHaveLength(0)
  })

  it('pullback enters at a 50% retrace of a strong trend candle', () => {
    const trend: [number, number, number, number] = [1.1000, 1.1022, 1.0998, 1.1020] // body 20 of range 24 pips
    const [t] = runBacktest(bars([trend, [1.1019, 1.1021, 1.1008, 1.1012]]), cfg({ entryType: 'pullback' }), EURUSD)
    expect(t.entry).toBeCloseTo(1.1010, 10)
  })

  it('respects day-of-week, session and daily trade limits', () => {
    const rows = Array.from({ length: 6 }, () => [1.1000, 1.1005, 1.0995, 1.1001] as [number, number, number, number])
    expect(runBacktest(bars(rows), cfg({ days: [2, 3] }), EURUSD)).toHaveLength(0) // Monday excluded
    expect(runBacktest(bars(rows), cfg({ session: 'asian' }), EURUSD)).toHaveLength(0) // 08:00+ UTC
  })

  it('max daily loss stops trading for the rest of the day', () => {
    const loser: [number, number, number, number] = [1.1000, 1.1002, 1.0985, 1.0988]
    const rows = [prev, loser, loser, loser, loser]
    const unlimited = runBacktest(bars(rows), cfg({ maxTradesPerDay: 0 }), EURUSD)
    const capped = runBacktest(bars(rows), cfg({ maxTradesPerDay: 0, maxDailyLossPct: 1.5 }), EURUSD)
    expect(unlimited.length).toBeGreaterThan(capped.length)
    expect(capped).toHaveLength(2) // -1% then -2% <= -1.5%: stop
  })

  it('ICT helpers: kill zones in New York time (DST-aware), NFP, sessions', () => {
    expect(inKillZone(Date.UTC(2026, 0, 6, 13) / 1000)).toBe(true) // 08:00 EST
    expect(inKillZone(Date.UTC(2026, 6, 7, 13) / 1000)).toBe(true) // 09:00 EDT
    expect(inKillZone(Date.UTC(2026, 6, 7, 15) / 1000)).toBe(false) // 11:00 EDT
    expect(isNewsDay(Date.UTC(2026, 2, 6, 12) / 1000)).toBe(true) // first Friday
    expect(isNewsDay(Date.UTC(2026, 2, 13, 12) / 1000)).toBe(false)
    expect(inSession(Date.UTC(2026, 2, 2, 13) / 1000, 'overlap')).toBe(true)
    expect(sessionLabel(Date.UTC(2026, 2, 2, 3) / 1000)).toBe('Asia')
  })

  it('ATR equals the range when every candle has the same range', () => {
    const candles = bars(Array.from({ length: 20 }, () => [1.1, 1.1010, 1.0990, 1.1] as [number, number, number, number]))
    const atr = atrSeries(candles)
    expect(Number.isNaN(atr[13])).toBe(true)
    expect(atr[14]).toBeCloseTo(0.0020, 10)
    expect(atr[19]).toBeCloseTo(0.0020, 10)
  })
})

describe('backtest stats: drawdown, profit factor, streaks', () => {
  const sim = (pnls: number[]): SimTrade[] => {
    let bal = 10_000
    return pnls.map((pnl, i) => ({
      id: i + 1, direction: 'buy', entryTime: T0 + i * 86400, exitTime: T0 + i * 86400 + H, entry: 1, sl: 0.99, tp: 1.02,
      exit: 1, exitReason: pnl > 0 ? 'tp' : 'sl', lots: 1, pnl, r: pnl / 100, balance: (bal += pnl), session: 'London', weekday: 1,
    }) as SimTrade)
  }

  it('drawdown is the largest peak-to-trough fall', () => {
    const s = computeStats(sim([200, -100, -150, 300, -50]), 10_000)
    expect(s.maxDrawdown).toBe(250)
    expect(s.maxDrawdownPct).toBeCloseTo((250 / 10_200) * 100, 6)
  })

  it('win rate, profit factor, expectancy, net % and streaks', () => {
    const s = computeStats(sim([200, -100, -100, 200]), 10_000)
    expect(s.winRate).toBe(50)
    expect(s.profitFactor).toBe(2)
    expect(s.netPnl).toBe(200)
    expect(s.netPnlPct).toBe(2)
    expect(s.expectancy).toBe(50)
    expect(s.avgR).toBe(0.5)
    expect(s.maxLossStreak).toBe(2)
    expect(s.maxWinStreak).toBe(1)
  })

  it('profit factor is null (infinite) with no losses', () => {
    expect(computeStats(sim([100, 50]), 10_000).profitFactor).toBeNull()
    expect(computeStats([], 10_000).profitFactor).toBe(0)
  })

  it('equity curve compounds daily P&L and tracks buy & hold', () => {
    const candles = bars([[1.0, 1.0, 1.0, 1.0], [1.0, 1.1, 1.0, 1.1]], T0).concat(bars([[1.1, 1.2, 1.1, 1.2]], T0 + 86400))
    const pts = equityCurve(sim([200, -100]), candles, 10_000, T0)
    expect(pts.map(p => p.balance)).toEqual([10_200, 10_100])
    expect(pts[1].benchmark).toBeCloseTo(12_000, 6)
    expect(pts[1].drawdownPct).toBeCloseTo((100 / 10_200) * 100, 6)
  })
})

describe('optimisation grid and config', () => {
  it('axis values and grid size', () => {
    expect(axisValues({ from: 10, to: 30, step: 5 })).toEqual([10, 15, 20, 25, 30])
    const candles = bars([prev, [1.1000, 1.1025, 1.0995, 1.1022]])
    const cells = optimizeGrid(candles, cfg(), EURUSD, { from: 10, to: 20, step: 5 }, { from: 20, to: 40, step: 10 }, 0)
    expect(cells).toHaveLength(9)
    expect(cells.find(c => c.sl === 10 && c.tp === 20)!.netPnl).toBeCloseTo(200, 6)
    expect(() => optimizeGrid(candles, cfg(), EURUSD, { from: 1, to: 100, step: 1 }, { from: 1, to: 2, step: 1 }, 0)).toThrow()
  })

  it('date range presets', () => {
    const r = resolveRange({ preset: '3M' }, new Date(Date.UTC(2026, 11, 3)))
    expect(r.from.toISOString().slice(0, 10)).toBe('2026-09-03')
    const c = resolveRange({ preset: 'custom', from: '2026-01-01', to: '2026-01-31' })
    expect(c.to.toISOString().slice(0, 10)).toBe('2026-02-01')
  })

  it('symbol mapping: suffixes, metals, index proxies, JPY', () => {
    expect(resolveSymbol('EURUSD.r').twelveData).toBe('EUR/USD')
    expect(resolveSymbol('XAUUSDm')).toMatchObject({ key: 'XAUUSD', pip: 0.1, alphaVantage: null })
    expect(resolveSymbol('NAS100')).toMatchObject({ key: 'QQQ', kind: 'stock' })
    expect(resolveSymbol('USDJPY').pip).toBe(0.01)
    expect(resolveSymbol('BTCUSD').alphaVantage).toEqual({ kind: 'crypto', symbol: 'BTC', market: 'USD' })
    expect(resolveSymbol('aapl')).toMatchObject({ key: 'AAPL', twelveData: 'AAPL' })
  })
})
