import 'server-only'
import Groq, { APIError, AuthenticationError, PermissionDeniedError } from 'groq-sdk'
import prisma from '@/lib/db'
import { decryptSecret, isSecretBoxConfigured } from '@/lib/secret-box'
import { buildMessages, InsightsSchema, type AiErrorCode, type Insights, type TradeSummary } from '@/lib/ai-insights'

// Which models a key can use depends on the user's Groq plan (e.g. some keys
// have no Llama access), so we ask Groq for the key's models and use the
// first available from this list, falling back to the next one on failure.
const MODEL_PREFERENCE: { id: string; label: string; reasoning?: boolean }[] = [
  { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B' },
  { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B', reasoning: true },
  { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B', reasoning: true },
  { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B' },
]
const MAX_ATTEMPTS = 2

export const modelLabel = (id: string) => MODEL_PREFERENCE.find(m => m.id === id)?.label ?? id

/** Models from MODEL_PREFERENCE this key can use, best first. */
async function usableModels(groq: Groq): Promise<string[]> {
  const res = await groq.models.list()
  const available = new Set(res.data.filter(m => (m as { active?: boolean }).active !== false).map(m => m.id))
  return MODEL_PREFERENCE.map(m => m.id).filter(id => available.has(id))
}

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

/** Checks a key with a free models list call (no tokens used) and reports which model insights will use. */
export async function testGroqKey(apiKey: string): Promise<{ ok: true; model: string } | { ok: false; error: string }> {
  try {
    const models = await usableModels(client(apiKey))
    if (!models.length) return { ok: false, error: 'This key works, but has no access to any of the chat models YAFI uses.' }
    return { ok: true, model: modelLabel(models[0]) }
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

async function attempt(groq: Groq, model: string, messages: ReturnType<typeof buildMessages>, jsonMode = true): Promise<Insights> {
  const reasoning = MODEL_PREFERENCE.find(m => m.id === model)?.reasoning
  let res
  try {
    res = await groq.chat.completions.create({
      model,
      messages,
      ...(jsonMode ? { response_format: { type: 'json_object' as const } } : {}),
      temperature: 0.3,
      // Reasoning models think before answering: keep it short and out of the reply.
      ...(reasoning ? { reasoning_effort: 'low' as const, include_reasoning: false } : {}),
      max_completion_tokens: reasoning ? 6000 : 2000,
    })
  } catch (err) {
    // Some models don't take JSON mode; the prompt already demands JSON, so retry without it.
    if (jsonMode && err instanceof APIError && err.status === 400 && /response_format|json/i.test(err.message)) {
      return attempt(groq, model, messages, false)
    }
    throw err
  }
  const content = (res.choices[0]?.message?.content || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '')
  let json: unknown
  try {
    json = JSON.parse(content)
  } catch {
    throw new Error(`reply was not valid JSON (finish reason: ${res.choices[0]?.finish_reason ?? 'unknown'})`)
  }
  const parsed = InsightsSchema.safeParse(unwrap(json))
  if (parsed.success) return parsed.data
  const issue = parsed.error.issues[0]
  throw new Error(`reply had the wrong shape (${issue.path.join('.') || 'root'}: ${issue.message})`)
}

export async function generateInsights(summary: TradeSummary, apiKey: string): Promise<{ insights: Insights; model: string }> {
  const groq = client(apiKey)
  const messages = buildMessages(summary)

  let models: string[]
  try {
    models = await usableModels(groq)
  } catch (err) {
    if (err instanceof AuthenticationError || err instanceof PermissionDeniedError) {
      throw new InsightsError('Groq rejected your API key. Check or replace it in Settings.', 400, 'KEY_REJECTED')
    }
    models = MODEL_PREFERENCE.map(m => m.id) // couldn't list models; just try in order
  }
  if (!models.length) {
    throw new InsightsError('Your Groq key has no access to any of the chat models YAFI uses. Check your plan at console.groq.com.', 400, 'KEY_REJECTED')
  }

  const failures: { model: string; err: unknown }[] = []
  for (const model of models.slice(0, MAX_ATTEMPTS)) {
    try {
      return { insights: await attempt(groq, model, messages), model }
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
  const detail = failures.map(f => `${modelLabel(f.model)} → ${reason(f.err)}`).join(' | ')
  throw new InsightsError(`Couldn’t generate insights. ${detail}`, 502)
}
