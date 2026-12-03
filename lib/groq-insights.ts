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

export async function generateInsights(summary: TradeSummary, apiKey: string): Promise<{ insights: Insights; model: string }> {
  const groq = client(apiKey)
  const messages = buildMessages(summary)
  let lastError: unknown = null

  for (const model of [PRIMARY_MODEL, FALLBACK_MODEL]) {
    try {
      const res = await groq.chat.completions.create({
        model,
        messages,
        response_format: { type: 'json_object' },
        temperature: 0.3,
        max_completion_tokens: 2000,
      })
      const parsed = InsightsSchema.safeParse(JSON.parse(res.choices[0]?.message?.content || 'null'))
      if (parsed.success) return { insights: parsed.data, model }
      lastError = new Error(`${model} returned JSON in the wrong shape`)
    } catch (err) {
      // A bad key fails on every model; don't burn a second request on it.
      if (err instanceof AuthenticationError) {
        throw new InsightsError('Groq rejected your API key. Check or replace it in Settings.', 400, 'KEY_REJECTED')
      }
      lastError = err
    }
    console.warn(`AI insights: ${model} failed`, lastError instanceof Error ? lastError.message : lastError)
  }

  if (lastError instanceof APIError && lastError.status === 429) {
    throw new InsightsError('Your Groq key has hit its rate limit. Please try again in a minute.', 429, 'RATE_LIMITED')
  }
  throw new InsightsError('Couldn’t generate insights right now. Please try again shortly.', 502)
}
