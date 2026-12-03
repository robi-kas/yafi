export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import prisma from '@/lib/db'
import { getUserId, unauthorized } from '@/lib/auth'

// Saved backtest result summaries (not the full trade list), optionally linked
// to a saved setup, for comparing runs over time.

const finite = z.number().finite()
const SaveSchema = z.object({
  setupId: z.string().max(40).nullish(),
  summary: z.object({
    symbol: z.string().max(20),
    timeframe: z.string().max(5),
    range: z.object({ from: z.string(), to: z.string() }),
    stats: z.record(z.string(), z.union([finite, z.null()])),
    config: z.record(z.string(), z.unknown()),
  }),
})

export async function GET(request: Request) {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  const setupId = new URL(request.url).searchParams.get('setupId')
  try {
    const results = await prisma.backtestResult.findMany({
      where: { userId, ...(setupId ? { setupId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { setup: { select: { name: true } } },
    })
    return NextResponse.json(results.map(r => ({ ...r, setupName: r.setup?.name ?? null, setup: undefined })))
  } catch (err) {
    console.error('Backtest results GET error:', err)
    return NextResponse.json({ error: 'Couldn’t load saved results.' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  const parsed = SaveSchema.safeParse(await request.json().catch(() => ({})))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid result.' }, { status: 400 })
  const { setupId, summary } = parsed.data
  const s = summary.stats
  try {
    if (setupId && !(await prisma.backtestSetup.findFirst({ where: { id: setupId, userId }, select: { id: true } }))) {
      return NextResponse.json({ error: 'Setup not found.' }, { status: 404 })
    }
    const row = await prisma.backtestResult.create({
      data: {
        userId,
        setupId: setupId || null,
        summary: summary as unknown as Prisma.InputJsonValue,
        tradeCount: Number(s.totalTrades) || 0,
        winRate: Number(s.winRate) || 0,
        profitFactor: s.profitFactor == null ? null : Number(s.profitFactor),
        netPnl: Number(s.netPnl) || 0,
        maxDrawdown: Number(s.maxDrawdownPct) || 0,
        sharpeRatio: s.sharpe == null ? null : Number(s.sharpe),
      },
    })
    return NextResponse.json(row)
  } catch (err) {
    console.error('Backtest results POST error:', err)
    return NextResponse.json({ error: 'Couldn’t save the result.' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  const id = new URL(request.url).searchParams.get('id') || ''
  await prisma.backtestResult.deleteMany({ where: { id, userId } })
  return NextResponse.json({ success: true })
}
