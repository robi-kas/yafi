import { describe, it, expect } from 'vitest'
import { sma, ema, bollinger, rsi, macd } from '../lib/backtest/indicators'

describe('chart indicators', () => {
  it('SMA', () => {
    expect(sma([1, 2, 3, 4, 5], 3).slice(2)).toEqual([2, 3, 4])
    expect(Number.isNaN(sma([1, 2, 3], 3)[1])).toBe(true)
  })

  it('EMA seeded with the SMA, k = 2/(n+1)', () => {
    // seed (2+4+6)/3 = 4; then 8*.5 + 4*.5 = 6; 12*.5 + 6*.5 = 9
    expect(ema([2, 4, 6, 8, 12], 3).slice(2)).toEqual([4, 6, 9])
  })

  it('Bollinger bands collapse on a flat series and widen with variance', () => {
    const flat = bollinger(Array(25).fill(10), 20, 2)
    expect(flat.upper[24]).toBe(10)
    expect(flat.lower[24]).toBe(10)
    const b = bollinger([1, 3, 1, 3], 4, 2) // mean 2, population sd 1
    expect(b.upper[3]).toBeCloseTo(4, 10)
    expect(b.lower[3]).toBeCloseTo(0, 10)
  })

  it('RSI: 100 when only rising, 50 when gains equal losses', () => {
    expect(rsi(Array.from({ length: 20 }, (_, i) => i), 14)[19]).toBe(100)
    const zigzag = Array.from({ length: 15 }, (_, i) => (i % 2 ? 11 : 10))
    expect(rsi(zigzag, 14)[14]).toBeCloseTo(50, 6)
    expect(Number.isNaN(rsi(zigzag, 14)[13])).toBe(true)
  })

  it('MACD is flat at zero on a flat series and positive in an uptrend', () => {
    const flat = macd(Array(60).fill(5))
    expect(flat.line[59]).toBe(0)
    expect(flat.signal[59]).toBe(0)
    const up = macd(Array.from({ length: 60 }, (_, i) => 100 + i))
    expect(up.line[59]).toBeGreaterThan(0)
    expect(Number.isFinite(up.signal[59])).toBe(true)
    expect(Number.isNaN(up.signal[30])).toBe(true) // 26 + 9 - 2 bars of warm-up
  })
})
