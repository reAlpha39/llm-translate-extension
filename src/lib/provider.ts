import type { ChatMessage } from './prompt'

export interface ProviderError {
  // 'http' = a real non-2xx status; 'bad-response' = a 2xx whose body we couldn't
  // use (not JSON, or missing the expected shape — e.g. no string message.content).
  kind: 'unreachable' | 'forbidden' | 'timeout' | 'http' | 'bad-response'
  status?: number
  /** Human-readable specifics for the log: response-body snippet, or why the shape was rejected. */
  detail?: string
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
  // Read the body once as text so we can show it whether it's an error page or unparseable.
  const text = await res.text().catch(() => '')
  if (!res.ok) {
    // Providers put their error message in the body (e.g. LM Studio "model not loaded",
    // an OpenAI-style {error:{message}}); surface a snippet so the log explains the failure.
    return { ok: false, error: { kind: 'http', status: res.status, detail: snippet(text) } }
  }
  try {
    return { ok: true, body: JSON.parse(text) }
  } catch {
    // A 2xx that isn't JSON: commonly an SSE stream (the endpoint ignored stream:false,
    // so the body is `data: {…}` lines), an HTML gateway/error page, a BOM-prefixed body,
    // or plain text. Show what actually came back so it's diagnosable.
    return {
      ok: false,
      error: { kind: 'bad-response', status: res.status, detail: `response was not JSON: ${snippet(text) ?? '(empty body)'}` },
    }
  }
}

const SNIPPET_MAX = 200

/**
 * Trim and cap a raw response body for a log detail; undefined if empty.
 * HTML error pages (an Express-style `<pre>Internal Server Error</pre>`, a proxy's
 * gateway page) are reduced to their gist so the popup shows the message, not markup.
 */
function snippet(text: string): string | undefined {
  let s = text.trim()
  if (!s) return undefined
  const isHtml = /^<(!doctype\b|html\b|pre\b|\?xml)/i.test(s) || /<\/(html|body|pre|title)>/i.test(s)
  if (isHtml) {
    const pre = s.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i)?.[1]
    const title = s.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
    s = (pre ?? title ?? s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
  }
  if (!s) return undefined
  return s.length > SNIPPET_MAX ? `${s.slice(0, SNIPPET_MAX)}…` : s
}

export async function chatBatch(
  endpoint: string,
  model: string,
  messages: ChatMessage[],
  apiKey?: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  extraParams: Record<string, unknown> = {},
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
      //
      // Merge order: extraParams (the user's JSON) can override the default temperature
      // and add provider knobs (reasoning_effort / think / enable_thinking / top_p / …),
      // but model, messages, and stream are spread last so they always win.
      body: JSON.stringify({
        temperature: 0,
        ...extraParams,
        model,
        messages,
        stream: false,
      }),
    },
    timeoutMs,
  )
  if (!result.ok) return result
  const message = (result.body as { choices?: { message?: Record<string, unknown> }[] })?.choices?.[0]?.message
  const content = message?.content
  if (typeof content !== 'string') {
    // 200 + valid JSON, but no usable text. Reasoning/preview models (e.g. hy3) often
    // return content:null with the text under reasoning_content, or content as an
    // array of parts. Report the actual shape so it's fixable, not just "http 200".
    return { ok: false, error: { kind: 'bad-response', status: 200, detail: describeMissingContent(result.body, message) } }
  }
  return { ok: true, content }
}

/** Explain why a 2xx chat response had no string content, naming the actual shape. */
function describeMissingContent(body: unknown, message: Record<string, unknown> | undefined): string {
  if (!Array.isArray((body as { choices?: unknown }).choices)) {
    return `no choices[] in response: ${snippet(JSON.stringify(body)) ?? 'empty'}`
  }
  if (!message) return 'choices[0] has no message object'
  const content = message.content
  const type = content === null ? 'null' : Array.isArray(content) ? 'array' : typeof content
  return `message.content is ${type} (message keys: ${Object.keys(message).join(', ') || 'none'})`
}

export async function listModels(
  endpoint: string,
  apiKey?: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Result<{ models: string[] }>> {
  const result = await request(`${endpoint}/v1/models`, { method: 'GET', headers: authHeaders(apiKey) }, timeoutMs)
  if (!result.ok) return result
  const data = (result.body as { data?: { id?: unknown }[] })?.data
  if (!Array.isArray(data)) {
    return { ok: false, error: { kind: 'bad-response', status: 200, detail: `no data[] array in /v1/models: ${snippet(JSON.stringify(result.body)) ?? 'empty'}` } }
  }
  return { ok: true, models: data.map((m) => String(m.id)) }
}
