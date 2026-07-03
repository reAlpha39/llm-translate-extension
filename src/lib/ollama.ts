import type { ChatMessage } from './prompt'

export interface OllamaError {
  kind: 'unreachable' | 'forbidden' | 'timeout' | 'http'
  status?: number
}

type Result<T> = { ok: true } & T | { ok: false; error: OllamaError }

export const DEFAULT_TIMEOUT_MS = 30_000

async function request(url: string, init: RequestInit, timeoutMs: number): Promise<Result<{ body: unknown }>> {
  let res: Response
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  } catch (err) {
    const kind = err instanceof DOMException && err.name === 'TimeoutError' ? 'timeout' : 'unreachable'
    return { ok: false, error: { kind } }
  }
  if (res.status === 403) return { ok: false, error: { kind: 'forbidden', status: 403 } }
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
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Result<{ content: string }>> {
  const result = await request(
    `${endpoint}/api/chat`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, stream: false, format: 'json', options: { temperature: 0 }, messages }),
    },
    timeoutMs,
  )
  if (!result.ok) return result
  const content = (result.body as { message?: { content?: unknown } })?.message?.content
  if (typeof content !== 'string') return { ok: false, error: { kind: 'http', status: 200 } }
  return { ok: true, content }
}

export async function listModels(
  endpoint: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Result<{ models: string[] }>> {
  const result = await request(`${endpoint}/api/tags`, { method: 'GET' }, timeoutMs)
  if (!result.ok) return result
  const models = (result.body as { models?: { name?: unknown }[] })?.models
  if (!Array.isArray(models)) return { ok: false, error: { kind: 'http', status: 200 } }
  return { ok: true, models: models.map((m) => String(m.name)) }
}
