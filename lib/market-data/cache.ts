import 'server-only'
// Price cache in front of the providers. Historical candles are fetched once
// and kept; after 24h only the newest stretch is refreshed. PriceCacheRange
// remembers what's covered, so missing weekends/holidays (or a provider that
// simply has no older history) never trigger repeat requests.
import prisma from '@/lib/db'
import type { Candle } from '@/lib/backtest/engine'
import { TIMEFRAME_SECONDS, type Timeframe } from '@/lib/backtest/config'
import type { SymbolSpec } from './symbols'
import { fetchAlphaVantage, fetchTwelveData, MarketDataError, PROVIDER_LABEL, type FetchResult, type Provider } from './providers'

const DAY_MS = 86_400_000
const STALE_MS = DAY_MS

export interface CandleResult {
  candles: Candle[]
  provider: Provider | 'cache'
  fetched: number
  warnings: string[]
}

/** Twelve Data first (it has intraday on free keys), Alpha Vantage as fallback. */
function providerOrder(keys: Partial<Record<Provider, string>>, spec: SymbolSpec): Provider[] {
  const order: Provider[] = []
  if (keys.twelvedata && spec.twelveData) order.push('twelvedata')
  if (keys.alphavantage && spec.alphaVantage) order.push('alphavantage')
  return order
}

async function fetchFrom(provider: Provider, key: string, spec: SymbolSpec, tf: Timeframe, from: number, to: number): Promise<FetchResult> {
  return provider === 'twelvedata' ? fetchTwelveData(key, spec, tf, from, to) : fetchAlphaVantage(key, spec, tf, from, to)
}

async function store(userId: string, spec: SymbolSpec, tf: Timeframe, candles: Candle[], replaceFrom?: number) {
  if (!candles.length) return
  // The newest stored candle may have been still forming: replace it.
  if (replaceFrom != null) {
    await prisma.priceCache.deleteMany({ where: { userId, symbol: spec.key, timeframe: tf, time: { gte: new Date(replaceFrom * 1000) } } })
  }
  const now = new Date()
  for (let i = 0; i < candles.length; i += 4000) {
    await prisma.priceCache.createMany({
      data: candles.slice(i, i + 4000).map(c => ({
        userId, symbol: spec.key, timeframe: tf, time: new Date(c.time * 1000),
        open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume ?? null, fetchedAt: now,
      })),
      skipDuplicates: true,
    })
  }
}

export async function getCandles(args: {
  userId: string; spec: SymbolSpec; timeframe: Timeframe; from: Date; to: Date
  keys: Partial<Record<Provider, string>>
}): Promise<CandleResult> {
  const { userId, spec, timeframe: tf, keys } = args
  const from = Math.floor(args.from.getTime() / 1000)
  const to = Math.floor(args.to.getTime() / 1000)
  const where = { userId_symbol_timeframe: { userId, symbol: spec.key, timeframe: tf } }
  const meta = await prisma.priceCacheRange.findUnique({ where })
  const warnings: string[] = []

  const needHead = !meta || from < meta.fromTime.getTime() / 1000
  const coveredTo = meta ? meta.toTime.getTime() / 1000 : -Infinity
  const needTail = !!meta && to > coveredTo + TIMEFRAME_SECONDS[tf] && Date.now() - meta.fetchedAt.getTime() > STALE_MS

  let provider: Provider | 'cache' = 'cache'
  let fetched = 0
  if (needHead || needTail) {
    const order = providerOrder(keys, spec)
    if (!order.length) {
      const has = Object.keys(keys).length > 0
      throw new MarketDataError(
        has
          ? `${spec.key} isn’t available from your saved data provider${spec.alphaVantage ? '' : ' (Alpha Vantage doesn’t cover it — add a Twelve Data key)'}.`
          : 'Add a Twelve Data or Alpha Vantage key in Settings → Market Data to fetch prices.',
        has ? 'UNSUPPORTED' : 'KEY_INVALID',
      )
    }

    let lastErr: unknown = null
    for (const p of order) {
      try {
        let newFrom = meta ? Math.min(meta.fromTime.getTime() / 1000, from) : from
        let newTo = coveredTo
        let tailFetchedAt = meta?.fetchedAt ?? new Date()

        if (needHead) {
          // No cache yet: one fetch for the whole window. Otherwise just the missing start.
          const headTo = meta ? meta.fromTime.getTime() / 1000 : to
          let r: FetchResult
          try {
            r = await fetchFrom(p, keys[p]!, spec, tf, from, headTo)
          } catch (err) {
            // Nothing older exists: remember that instead of asking again every run.
            if (meta && err instanceof MarketDataError && err.code === 'NO_DATA') r = { candles: [], complete: true }
            else throw err
          }
          await store(userId, spec, tf, r.candles)
          fetched += r.candles.length
          if (!r.complete && r.candles.length) {
            newFrom = r.candles[0].time // resume from here next run
            warnings.push(`Fetched ${r.candles.length.toLocaleString()} candles; the start of your date range needs more requests than one run allows. Run again in a minute to continue (fetched data is cached).`)
          }
          if (r.candles.length) newTo = Math.max(newTo, r.candles[r.candles.length - 1].time)
          if (!meta) tailFetchedAt = new Date()
        }
        if (needTail) {
          const r = await fetchFrom(p, keys[p]!, spec, tf, coveredTo, to)
          await store(userId, spec, tf, r.candles, coveredTo)
          fetched += r.candles.length
          if (r.candles.length) newTo = Math.max(newTo, r.candles[r.candles.length - 1].time)
          tailFetchedAt = new Date()
        }
        if (Number.isFinite(newTo)) {
          await prisma.priceCacheRange.upsert({
            where,
            create: { userId, symbol: spec.key, timeframe: tf, fromTime: new Date(newFrom * 1000), toTime: new Date(newTo * 1000), provider: p, fetchedAt: tailFetchedAt },
            update: { fromTime: new Date(newFrom * 1000), toTime: new Date(newTo * 1000), provider: p, fetchedAt: tailFetchedAt },
          })
        }
        provider = p
        lastErr = null
        break
      } catch (err) {
        lastErr = err
        // A bad key or rate limit on one provider: try the other one if saved.
        if (!(err instanceof MarketDataError)) throw err
      }
    }
    if (lastErr) {
      // Fall back to whatever is cached rather than failing outright.
      if (!meta) throw lastErr
      warnings.push(`${(lastErr as Error).message} Showing cached data only.`)
    }
  }

  const rows = await prisma.priceCache.findMany({
    where: { userId, symbol: spec.key, timeframe: tf, time: { gte: new Date(from * 1000), lt: new Date(to * 1000) } },
    orderBy: { time: 'asc' },
    select: { time: true, open: true, high: true, low: true, close: true, volume: true },
  })
  const candles = rows.map(r => ({ time: Math.floor(r.time.getTime() / 1000), open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume ?? undefined }))
  if (!candles.length) {
    throw new MarketDataError(`No ${tf} price data for ${spec.key} in this date range${provider !== 'cache' ? ` from ${PROVIDER_LABEL[provider]}` : ''}. Try a longer range or a daily timeframe.`, 'NO_DATA')
  }
  if (candles[0].time - from > 7 * 86400) {
    warnings.push(`Data starts ${new Date(candles[0].time * 1000).toISOString().slice(0, 10)}, later than requested (the provider has no older ${tf} history for ${spec.key}).`)
  }
  return { candles, provider, fetched, warnings }
}
