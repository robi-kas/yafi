import { describe, it, expect } from 'vitest'
import { buildTradeSummary, buildLiveSnapshot, buildMessages, correlation, localDateKey, isValidTimeZone, InsightsSchema } from '../lib/ai-insights'

let n = 0
const trade = (o: Partial<any>) => ({
  id: `t${n++}`,
  symbol: 'EURUSD',
  market: 'forex',
  direction: 'buy',
  entryPrice: 1.1,
  stopLoss: 1.099,
  takeProfit: 1.103,
  lotSize: 1,
  exitPrice: 1.102,
  tradeStatus: 'closed',
  entryTime: '2026-03-02T10:00:00Z',
  strategy: 'Breakout',
  tags: [],
  ...o,
})

const trades = [
  trade({ profitLoss: 200, session: 'London', emotionBefore: 2, emotionAfter: 3, mistakeTags: [] }),
  trade({ profitLoss: 150, session: 'London', emotionBefore: 3, emotionAfter: 2 }),
  trade({ profitLoss: -100, session: 'New York', direction: 'sell', emotionBefore: 8, emotionAfter: 9, mistakeTags: ['FOMO'], emotionTags: ['FOMO'] }),
  trade({ profitLoss: -100, session: 'New York', direction: 'sell', emotionBefore: 9, mistakeTags: ['FOMO', 'Entered Early'], entryTime: '2026-03-03T23:30:00Z' }),
  trade({ profitLoss: 0, session: 'Asia', entryModel: 'UNKNOWN' }),
] as any[]

describe('ai insights: summary statistics', () => {
  const s = buildTradeSummary(trades, [], 'UTC')

  it('overview matches the shared metrics (win rate excludes breakevens)', () => {
    expect(s.overview.closedTrades).toBe(5)
    expect(s.overview.wins).toBe(2)
    expect(s.overview.losses).toBe(2)
    expect(s.overview.breakevens).toBe(1)
    expect(s.overview.winRatePct).toBe(50)
    expect(s.overview.netPnl).toBe(150)
  })

  it('groups by session and direction, flagging small samples', () => {
    const london = s.performance.bySession.find(g => g.key === 'London')!
    expect(london.trades).toBe(2)
    expect(london.winRatePct).toBe(100)
    expect(london.smallSample).toBe(true)
    const sell = s.performance.byDirection.find(g => g.key === 'Sell')!
    expect(sell.winRatePct).toBe(0)
    expect(sell.netPnl).toBe(-200)
  })

  it('reports mistakes with when they happen', () => {
    const fomo = s.mistakes.byMistake.find(m => m.key === 'FOMO')!
    expect(fomo.trades).toBe(2)
    expect(fomo.mostCommonSession).toBe('New York')
    expect(s.mistakes.tradesWithoutMistakes!.trades).toBe(3)
  })

  it('compares emotion scores on wins vs losses (ignoring unset 0s)', () => {
    expect(s.emotions.avgEmotionBefore.wins).toBe(2.5)
    expect(s.emotions.avgEmotionBefore.losses).toBe(8.5)
    expect(s.emotions.avgEmotionAfter.losses).toBe(9)
    expect(s.emotions.tradesWithEmotionScores).toBe(4)
  })

  it('drops UNKNOWN entry models', () => {
    expect(s.setups.byEntryModel.find(g => g.key === 'UNKNOWN')).toBeUndefined()
  })

  it('never sends notes or free text to the model', () => {
    const withNotes = trades.map(t => ({ ...t, notes: 'SECRET NOTE', lessonLearned: 'SECRET LESSON' }))
    const prompt = JSON.stringify(buildMessages(buildTradeSummary(withNotes, [], 'UTC')))
    expect(prompt).not.toContain('SECRET')
  })

  it('computes risk, weekday, streak and live snapshot metrics', () => {
    expect(s.risk.tradesWithStopLoss).toBe(5)
    expect(s.risk.tradesWithoutStopLoss).toBe(0)
    expect(s.performance.byWeekday.length).toBeGreaterThan(0)
    expect(s.performance.recentForm.maxWinStreak).toBe(2)
    expect(s.performance.recentForm.maxLossStreak).toBe(2)

    const snap = buildLiveSnapshot(trades)
    expect(snap.closedTrades).toBe(5)
    expect(snap.netPnl).toBe(150)
    expect(snap.bestSymbol?.symbol).toBe('EURUSD')
    expect(snap.bestSession?.session).toBe('London')
  })
})

describe('ai insights: discipline matching', () => {
  it('matches trades to discipline days in the trader’s time zone', () => {
    const logs = [
      { date: '2026-03-02', followedRules: true, emotionalControl: 9 },
      { date: '2026-03-04', followedRules: false, emotionalControl: 3 },
    ]
    // 2026-03-03 23:30 UTC is already 2026-03-04 in Addis Ababa (UTC+3).
    const local = buildTradeSummary(trades, logs, 'Africa/Addis_Ababa')
    expect(local.discipline.brokeRules?.trades).toBe(1)
    const utc = buildTradeSummary(trades, logs, 'UTC')
    expect(utc.discipline.brokeRules).toBeNull()
    expect(utc.discipline.followedRules?.days).toBe(1)
  })

  it('localDateKey / isValidTimeZone', () => {
    expect(localDateKey('2026-03-03T23:30:00Z', 'Africa/Addis_Ababa')).toBe('2026-03-04')
    expect(localDateKey('2026-03-03T23:30:00Z', 'Not/AZone')).toBe('2026-03-03')
    expect(isValidTimeZone('Europe/London')).toBe(true)
    expect(isValidTimeZone('nope')).toBe(false)
  })

  it('correlation needs 5+ points and variance', () => {
    expect(correlation([1, 2, 3], [1, 2, 3])).toBeNull()
    expect(correlation([1, 2, 3, 4, 5], [2, 4, 6, 8, 10])).toBe(1)
    expect(correlation([1, 1, 1, 1, 1], [1, 2, 3, 4, 5])).toBeNull()
  })
})

describe('ai insights: model response validation', () => {
  const section = { headline: 'h', tone: 'positive', points: ['a'] }
  const valid = {
    summary: 's', performance: section, mistakes: section, setups: section, emotions: section, discipline: section,
    recommendations: [{ title: 'a', detail: 'b' }, { title: 'c', detail: 'd' }, { title: 'e', detail: 'f' }, { title: 'g', detail: 'h' }],
  }

  it('accepts a valid response, trimming to 3 recommendations', () => {
    const r = InsightsSchema.parse(valid)
    expect(r.recommendations).toHaveLength(3)
  })

  it('drops blank bullets', () => {
    expect(InsightsSchema.parse({ ...valid, mistakes: { ...section, points: ['  ', 'x'] } }).mistakes.points).toEqual(['x'])
  })

  it('tolerates an unknown tone but rejects missing sections', () => {
    expect(InsightsSchema.parse({ ...valid, setups: { ...section, tone: 'great' } }).setups.tone).toBe('neutral')
    const { discipline: _d, ...missing } = valid
    expect(InsightsSchema.safeParse(missing).success).toBe(false)
  })

  it('accepts upgraded scorecard, stop/keep doing and next-session plan fields', () => {
    const upgraded = {
      ...valid,
      coachScore: { overall: 120, edge: 74, discipline: 81, risk: 65, consistency: 70, grade: 'B+', verdict: 'Solid edge.' },
      keepDoing: [{ title: 'London setups', detail: '100% WR' }],
      stopDoing: [{ title: 'NY revenge', detail: '-$200' }],
      nextSessionPlan: { focus: 'London only', ruleToFollow: 'Stop after 2 losses', maxTradesSuggestion: 'Max 3/day', avoidWindow: null },
      performance: { ...section, keyMetric: 'London 100% WR', action: 'Stick to London.' },
    }
    const parsed = InsightsSchema.parse(upgraded)
    expect(parsed.coachScore?.overall).toBe(100) // clamped to 0-100
    expect(parsed.coachScore?.grade).toBe('B+')
    expect(parsed.keepDoing).toHaveLength(1)
    expect(parsed.nextSessionPlan?.focus).toBe('London only')
    expect(parsed.performance.keyMetric).toBe('London 100% WR')
  })
})
