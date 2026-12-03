export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { getUserId, unauthorized } from '@/lib/auth'
import { getOrCreateSettings } from '@/lib/user-settings'
import { encryptSecret, isSecretBoxConfigured } from '@/lib/secret-box'
import { InsightsError, loadUserGroqKey, testGroqKey } from '@/lib/groq-insights'

// Manages the user's own Groq API key. The key itself is write-only: no
// response ever contains it, only whether one is saved and its last 4 chars.

const KEY_RE = /^[A-Za-z0-9_-]{20,200}$/

function cleanKey(v: unknown): string | null {
  const k = typeof v === 'string' ? v.trim() : ''
  return KEY_RE.test(k) ? k : null
}

async function status(userId: string) {
  const s = await prisma.userSettings.findUnique({ where: { userId }, select: { groqApiKey: true, groqKeyHint: true } })
  return { configured: !!s?.groqApiKey, hint: s?.groqApiKey ? s.groqKeyHint : null, encryptionReady: isSecretBoxConfigured() }
}

export async function GET() {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  try {
    return NextResponse.json(await status(userId))
  } catch (err) {
    console.error('AI key GET error:', err)
    return NextResponse.json({ error: 'Couldn’t load your AI settings.' }, { status: 500 })
  }
}

// PUT { apiKey } saves (or replaces) the key, encrypted.
export async function PUT(request: Request) {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  if (!isSecretBoxConfigured()) {
    return NextResponse.json({ error: 'Saving API keys isn’t available yet: the server’s encryption secret is not set.' }, { status: 503 })
  }
  const body = await request.json().catch(() => ({}))
  const apiKey = cleanKey(body?.apiKey)
  if (!apiKey) return NextResponse.json({ error: 'That doesn’t look like a Groq API key.' }, { status: 400 })
  try {
    await getOrCreateSettings(userId)
    await prisma.userSettings.update({
      where: { userId },
      data: { groqApiKey: encryptSecret(apiKey, userId), groqKeyHint: apiKey.slice(-4) },
    })
    return NextResponse.json(await status(userId))
  } catch (err) {
    console.error('AI key PUT error:', err)
    return NextResponse.json({ error: 'Couldn’t save your key.' }, { status: 500 })
  }
}

// POST { action: "test", apiKey? } tests the typed key, or the saved one if omitted.
export async function POST(request: Request) {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  const body = await request.json().catch(() => ({}))
  if (body?.action !== 'test') return NextResponse.json({ error: 'Unknown action' }, { status: 400 })

  let apiKey: string | null
  if (body.apiKey) {
    apiKey = cleanKey(body.apiKey)
    if (!apiKey) return NextResponse.json({ ok: false, error: 'That doesn’t look like a Groq API key.' })
  } else {
    try {
      apiKey = await loadUserGroqKey(userId)
    } catch (err) {
      if (err instanceof InsightsError) return NextResponse.json({ ok: false, error: err.message })
      throw err
    }
  }
  return NextResponse.json(await testGroqKey(apiKey))
}

export async function DELETE() {
  const userId = await getUserId()
  if (!userId) return unauthorized()
  try {
    await prisma.userSettings.updateMany({ where: { userId }, data: { groqApiKey: null, groqKeyHint: null } })
    return NextResponse.json(await status(userId))
  } catch (err) {
    console.error('AI key DELETE error:', err)
    return NextResponse.json({ error: 'Couldn’t remove your key.' }, { status: 500 })
  }
}
