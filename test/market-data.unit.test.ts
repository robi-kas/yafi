import { describe, it, expect, vi, afterEach } from 'vitest'
import { fetchTwelveData, fetchAlphaVantage, aggregate, nyWallToUnix, MarketDataError } from '../lib/market-data/providers'
import { resolveSymbol } from '../lib/market-data/symbols'
import { runBacktest, type Candle } from '../lib/backtest/engine'
import { computeStats } from '../lib/backtest/stats'
import { defaultConfig } from '../lib/backtest/config'

vi.mock('server-only', () => ({}))

const mockFetch = (...responses: unknown[]) => {
  const fn = vi.fn()
  for (const r of responses) fn.mockResolvedValueOnce({ status: 200, json: async () => r })
  vi.stubGlobal('fetch', fn)
  return fn
}
afterEach(() => vi.unstubAllGlobals())

const sec = (iso: string) => Date.parse(iso) / 1000

describe('Twelve Data client', () => {
  it('parses newest-first values into ascending UTC candles', async () => {
    const f = mockFetch({ status: 'ok', values: [
      { datetime: '2026-03-02 09:00:00', open: '1.1010', high: '1.1020', low: '1.1000', close: '1.1015' },
      { datetime: '2026-03-02 08:00:00', open: '1.1000', high: '1.1012', low: '1.0995', close: '1.1010' },
    ] })
    const r = await fetchTwelveData('k', resolveSymbol('EURUSD'), 'H1', sec('2026-03-01T00:00:00Z'), sec('2026-03-03T00:00:00Z'))
    expect(r.complete).toBe(true)
    expect(r.candles.map(c => c.time)).toEqual([sec('2026-03-02T08:00:00Z'), sec('2026-03-02T09:00:00Z')])
    const url = new URL(f.mock.calls[0][0])
    expect(url.searchParams.get('symbol')).toBe('EUR/USD')
    expect(url.searchParams.get('interval')).toBe('1h')
    expect(url.searchParams.get('timezone')).toBe('UTC')
  })

  it('pages backwards when a page is full', async () => {
    const page = (startIso: string, n: number) => Array.from({ length: n }, (_, i) => {
      const t = new Date(Date.parse(startIso) + (n - 1 - i) * 3600_000).toISOString().slice(0, 19).replace('T', ' ')
      return { datetime: t, open: '1', high: '1.1', low: '0.9', close: '1' }
    })
    const f = mockFetch({ values: page('2026-01-01T00:00:00Z', 5000) }, { values: page('2025-12-01T00:00:00Z', 10) })
    const r = await fetchTwelveData('k', resolveSymbol('EURUSD'), 'H1', sec('2025-01-01T00:00:00Z'), sec('2026-12-01T00:00:00Z'))
    expect(f).toHaveBeenCalledTimes(2)
    expect(r.candles).toHaveLength(5010)
    expect(r.candles[0].time).toBeLessThan(r.candles[r.candles.length - 1].time)
    // Second request ends just before the first page's oldest candle.
    expect(new URL(f.mock.calls[1][0]).searchParams.get('end_date')).toBe('2025-12-31 23:00:00')
  })

  it('maps errors to clear reasons', async () => {
    mockFetch({ status: 'error', code: 429, message: 'You have run out of API credits' })
    await expect(fetchTwelveData('k', resolveSymbol('EURUSD'), 'H1', 0, 1e9)).rejects.toMatchObject({ code: 'RATE_LIMITED' })
    mockFetch({ status: 'error', code: 401, message: 'invalid api key' })
    await expect(fetchTwelveData('k', resolveSymbol('EURUSD'), 'H1', 0, 1e9)).rejects.toMatchObject({ code: 'KEY_INVALID' })
    mockFetch({ status: 'error', code: 400, message: 'symbol not found' })
    await expect(fetchTwelveData('k', resolveSymbol('ZZZZ'), 'D1', 0, 1e9)).rejects.toBeInstanceOf(MarketDataError)
  })
})

describe('Alpha Vantage client', () => {
  it('parses FX_DAILY and filters to the range', async () => {
    const f = mockFetch({ 'Meta Data': {}, 'Time Series FX (Daily)': {
      '2026-03-03': { '1. open': '1.1', '2. high': '1.12', '3. low': '1.09', '4. close': '1.11' },
      '2026-03-02': { '1. open': '1.09', '2. high': '1.11', '3. low': '1.08', '4. close': '1.1' },
      '2025-01-01': { '1. open': '1', '2. high': '1', '3. low': '1', '4. close': '1' },
    } })
    const r = await fetchAlphaVantage('k', resolveSymbol('EURUSD'), 'D1', sec('2026-03-01T00:00:00Z'), sec('2026-03-04T00:00:00Z'))
    expect(r.candles.map(c => c.close)).toEqual([1.1, 1.11])
    expect(new URL(f.mock.calls[0][0]).searchParams.get('function')).toBe('FX_DAILY')
  })

  it('explains premium-only intraday and the 25/day limit', async () => {
    mockFetch({ Information: 'Thank you for using Alpha Vantage! This is a premium endpoint.' })
    await expect(fetchAlphaVantage('k', resolveSymbol('EURUSD'), 'H1', 0, 1e10)).rejects.toMatchObject({ code: 'PREMIUM_ONLY' })
    mockFetch({ Information: 'We have detected your API key and our standard API rate limit is 25 requests per day.' })
    await expect(fetchAlphaVantage('k', resolveSymbol('EURUSD'), 'D1', 0, 1e10)).rejects.toMatchObject({ code: 'RATE_LIMITED' })
  })

  it('refuses metals (not served by Alpha Vantage)', async () => {
    await expect(fetchAlphaVantage('k', resolveSymbol('XAUUSD'), 'D1', 0, 1e10)).rejects.toMatchObject({ code: 'UNSUPPORTED' })
  })

  it('converts US/Eastern stock timestamps to UTC, across DST', () => {
    expect(nyWallToUnix('2026-01-05T09:30:00')).toBe(sec('2026-01-05T14:30:00Z')) // EST, UTC-5
    expect(nyWallToUnix('2026-07-06T09:30:00')).toBe(sec('2026-07-06T13:30:00Z')) // EDT, UTC-4
  })

  it('aggregates hourly candles into 4h buckets', () => {
    const h = (i: number, o: number, hi: number, lo: number, c: number): Candle => ({ time: sec('2026-03-02T00:00:00Z') + i * 3600, open: o, high: hi, low: lo, close: c })
    const out = aggregate([h(0, 1, 2, 0.5, 1.5), h(1, 1.5, 3, 1, 2), h(4, 2, 2.2, 1.9, 2.1)], 14400)
    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({ open: 1, high: 3, low: 0.5, close: 2 })
  })
})

describe('engine invariants on random data', () => {
  // Deterministic pseudo-random walk: 6 months of H1 EURUSD.
  let seed = 42
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const candles: Candle[] = []
  let price = 1.1
  const start = sec('2026-01-05T00:00:00Z')
  for (let i = 0; i < 24 * 180; i++) {
    const t = start + i * 3600
    const d = new Date(t * 1000).getUTCDay()
    if (d === 0 || d === 6) continue
    const open = price
    const close = open + (rnd() - 0.5) * 0.002
    const high = Math.max(open, close) + rnd() * 0.0008
    const low = Math.min(open, close) - rnd() * 0.0008
    candles.push({ time: t, open, high, low, close })
    price = close
  }
  const spec = resolveSymbol('EURUSD')

  for (const entryType of ['open', 'breakout', 'pullback'] as const) {
    it(`${entryType}: balance reconciles, trades never overlap, no look-back before start`, () => {
      const cfg = defaultConfig({ entryType, direction: 'both', maxTradesPerDay: 3, trailing: { enabled: entryType === 'breakout', pips: 15 }, killZoneOnly: entryType === 'pullback' })
      const startTime = start + 7 * 86400
      const trades = runBacktest(candles, cfg, spec, { startTime })
      expect(trades.length).toBeGreaterThan(0)
      const stats = computeStats(trades, cfg.startingBalance)
      expect(stats.endingBalance).toBeCloseTo(trades[trades.length - 1].balance, 6)
      for (let i = 0; i < trades.length; i++) {
        const t = trades[i]
        expect(t.entryTime).toBeGreaterThanOrEqual(startTime)
        expect(t.exitTime).toBeGreaterThanOrEqual(t.entryTime)
        if (i > 0) expect(t.entryTime).toBeGreaterThan(trades[i - 1].exitTime)
        expect(Number.isFinite(t.pnl)).toBe(true)
        // A stop-loss exit never loses more than ~1R unless price gapped through it.
        if (t.exitReason === 'sl') expect(t.r).toBeGreaterThan(-1.05)
        if (t.exitReason === 'tp') expect(t.pnl).toBeGreaterThan(0)
      }
      expect(stats.maxDrawdownPct).toBeGreaterThanOrEqual(0)
    })
  }
})
