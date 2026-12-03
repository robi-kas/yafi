export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getUserId, unauthorized } from '@/lib/auth'
import { BacktestInputError, parseConfig, prepare } from '@/lib/backtest/server'
import { axisValues, MAX_GRID_CELLS, optimizeGrid } from '@/lib/backtest/stats'
import { MarketDataError } from '@/lib/market-data/providers'

const Axis = z.object({ from: z.number().positive(), to: z.number().positive(), step: z.number().positive() })

// POST { config, sl: {from,to,step}, tp: {from,to,step} } -> { cells, sl: [...], tp: [...] }
// Reuses the cached candles from the last run (no extra provider requests).
export async function POST(request: Request) {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  const body = await request.json().catch(() => ({}))
  try {
    const cfg = parseConfig(body?.config)
    const sl = Axis.parse(body?.sl)
    const tp = Axis.parse(body?.tp)
    const sls = axisValues(sl), tps = axisValues(tp)
    if (!sls.length || !tps.length) return NextResponse.json({ error: 'Each range needs a start, an end above it, and a step.' }, { status: 400 })
    if (sls.length * tps.length > MAX_GRID_CELLS) {
      return NextResponse.json({ error: `That's ${sls.length * tps.length} combinations; keep it to ${MAX_GRID_CELLS} or fewer.` }, { status: 400 })
    }
    const p = await prepare(userId, cfg)
    const cells = optimizeGrid(p.data.candles, cfg, p.spec, sl, tp, p.startTime)
    return NextResponse.json({ cells, sl: sls, tp: tps, pipLabel: p.spec.pipLabel, warnings: p.data.warnings })
  } catch (err) {
    if (err instanceof MarketDataError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.code === 'RATE_LIMITED' ? 429 : 400 })
    if (err instanceof BacktestInputError || err instanceof z.ZodError) {
      return NextResponse.json({ error: err instanceof z.ZodError ? 'Invalid optimisation ranges.' : err.message }, { status: 400 })
    }
    console.error('Backtest optimize error:', err)
    return NextResponse.json({ error: 'Something went wrong running the optimisation.' }, { status: 500 })
  }
}
