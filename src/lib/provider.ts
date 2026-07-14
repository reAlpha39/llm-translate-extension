import type { ChatMessage } from './prompt'

export interface ProviderError {
  kind: 'unreachable' | 'forbidden' | 'timeout' | 'http'
  status?: number
}

type Result<T> = { ok: true } & T | { ok: false; error: ProviderError }

export const DEFAULT_TIMEOUT_MS = 30_000

function authHeaders(apiKey?: string): Record<string, string> {
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {}
}

async function request(url: string, init: RequestInit, timeoutMs: number): Promise<Result<{ body: unknown }>> {
  let res: Response
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  } catch (err) {
    const kind = err instanceof DOMException && err.name === 'TimeoutError' ? 'timeout' : 'unreachable'
    return { ok: false, error: { kind } }
  }
  // 401 (bad/missing key) and 403 (origin/permission) both mean "provider rejected us" →
  // the paused, retryable state, never a silent skip.
  if (res.status === 401 || res.status === 403) return { ok: false, error: { kind: 'forbidden', status: res.status } }
  if (!res.ok) return { ok: false, error: { kind: 'http', status: res.status } }
  try {
    return { ok: true, body: await res.json() }
  } catch {
    return { ok: false, error: { kind: 'http', status: res.status } }
  }
}

export async function chatBatch(
  endpoint: string,
  model: string,
  messages: ChatMessage[],
  apiKey?: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Result<{ content: string }>> {
  const result = await request(
    `${endpoint}/v1/chat/completions`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(apiKey) },
      // No response_format: {type:'json_object'} is rejected by LM Studio (HTTP 400,
      // "must be 'json_schema' or 'text'") and no single value is portable across
      // OpenAI/Ollama/LM Studio/hosted. The array contract is enforced by the prompt,
      // parseResponse, and the corrective-retry path in translator.ts.
      body: JSON.stringify({
        model,
        messages,
        temperature: 0,
        stream: false,
      }),
    },
    timeoutMs,
  )
  if (!result.ok) return result
  const content = (result.body as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]?.message?.content
  if (typeof content !== 'string') return { ok: false, error: { kind: 'http', status: 200 } }
  return { ok: true, content }
}

export async function listModels(
  endpoint: string,
  apiKey?: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Result<{ models: string[] }>> {
  const result = await request(`${endpoint}/v1/models`, { method: 'GET', headers: authHeaders(apiKey) }, timeoutMs)
  if (!result.ok) return result
  const data = (result.body as { data?: { id?: unknown }[] })?.data
  if (!Array.isArray(data)) return { ok: false, error: { kind: 'http', status: 200 } }
  return { ok: true, models: data.map((m) => String(m.id)) }
}
