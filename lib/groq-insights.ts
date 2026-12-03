import 'server-only'
import Groq, { APIError, AuthenticationError, PermissionDeniedError } from 'groq-sdk'
import prisma from '@/lib/db'
import { decryptSecret, isSecretBoxConfigured } from '@/lib/secret-box'
import { buildMessages, InsightsSchema, type AiErrorCode, type Insights, type TradeSummary } from '@/lib/ai-insights'

// The 70B model may not be enabled on every Groq plan; when it's refused,
// rate-limited or returns unusable JSON we retry once on the small model.
export const PRIMARY_MODEL = 'llama-3.3-70b-versatile'
export const FALLBACK_MODEL = 'llama-3.1-8b-instant'

export class InsightsError extends Error {
  constructor(message: string, readonly status: number, readonly code?: AiErrorCode) {
    super(message)
  }
}

const client = (apiKey: string) => new Groq({ apiKey, timeout: 25_000, maxRetries: 1 })

/** The user's decrypted Groq key, or an InsightsError explaining what to do. */
export async function loadUserGroqKey(userId: string): Promise<string> {
  const row = await prisma.userSettings.findUnique({ where: { userId }, select: { groqApiKey: true } })
  if (!row?.groqApiKey) {
    throw new InsightsError('Add your Groq API key in Settings to unlock AI insights.', 400, 'NO_API_KEY')
  }
  if (!isSecretBoxConfigured()) {
    throw new InsightsError('The server can’t read saved API keys right now (encryption secret missing).', 503)
  }
  try {
    return decryptSecret(row.groqApiKey, userId)
  } catch {
    throw new InsightsError('Your saved Groq key can’t be read anymore. Please enter it again in Settings.', 400, 'NO_API_KEY')
  }
}

/** Checks a key with a free models list call (no tokens used). */
export async function testGroqKey(apiKey: string): Promise<{ ok: true; primaryModel: boolean } | { ok: false; error: string }> {
  try {
    const models = await client(apiKey).models.list()
    return { ok: true, primaryModel: models.data.some(m => m.id === PRIMARY_MODEL) }
  } catch (err) {
    if (err instanceof AuthenticationError || err instanceof PermissionDeniedError) {
      return { ok: false, error: 'Groq rejected this key. Check you copied the whole key.' }
    }
    if (err instanceof APIError && err.status === 429) return { ok: false, error: 'Groq is rate-limiting this key. Try again in a minute.' }
    return { ok: false, error: 'Couldn’t reach Groq. Try again shortly.' }
  }
}

/** Accepts the expected object, or the same object wrapped in one extra key. */
function unwrap(json: unknown): unknown {
  if (json && typeof json === 'object' && !('summary' in json)) {
    const values = Object.values(json)
    if (values.length === 1 && values[0] && typeof values[0] === 'object') return values[0]
  }
  return json
}

/** Short, user-safe reason for a failed attempt (Groq messages never echo the key). */
function reason(err: unknown): string {
  if (err instanceof APIError) return `${err.status ?? 'network'}: ${err.message}`.slice(0, 220)
  return (err instanceof Error ? err.message : String(err)).slice(0, 220)
}

export async function generateInsights(summary: TradeSummary, apiKey: string): Promise<{ insights: Insights; model: string }> {
  const groq = client(apiKey)
  const messages = buildMessages(summary)
  const failures: { model: string; err: unknown }[] = []

  for (const model of [PRIMARY_MODEL, FALLBACK_MODEL]) {
    try {
      const res = await groq.chat.completions.create({
        model,
        messages,
        response_format: { type: 'json_object' },
        temperature: 0.3,
        max_completion_tokens: 2000,
      })
      const content = res.choices[0]?.message?.content || ''
      let json: unknown
      try {
        json = JSON.parse(content)
      } catch {
        throw new Error(`reply was not valid JSON (finish reason: ${res.choices[0]?.finish_reason ?? 'unknown'})`)
      }
      const parsed = InsightsSchema.safeParse(unwrap(json))
      if (parsed.success) return { insights: parsed.data, model }
      const issue = parsed.error.issues[0]
      throw new Error(`reply had the wrong shape (${issue.path.join('.') || 'root'}: ${issue.message})`)
    } catch (err) {
      // A bad key fails on every model; don't burn a second request on it.
      if (err instanceof AuthenticationError) {
        throw new InsightsError('Groq rejected your API key. Check or replace it in Settings.', 400, 'KEY_REJECTED')
      }
      failures.push({ model, err })
      console.warn(`AI insights: ${model} failed:`, reason(err))
    }
  }

  if (failures.every(f => f.err instanceof APIError && f.err.status === 429)) {
    throw new InsightsError('Your Groq key has hit its rate limit. Please try again in a minute.', 429, 'RATE_LIMITED')
  }
  const detail = failures.map(f => `${f.model} → ${reason(f.err)}`).join(' | ')
  throw new InsightsError(`Couldn’t generate insights. ${detail}`, 502)
}
