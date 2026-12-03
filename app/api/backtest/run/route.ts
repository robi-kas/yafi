export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

import { getUserId, unauthorized } from '@/lib/auth'
import { BacktestInputError, parseConfig, prepare } from '@/lib/backtest/server'
import { runBacktest } from '@/lib/backtest/engine'
import { buildResult } from '@/lib/backtest/stats'
import { MarketDataError } from '@/lib/market-data/providers'

// Streams newline-delimited JSON so the page can show real progress:
//   {"type":"step","step":"fetching"} ... {"type":"result","result":{...}}
// or {"type":"error","message":"...","code":"..."}.

export async function POST(request: Request) {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  const body = await request.json().catch(() => ({}))

  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'))
      try {
        const cfg = parseConfig(body?.config)
        send({ type: 'step', step: 'fetching' })
        const p = await prepare(userId, cfg)

        send({ type: 'step', step: 'running', candles: p.data.candles.length })
        const trades = runBacktest(p.data.candles, cfg, p.spec, { startTime: p.startTime })

        send({ type: 'step', step: 'stats', trades: trades.length })
        const result = buildResult({ candles: p.data.candles, trades, cfg, spec: p.spec, startTime: p.startTime, range: p.range, source: p.source, warnings: p.data.warnings })
        send({ type: 'result', result })
      } catch (err) {
        if (err instanceof MarketDataError) send({ type: 'error', message: err.message, code: err.code })
        else if (err instanceof BacktestInputError) send({ type: 'error', message: err.message, code: 'INVALID' })
        else {
          console.error('Backtest run error:', err)
          send({ type: 'error', message: 'Something went wrong running the backtest.', code: 'SERVER' })
        }
      } finally {
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' },
  })
}
