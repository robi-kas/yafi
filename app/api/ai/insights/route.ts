export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import prisma from '@/lib/db'
import { getUserId, unauthorized } from '@/lib/auth'
import type { Trade } from '@/context/dashboard-context'
import {
  AI_COOLDOWN_MS, AI_MIN_TRADES, AI_TRADE_LIMIT,
  buildLiveSnapshot, buildTradeSummary, isValidTimeZone, localDateKey,
  type InsightsResponse, type InsightsSnapshot,
} from '@/lib/ai-insights'
import { generateInsights, InsightsError, loadUserGroqKey } from '@/lib/groq-insights'

const parseArr = (v: string | null): string[] => {
  if (!v) return []
  try {
    const a = JSON.parse(v)
    return Array.isArray(a) ? a.map(String) : []
  } catch {
    return []
  }
}

type Row = Awaited<ReturnType<typeof prisma.aiInsight.findUnique>>

const CLOSED_WHERE = (userId: string): Prisma.TradeWhereInput => ({
  userId,
  OR: [
    { tradeStatus: { in: ['closed', 'breakeven'] } },
    { AND: [{ exitPrice: { not: null } }, { exitPrice: { not: 0 } }] },
  ],
})

async function loadClosedTrades(userId: string): Promise<Trade[]> {
  // Only the fields the statistics need; notes and free text never leave the DB.
  const rows = await prisma.trade.findMany({
    where: CLOSED_WHERE(userId),
    orderBy: { entryTime: 'desc' },
    take: AI_TRADE_LIMIT,
    select: {
      id: true, symbol: true, market: true, direction: true,
      entryPrice: true, exitPrice: true, stopLoss: true, takeProfit: true, lotSize: true,
      profitLoss: true, rrAchieved: true, tradeStatus: true, entryTime: true, exitTime: true,
      session: true, killZone: true, htfBias: true, entryModel: true,
      emotionalState: true, emotionBefore: true, emotionAfter: true,
      emotionTags: true, mistakeTags: true, mistakes: true,
      strategy: { select: { name: true } },
    },
  })
  return rows.map(t => ({
    ...t,
    entryTime: t.entryTime.toISOString(),
    exitTime: t.exitTime?.toISOString(),
    strategy: t.strategy?.name ?? '',
    emotionTags: parseArr(t.emotionTags),
    mistakeTags: parseArr(t.mistakeTags),
    mistakes: parseArr(t.mistakes),
  })) as unknown as Trade[]
}

async function hasApiKey(userId: string) {
  const s = await prisma.userSettings.findUnique({ where: { userId }, select: { groqApiKey: true } })
  return !!s?.groqApiKey
}

function shape(
  row: Row,
  hasKey: boolean,
  extra?: { snapshot?: InsightsSnapshot | null; newTradesSince?: number },
): InsightsResponse {
  const until = row ? row.requestedAt.getTime() + AI_COOLDOWN_MS : 0
  return {
    hasApiKey: hasKey,
    insights: (row?.payload as InsightsResponse['insights']) ?? null,
    model: row?.model ?? null,
    tradeCount: row?.tradeCount ?? 0,
    generatedAt: row?.generatedAt?.toISOString() ?? null,
    cooldownUntil: until > Date.now() ? new Date(until).toISOString() : null,
    ...(extra?.snapshot !== undefined ? { snapshot: extra.snapshot } : {}),
    ...(extra?.newTradesSince !== undefined ? { newTradesSince: extra.newTradesSince } : {}),
  }
}

/** Atomically starts a cooldown window; false if one is still running. */
async function claimCooldown(userId: string): Promise<boolean> {
  const now = new Date()
  const { count } = await prisma.aiInsight.updateMany({
    where: { userId, requestedAt: { lt: new Date(now.getTime() - AI_COOLDOWN_MS) } },
    data: { requestedAt: now },
  })
  if (count === 1) return true
  try {
    await prisma.aiInsight.create({ data: { userId, requestedAt: now } })
    return true
  } catch {
    return false // a row exists and is still cooling down (or a parallel request won)
  }
}

// Last saved result + live snapshot; never calls Groq.
export async function GET() {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  try {
    const [row, hasKey, trades] = await Promise.all([
      prisma.aiInsight.findUnique({ where: { userId } }),
      hasApiKey(userId),
      loadClosedTrades(userId),
    ])
    const snapshot = buildLiveSnapshot(trades)
    const generatedMs = row?.generatedAt?.getTime() ?? 0
    const newTradesSince = row?.generatedAt
      ? trades.filter(t => new Date(t.exitTime || t.entryTime).getTime() > generatedMs).length
      : 0
    return NextResponse.json(shape(row, hasKey, { snapshot, newTradesSince }))
  } catch (err: any) {
    console.error('AI insights GET error:', err)
    return NextResponse.json({ error: 'Couldn’t load saved insights.' }, { status: 500 })
  }
}

// Generates fresh insights (at most once per cooldown window).
export async function POST(request: Request) {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  const body = await request.json().catch(() => ({}))
  const timeZone = isValidTimeZone(body?.timeZone) ? body.timeZone : undefined

  try {
    // Each user brings their own Groq key (Settings → AI Insights).
    const apiKey = await loadUserGroqKey(userId)
    const trades = await loadClosedTrades(userId)

    if (trades.length < AI_MIN_TRADES) {
      return NextResponse.json(
        { error: `You need at least ${AI_MIN_TRADES} closed trades for insights (you have ${trades.length}).` },
        { status: 422 },
      )
    }

    // Discipline logs covering the analysed period (one day of slack for time zones).
    const oldest = localDateKey(new Date(new Date(trades[trades.length - 1].entryTime).getTime() - 86_400_000), timeZone)
    const logs = await prisma.disciplineLog.findMany({
      where: { userId, date: { gte: oldest } },
      select: { date: true, followedRules: true, emotionalControl: true },
    })

    if (!(await claimCooldown(userId))) {
      const row = await prisma.aiInsight.findUnique({ where: { userId } })
      return NextResponse.json(
        { ...shape(row, true, { snapshot: buildLiveSnapshot(trades) }), error: 'Please wait a minute before generating again.' },
        { status: 429 },
      )
    }

    const summary = buildTradeSummary(trades, logs, timeZone)
    const { insights, model } = await generateInsights(summary, apiKey)

    const row = await prisma.aiInsight.update({
      where: { userId },
      data: {
        payload: insights as unknown as Prisma.InputJsonValue,
        model,
        tradeCount: trades.length,
        generatedAt: new Date(),
      },
    })
    return NextResponse.json(shape(row, true, { snapshot: buildLiveSnapshot(trades), newTradesSince: 0 }))
  } catch (err: any) {
    if (err instanceof InsightsError) {
      const row = await prisma.aiInsight.findUnique({ where: { userId } }).catch(() => null)
      return NextResponse.json(
        { ...shape(row, err.code !== 'NO_API_KEY'), error: err.message, code: err.code },
        { status: err.status },
      )
    }
    console.error('AI insights POST error:', err)
    return NextResponse.json({ error: 'Something went wrong generating insights.' }, { status: 500 })
  }
}
