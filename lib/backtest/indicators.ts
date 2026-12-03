// Chart indicators. Each returns an array aligned with the input closes,
// NaN until it has enough data (standard TradingView definitions).

export function sma(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN)
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    sum += values[i]
    if (i >= period) sum -= values[i - period]
    if (i >= period - 1) out[i] = sum / period
  }
  return out
}

/** EMA seeded with the SMA of the first `period` values. */
export function ema(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN)
  const k = 2 / (period + 1)
  let prev = NaN
  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) continue
    if (i === period - 1) {
      let s = 0
      for (let j = 0; j < period; j++) s += values[j]
      prev = s / period
    } else {
      prev = values[i] * k + prev * (1 - k)
    }
    out[i] = prev
  }
  return out
}

/** Bollinger Bands: SMA ± mult × population standard deviation. */
export function bollinger(values: number[], period = 20, mult = 2) {
  const mid = sma(values, period)
  const upper = new Array<number>(values.length).fill(NaN)
  const lower = new Array<number>(values.length).fill(NaN)
  for (let i = period - 1; i < values.length; i++) {
    let v = 0
    for (let j = i - period + 1; j <= i; j++) v += (values[j] - mid[i]) ** 2
    const sd = Math.sqrt(v / period)
    upper[i] = mid[i] + mult * sd
    lower[i] = mid[i] - mult * sd
  }
  return { mid, upper, lower }
}

/** RSI with Wilder's smoothing. */
export function rsi(values: number[], period = 14): number[] {
  const out = new Array<number>(values.length).fill(NaN)
  let gain = 0, loss = 0
  for (let i = 1; i < values.length; i++) {
    const d = values[i] - values[i - 1]
    const g = Math.max(d, 0), l = Math.max(-d, 0)
    if (i <= period) {
      gain += g
      loss += l
      if (i === period) {
        gain /= period
        loss /= period
        out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)
      }
    } else {
      gain = (gain * (period - 1) + g) / period
      loss = (loss * (period - 1) + l) / period
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)
    }
  }
  return out
}

/** MACD(fast, slow, signal): line = EMA(fast) - EMA(slow), signal = EMA(line). */
export function macd(values: number[], fast = 12, slow = 26, signal = 9) {
  const f = ema(values, fast), s = ema(values, slow)
  const line = values.map((_, i) => f[i] - s[i])
  const firstValid = line.findIndex(Number.isFinite)
  const sig = new Array<number>(values.length).fill(NaN)
  if (firstValid >= 0) {
    const tail = ema(line.slice(firstValid), signal)
    tail.forEach((v, i) => (sig[firstValid + i] = v))
  }
  const hist = line.map((v, i) => v - sig[i])
  return { line, signal: sig, hist }
}

export const INDICATORS = [
  { id: "sma20", label: "SMA 20", pane: "price" },
  { id: "ema50", label: "EMA 50", pane: "price" },
  { id: "ema200", label: "EMA 200", pane: "price" },
  { id: "bb", label: "Bollinger Bands (20, 2)", pane: "price" },
  { id: "rsi", label: "RSI (14)", pane: "own" },
  { id: "macd", label: "MACD (12, 26, 9)", pane: "own" },
] as const
export type IndicatorId = (typeof INDICATORS)[number]["id"]
