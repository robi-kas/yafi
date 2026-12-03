export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { getUserId, unauthorized } from '@/lib/auth'
import { isSecretBoxConfigured } from '@/lib/secret-box'
import { isProvider, keyStatuses, loadKeys, removeKey, saveKey } from '@/lib/market-data/keys'
import { MarketDataError, testAlphaVantageKey, testTwelveDataKey } from '@/lib/market-data/providers'

// Market data keys (Twelve Data, Alpha Vantage). Write-only, like the Groq key:
// responses only say whether a key is saved and its last 4 characters.

const KEY_RE = /^[A-Za-z0-9_-]{8,200}$/
const cleanKey = (v: unknown) => {
  const k = typeof v === 'string' ? v.trim() : ''
  return KEY_RE.test(k) ? k : null
}

async function status(userId: string) {
  return { ...(await keyStatuses(userId)), encryptionReady: isSecretBoxConfigured() }
}

export async function GET() {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  try {
    return NextResponse.json(await status(userId))
  } catch (err) {
    console.error('Market data key GET error:', err)
    return NextResponse.json({ error: 'Couldn’t load your market data settings.' }, { status: 500 })
  }
}

// PUT { provider, apiKey }
export async function PUT(request: Request) {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  if (!isSecretBoxConfigured()) {
    return NextResponse.json({ error: 'Saving API keys isn’t available yet: the server’s encryption secret is not set.' }, { status: 503 })
  }
  const body = await request.json().catch(() => ({}))
  if (!isProvider(body?.provider)) return NextResponse.json({ error: 'Unknown provider' }, { status: 400 })
  const apiKey = cleanKey(body?.apiKey)
  if (!apiKey) return NextResponse.json({ error: 'That doesn’t look like an API key.' }, { status: 400 })
  try {
    await saveKey(userId, body.provider, apiKey)
    return NextResponse.json(await status(userId))
  } catch (err) {
    console.error('Market data key PUT error:', err)
    return NextResponse.json({ error: 'Couldn’t save your key.' }, { status: 500 })
  }
}

// POST { action: "test", provider, apiKey? } tests the typed key, or the saved one.
export async function POST(request: Request) {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  const body = await request.json().catch(() => ({}))
  if (body?.action !== 'test' || !isProvider(body?.provider)) return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  const apiKey = body.apiKey ? cleanKey(body.apiKey) : (await loadKeys(userId))[body.provider as 'twelvedata' | 'alphavantage'] ?? null
  if (!apiKey) return NextResponse.json({ ok: false, error: body.apiKey ? 'That doesn’t look like an API key.' : 'No saved key to test.' })
  try {
    const message = body.provider === 'twelvedata' ? await testTwelveDataKey(apiKey) : await testAlphaVantageKey(apiKey)
    return NextResponse.json({ ok: true, message })
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof MarketDataError ? err.message : 'Couldn’t reach the provider. Try again shortly.' })
  }
}

// DELETE ?provider=twelvedata
export async function DELETE(request: Request) {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  const provider = new URL(request.url).searchParams.get('provider')
  if (!isProvider(provider)) return NextResponse.json({ error: 'Unknown provider' }, { status: 400 })
  try {
    await removeKey(userId, provider)
    return NextResponse.json(await status(userId))
  } catch (err) {
    console.error('Market data key DELETE error:', err)
    return NextResponse.json({ error: 'Couldn’t remove your key.' }, { status: 500 })
  }
}
