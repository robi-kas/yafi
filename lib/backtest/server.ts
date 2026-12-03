import 'server-only'
// Shared by the run and optimize routes: validate the config, resolve the
// symbol and load candles (with ATR warm-up before the range starts).
import { BacktestConfigSchema, resolveRange, TIMEFRAME_SECONDS, type BacktestConfig } from './config'
import { resolveSymbol, type SymbolSpec } from '@/lib/market-data/symbols'
import { getCandles, type CandleResult } from '@/lib/market-data/cache'
import { loadKeys } from '@/lib/market-data/keys'
import { MarketDataError, PROVIDER_LABEL } from '@/lib/market-data/providers'

/** Candles before the range start used to warm up the 14-period ATR. */
const WARMUP_BARS = 30
/** D1 weekends/holidays: pad generously so 30 trading days fit. */
const warmupSeconds = (cfg: BacktestConfig) => WARMUP_BARS * TIMEFRAME_SECONDS[cfg.timeframe] * (cfg.timeframe === 'D1' ? 1.6 : 1.4)

export class BacktestInputError extends Error {}

export function parseConfig(raw: unknown): BacktestConfig {
  const parsed = BacktestConfigSchema.safeParse(raw)
  if (!parsed.success) {
    const i = parsed.error.issues[0]
    throw new BacktestInputError(`${i.path.join('.') || 'config'}: ${i.message}`)
  }
  return parsed.data
}

export interface Prepared {
  cfg: BacktestConfig
  spec: SymbolSpec
  range: { from: Date; to: Date }
  startTime: number
  data: CandleResult
  source: string
}

export async function prepare(userId: string, cfg: BacktestConfig): Promise<Prepared> {
  const spec = resolveSymbol(cfg.symbol)
  const range = resolveRange(cfg.range)
  const keys = await loadKeys(userId)
  if (!keys.twelvedata && !keys.alphavantage) {
    throw new MarketDataError('Add your Twelve Data or Alpha Vantage key in Settings → Market Data to unlock backtesting.', 'KEY_INVALID')
  }
  const fetchFrom = new Date(range.from.getTime() - warmupSeconds(cfg) * 1000)
  const data = await getCandles({ userId, spec, timeframe: cfg.timeframe, from: fetchFrom, to: range.to, keys })
  const source = data.provider === 'cache' ? 'Cached data' : `${PROVIDER_LABEL[data.provider]} (${data.fetched.toLocaleString()} candles fetched)`
  return { cfg, spec, range, startTime: Math.floor(range.from.getTime() / 1000), data, source }
}
