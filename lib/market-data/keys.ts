import 'server-only'
// Users' own market data API keys, encrypted at rest exactly like the Groq key
// (lib/secret-box.ts). The browser only ever sees whether a key is saved and
// its last 4 characters.
import prisma from '@/lib/db'
import { getOrCreateSettings } from '@/lib/user-settings'
import { decryptSecret, encryptSecret, isSecretBoxConfigured } from '@/lib/secret-box'
import type { Provider } from './providers'

const FIELDS = {
  twelvedata: { key: 'twelveDataKey', hint: 'twelveDataKeyHint' },
  alphavantage: { key: 'alphaVantageKey', hint: 'alphaVantageKeyHint' },
} as const

export const PROVIDERS = Object.keys(FIELDS) as Provider[]
export const isProvider = (v: unknown): v is Provider => typeof v === 'string' && v in FIELDS

export interface KeyStatus {
  configured: boolean
  hint: string | null
}

export async function keyStatuses(userId: string): Promise<Record<Provider, KeyStatus>> {
  const s = await prisma.userSettings.findUnique({
    where: { userId },
    select: { twelveDataKey: true, twelveDataKeyHint: true, alphaVantageKey: true, alphaVantageKeyHint: true },
  })
  return {
    twelvedata: { configured: !!s?.twelveDataKey, hint: s?.twelveDataKey ? s.twelveDataKeyHint : null },
    alphavantage: { configured: !!s?.alphaVantageKey, hint: s?.alphaVantageKey ? s.alphaVantageKeyHint : null },
  }
}

export async function saveKey(userId: string, provider: Provider, apiKey: string) {
  await getOrCreateSettings(userId)
  const f = FIELDS[provider]
  await prisma.userSettings.update({
    where: { userId },
    data: { [f.key]: encryptSecret(apiKey, userId), [f.hint]: apiKey.slice(-4) },
  })
}

export async function removeKey(userId: string, provider: Provider) {
  const f = FIELDS[provider]
  await prisma.userSettings.updateMany({ where: { userId }, data: { [f.key]: null, [f.hint]: null } })
}

/** Decrypted keys the user has saved (unreadable keys are treated as missing). */
export async function loadKeys(userId: string): Promise<Partial<Record<Provider, string>>> {
  const s = await prisma.userSettings.findUnique({ where: { userId }, select: { twelveDataKey: true, alphaVantageKey: true } })
  if (!s || !isSecretBoxConfigured()) return {}
  const out: Partial<Record<Provider, string>> = {}
  for (const p of PROVIDERS) {
    const box = s[FIELDS[p].key]
    if (!box) continue
    try {
      out[p] = decryptSecret(box, userId)
    } catch {
      // Encrypted under an old secret: the user re-enters it in Settings.
    }
  }
  return out
}
