import 'server-only'
// Twelve Data and Alpha Vantage clients. Both return candles oldest-first with
// unix-second UTC open times, and throw MarketDataError with a reason the UI
// can explain.
import type { Candle } from '@/lib/backtest/engine'
import { TIMEFRAME_SECONDS, type Timeframe } from '@/lib/backtest/config'
import type { SymbolSpec } from './symbols'

export type Provider = 'twelvedata' | 'alphavantage'
export const PROVIDER_LABEL: Record<Provider, string> = { twelvedata: 'Twelve Data', alphavantage: 'Alpha Vantage' }

export type MarketDataErrorCode = 'KEY_INVALID' | 'RATE_LIMITED' | 'PREMIUM_ONLY' | 'NO_DATA' | 'UNSUPPORTED' | 'NETWORK'

export class MarketDataError extends Error {
  constructor(message: string, readonly code: MarketDataErrorCode) {
    super(message)
  }
}

export interface FetchResult {
  candles: Candle[]
  /** False when the provider stopped early (request cap) before reaching `from`. */
  complete: boolean
}

const num = (v: unknown) => Number(v)
const valid = (c: Candle) => [c.open, c.high, c.low, c.close].every(Number.isFinite) && c.high >= c.low

async function getJson(url: string): Promise<any> {
  let res: Response
  try {
    res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
  } catch {
    throw new MarketDataError('Couldn’t reach the market data provider. Try again shortly.', 'NETWORK')
  }
  return res.json().catch(() => {
    throw new MarketDataError(`The market data provider returned an unexpected response (${res.status}).`, 'NETWORK')
  })
}

/** Groups candles into higher-timeframe buckets aligned to UTC. */
export function aggregate(candles: Candle[], seconds: number): Candle[] {
  const out: Candle[] = []
  for (const c of candles) {
    const bucket = Math.floor(c.time / seconds) * seconds
    const last = out[out.length - 1]
    if (last && last.time === bucket) {
      last.high = Math.max(last.high, c.high)
      last.low = Math.min(last.low, c.low)
      last.close = c.close
      last.volume = (last.volume ?? 0) + (c.volume ?? 0)
    } else {
      out.push({ ...c, time: bucket })
    }
  }
  return out
}

/* ---------- Twelve Data ---------- */

const TD_INTERVAL: Record<Timeframe, string> = { M15: '15min', M30: '30min', H1: '1h', H4: '4h', D1: '1day' }
const TD_MAX_PER_REQUEST = 5000
/** Free plan: 8 requests a minute. Stay under it within one run; the cache resumes later. */
export const TD_MAX_REQUESTS_PER_RUN = 6

const tdDate = (t: number) => new Date(t * 1000).toISOString().slice(0, 19).replace('T', ' ')

function tdError(json: any): MarketDataError {
  const code = Number(json?.code)
  const msg = String(json?.message || 'Twelve Data request failed')
  if (code === 401 || code === 403 && /api ?key/i.test(msg)) return new MarketDataError('Twelve Data rejected your API key. Check it in Settings → Market Data.', 'KEY_INVALID')
  if (code === 429) return new MarketDataError('Twelve Data rate limit reached (free plan: 8 requests/minute, 800/day). Wait a minute and run again: data already fetched is cached.', 'RATE_LIMITED')
  if (code === 403) return new MarketDataError(`Twelve Data: ${msg}`, 'PREMIUM_ONLY')
  if (code === 400 || code === 404) return new MarketDataError(`Twelve Data has no data for this symbol/range (${msg}).`, 'NO_DATA')
  return new MarketDataError(`Twelve Data: ${msg}`, 'NETWORK')
}

export async function fetchTwelveData(apiKey: string, spec: SymbolSpec, tf: Timeframe, from: number, to: number): Promise<FetchResult> {
  if (!spec.twelveData) throw new MarketDataError(`${spec.key} isn’t available from Twelve Data.`, 'UNSUPPORTED')
  const all: Candle[] = []
  let end = to
  for (let req = 0; req < TD_MAX_REQUESTS_PER_RUN; req++) {
    const url = new URL('https://api.twelvedata.com/time_series')
    url.search = new URLSearchParams({
      symbol: spec.twelveData, interval: TD_INTERVAL[tf], start_date: tdDate(from), end_date: tdDate(end),
      outputsize: String(TD_MAX_PER_REQUEST), timezone: 'UTC', apikey: apiKey, // newest first
    }).toString()
    const json = await getJson(url.toString())
    if (json?.status === 'error') {
      // "No data" after we already have some just means we reached the start of history.
      if (all.length && (Number(json.code) === 400 || Number(json.code) === 404)) return { candles: all, complete: true }
      throw tdError(json)
    }
    const batch: Candle[] = (json?.values ?? [])
      .map((v: any) => ({ time: Math.floor(Date.parse(`${String(v.datetime).replace(' ', 'T')}${String(v.datetime).length <= 10 ? 'T00:00:00' : ''}Z`) / 1000), open: num(v.open), high: num(v.high), low: num(v.low), close: num(v.close), volume: v.volume != null ? num(v.volume) : undefined }))
      .filter(valid)
      .sort((a: Candle, b: Candle) => a.time - b.time)
    all.unshift(...batch.filter(c => !all.length || c.time < all[0].time))
    // A short page means we reached the start of the range (or of history).
    if (batch.length < TD_MAX_PER_REQUEST || !batch.length || batch[0].time <= from) return { candles: all, complete: true }
    end = batch[0].time - TIMEFRAME_SECONDS[tf]
  }
  return { candles: all, complete: false }
}

export async function testTwelveDataKey(apiKey: string): Promise<string> {
  const json = await getJson(`https://api.twelvedata.com/api_usage?apikey=${encodeURIComponent(apiKey)}`)
  if (json?.status === 'error' || json?.code) throw tdError(json)
  const used = json?.daily_usage ?? json?.current_usage
  const limit = json?.plan_daily_limit ?? json?.plan_limit
  return `Connected${json?.plan_category ? ` (${json.plan_category} plan)` : ''}.${used != null && limit ? ` ${used}/${limit} requests used today.` : ''}`
}

/* ---------- Alpha Vantage ---------- */

const AV_INTRADAY: Record<Exclude<Timeframe, 'D1'>, string> = { M15: '15min', M30: '30min', H1: '60min', H4: '60min' }

function avError(json: any): MarketDataError | null {
  const info = String(json?.Information || json?.Note || '')
  if (json?.['Error Message']) {
    const m = String(json['Error Message'])
    if (/apikey/i.test(m)) return new MarketDataError('Alpha Vantage rejected your API key. Check it in Settings → Market Data.', 'KEY_INVALID')
    return new MarketDataError('Alpha Vantage has no data for this symbol.', 'NO_DATA')
  }
  if (/premium/i.test(info)) {
    return new MarketDataError('Intraday data is a premium Alpha Vantage feature. Use D1, or add a free Twelve Data key for intraday backtests.', 'PREMIUM_ONLY')
  }
  if (/rate limit|requests per day|call frequency|25 requests/i.test(info)) {
    return new MarketDataError('Alpha Vantage’s free limit is 25 requests a day and it’s been reached. Cached data still works; try new symbols tomorrow, or add a Twelve Data key.', 'RATE_LIMITED')
  }
  if (info) return new MarketDataError(`Alpha Vantage: ${info}`, 'NETWORK')
  return null
}

const NY_PARTS = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** Unix seconds for a wall-clock time in New York (DST-aware). */
export function nyWallToUnix(isoNoZone: string): number {
  const guess = Date.parse(`${isoNoZone}Z`)
  const parts = Object.fromEntries(NY_PARTS.formatToParts(new Date(guess)).map(p => [p.type, p.value]))
  const asNy = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute)
  return Math.floor((guess + (guess - asNy)) / 1000)
}

function parseAvSeries(json: any, easternTimes = false): Candle[] {
  const key = Object.keys(json ?? {}).find(k => /Time Series/i.test(k))
  if (!key) return []
  return Object.entries(json[key] as Record<string, Record<string, string>>)
    .map(([ts, v]) => {
      const pick = (n: string) => num(Object.entries(v).find(([k]) => k.replace(/^\d+[a-z]?\.\s*/, '').startsWith(n))?.[1])
      // Intraday stock timestamps are US/Eastern; FX, crypto and daily dates are UTC.
      const time = ts.length <= 10 ? Math.floor(Date.parse(`${ts}T00:00:00Z`) / 1000)
        : easternTimes ? nyWallToUnix(ts.replace(' ', 'T')) : Math.floor(Date.parse(`${ts.replace(' ', 'T')}Z`) / 1000)
      return { time, open: pick('open'), high: pick('high'), low: pick('low'), close: pick('close'), volume: pick('volume') || undefined }
    })
    .filter(valid)
    .sort((a, b) => a.time - b.time)
}

export async function fetchAlphaVantage(apiKey: string, spec: SymbolSpec, tf: Timeframe, from: number, to: number): Promise<FetchResult> {
  const av = spec.alphaVantage
  if (!av) throw new MarketDataError(`${spec.key} isn’t available from Alpha Vantage (metals and cash indices aren’t covered). Add a Twelve Data key.`, 'UNSUPPORTED')
  const p: Record<string, string> = { apikey: apiKey, datatype: 'json' }
  if (tf === 'D1') {
    if (av.kind === 'fx') Object.assign(p, { function: 'FX_DAILY', from_symbol: av.from, to_symbol: av.to, outputsize: 'full' })
    else if (av.kind === 'crypto') Object.assign(p, { function: 'DIGITAL_CURRENCY_DAILY', symbol: av.symbol, market: av.market })
    else Object.assign(p, { function: 'TIME_SERIES_DAILY', symbol: av.symbol, outputsize: 'compact' }) // full is premium
  } else {
    const interval = AV_INTRADAY[tf]
    if (av.kind === 'fx') Object.assign(p, { function: 'FX_INTRADAY', from_symbol: av.from, to_symbol: av.to, interval, outputsize: 'full' })
    else if (av.kind === 'crypto') Object.assign(p, { function: 'CRYPTO_INTRADAY', symbol: av.symbol, market: av.market, interval, outputsize: 'full' })
    else Object.assign(p, { function: 'TIME_SERIES_INTRADAY', symbol: av.symbol, interval, outputsize: 'full' })
  }
  const json = await getJson(`https://www.alphavantage.co/query?${new URLSearchParams(p)}`)
  const err = avError(json)
  if (err) throw err
  let candles = parseAvSeries(json, av.kind === 'stock' && tf !== 'D1')
  if (tf === 'H4') candles = aggregate(candles, TIMEFRAME_SECONDS.H4)
  candles = candles.filter(c => c.time >= from && c.time < to)
  if (!candles.length) throw new MarketDataError('Alpha Vantage returned no candles for this symbol and date range.', 'NO_DATA')
  // One call returns everything Alpha Vantage will give us for this series.
  return { candles, complete: true }
}

/** Alpha Vantage has no free key-check endpoint; this uses 1 of the 25 daily requests. */
export async function testAlphaVantageKey(apiKey: string): Promise<string> {
  const json = await getJson(`https://www.alphavantage.co/query?function=CURRENCY_EXCHANGE_RATE&from_currency=EUR&to_currency=USD&apikey=${encodeURIComponent(apiKey)}`)
  const err = avError(json)
  if (err) throw err
  if (!json?.['Realtime Currency Exchange Rate']) throw new MarketDataError('Alpha Vantage returned an unexpected response.', 'NETWORK')
  return 'Connected (used 1 of your 25 free daily requests). Free keys give daily candles; intraday needs a premium key.'
}
