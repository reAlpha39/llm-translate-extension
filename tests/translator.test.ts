import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing'
import { TranslationCache } from '../src/lib/cache'
import { DEFAULT_PROMPT_TEMPLATE } from '../src/lib/prompt'
import type { Settings } from '../src/lib/settings'
import { translateSegments, type TranslatorDeps } from '../src/lib/translator'

beforeEach(() => fakeBrowser.reset())

const settings: Settings = {
  endpoint: 'http://localhost:11434',
  apiKey: '',
  model: 'llama3.2',
  targetLang: 'es',
  sourceLang: '',
  maxSegments: 10,
  maxChars: 1500,
  promptTemplate: DEFAULT_PROMPT_TEMPLATE,
  extraParams: '',
}

/** Extract the source-text array from Hy-MT2's single-message prompt (### Source Data section). */
const parseTexts = (messages: { content: string }[]): string[] => {
  const c = messages[messages.length - 1].content
  const marker = '### Source Data\n'
  // renderPrompt emits the JSON payload as the single line after the marker
  // (JSON.stringify never emits a raw newline); a corrective ### Retry block, if
  // present, is appended after it — so the first line is always the payload.
  const payloadLine = c.slice(c.indexOf(marker) + marker.length).split('\n')[0]
  return JSON.parse(payloadLine) as string[]
}

/** chat stub: maps the single-message prompt's source array through fn, returns Ollama-shaped content */
const chatFromFn = (fn: (texts: string[], corrective: boolean) => string) =>
  vi.fn(async (_e: string, _m: string, messages: { role: string; content: string }[]) => {
    const texts = parseTexts(messages)
    const corrective = messages[messages.length - 1].content.includes('previous answer was invalid')
    return { ok: true as const, content: fn(texts, corrective) }
  })

const deps = (chat: TranslatorDeps['chat']): TranslatorDeps => ({
  settings,
  cache: new TranslationCache(10),
  chat,
})

describe('translateSegments', () => {
  it('translates a batch and preserves ids', async () => {
    const chat = chatFromFn((texts) => JSON.stringify(texts.map((t) => `ES:${t}`)))
    const { results, providerDown } = await translateSegments(
      [{ id: 7, text: 'hello' }, { id: 9, text: 'bye' }],
      deps(chat),
    )
    expect(providerDown).toBe(false)
    expect(results).toEqual([
      { id: 7, translated: 'ES:hello' },
      { id: 9, translated: 'ES:bye' },
    ])
  })

  it('serves cache hits without calling chat', async () => {
    const chat = chatFromFn((texts) => JSON.stringify(texts.map((t) => `ES:${t}`)))
    const d = deps(chat)
    await translateSegments([{ id: 1, text: 'hello' }], d)
    await translateSegments([{ id: 2, text: 'hello' }], d)
    expect(chat).toHaveBeenCalledTimes(1)
  })

  it('splits a garbage batch in half to isolate a poison segment', async () => {
    const chat = chatFromFn((texts) =>
      texts.includes('POISON') ? 'not json at all' : JSON.stringify(texts.map((t) => `ES:${t}`)),
    )
    const { results } = await translateSegments(
      [
        { id: 1, text: 'a' },
        { id: 2, text: 'POISON' },
        { id: 3, text: 'c' },
        { id: 4, text: 'd' },
      ],
      deps(chat),
    )
    expect(results.find((r) => r.id === 1)?.translated).toBe('ES:a')
    expect(results.find((r) => r.id === 3)?.translated).toBe('ES:c')
    expect(results.find((r) => r.id === 4)?.translated).toBe('ES:d')
    expect(results.find((r) => r.id === 2)?.translated).toBeNull()
  })

  it('rejects token-mangled output, retries with corrective note, accepts fix', async () => {
    const chat = chatFromFn((texts, corrective) =>
      JSON.stringify(texts.map((t) => (corrective ? `[[1]]ok[[/1]]` : t.replaceAll('[[', '')))),
    )
    const { results } = await translateSegments([{ id: 1, text: '[[1]]hi[[/1]]' }], deps(chat))
    expect(results[0].translated).toBe('[[1]]ok[[/1]]')
    expect(chat).toHaveBeenCalledTimes(2)
  })

  it('falls back to null after corrective retry also fails', async () => {
    const chat = chatFromFn((texts) => JSON.stringify(texts.map(() => 'no tokens here')))
    const { results } = await translateSegments([{ id: 1, text: '[[1]]hi[[/1]]' }], deps(chat))
    expect(results[0].translated).toBeNull()
  })

  it('never caches invalid translations', async () => {
    let calls = 0
    const chat = chatFromFn((texts) => {
      calls++
      return calls <= 2 // first attempt + corrective retry both bad
        ? JSON.stringify(texts.map(() => 'broken'))
        : JSON.stringify(texts.map(() => '[[1]]bien[[/1]]'))
    })
    const d = deps(chat)
    await translateSegments([{ id: 1, text: '[[1]]hi[[/1]]' }], d)
    const second = await translateSegments([{ id: 2, text: '[[1]]hi[[/1]]' }], d)
    expect(second.results[0].translated).toBe('[[1]]bien[[/1]]') // re-asked, not served from cache
  })

  it('reports providerDown and nulls remaining segments on unreachable', async () => {
    const chat = vi.fn(async () => ({ ok: false as const, error: { kind: 'unreachable' as const } }))
    const { results, providerDown } = await translateSegments([{ id: 1, text: 'a' }], deps(chat))
    expect(providerDown).toBe(true)
    expect(results).toEqual([{ id: 1, translated: null }])
  })

  it('treats forbidden (revoked permission / OLLAMA_ORIGINS) as providerDown, not a silent skip', async () => {
    const chat = vi.fn(async () => ({ ok: false as const, error: { kind: 'forbidden' as const, status: 403 } }))
    const { results, providerDown } = await translateSegments([{ id: 1, text: 'a' }], deps(chat))
    expect(providerDown).toBe(true)
    expect(results).toEqual([{ id: 1, translated: null }])
  })

  it('leaves other http errors as a non-fatal skip (providerDown stays false)', async () => {
    const chat = vi.fn(async () => ({ ok: false as const, error: { kind: 'http' as const, status: 500 } }))
    const { results, providerDown } = await translateSegments([{ id: 1, text: 'a' }], deps(chat))
    expect(providerDown).toBe(false)
    expect(results).toEqual([{ id: 1, translated: null }])
  })

  it('caps in-flight chat calls at 2', async () => {
    let inFlight = 0
    let peak = 0
    const chat = vi.fn(async (_e: string, _m: string, messages: { content: string }[]) => {
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((r) => setTimeout(r, 20))
      inFlight--
      const texts = parseTexts(messages)
      return { ok: true as const, content: JSON.stringify(texts.map((t) => `ES:${t}`)) }
    })
    // 30 segments with maxSegments 10 → 3 batches issued concurrently inside translateSegments
    const segments = Array.from({ length: 30 }, (_, i) => ({ id: i, text: `s${i}` }))
    await translateSegments(segments, deps(chat))
    expect(peak).toBeLessThanOrEqual(2)
  })

  it('shares the in-flight cap across concurrent translateSegments calls (global max 2)', async () => {
    let inFlight = 0
    let peak = 0
    const chat = vi.fn(async (_e: string, _m: string, messages: { content: string }[]) => {
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((r) => setTimeout(r, 20))
      inFlight--
      const texts = parseTexts(messages)
      return { ok: true as const, content: JSON.stringify(texts.map((t) => `ES:${t}`)) }
    })
    const batchOf = (base: number) =>
      Array.from({ length: 30 }, (_, i) => ({ id: base + i, text: `s${base + i}` }))
    // Two concurrent callers (mirrors DRAIN_WORKERS + selection popup) share one semaphore.
    await Promise.all([
      translateSegments(batchOf(0), { settings, cache: new TranslationCache(100), chat }),
      translateSegments(batchOf(100), { settings, cache: new TranslationCache(100), chat }),
    ])
    expect(peak).toBeLessThanOrEqual(2)
  })

  it('passes settings.apiKey to chat as the 4th argument', async () => {
    const chat = vi.fn(
      async (_e: string, _m: string, messages: { content: string }[], _apiKey?: string, _timeoutMs?: number, _extraParams?: Record<string, unknown>) => {
        const texts = parseTexts(messages)
        return { ok: true as const, content: JSON.stringify(texts.map((t) => `ES:${t}`)) }
      },
    )
    const keyed: Settings = { ...settings, apiKey: 'sk-abc' }
    await translateSegments([{ id: 1, text: 'hi' }], { settings: keyed, cache: new TranslationCache(10), chat })
    expect(chat.mock.calls[0][3]).toBe('sk-abc')
  })

  it('uses settings.promptTemplate to build the user message', async () => {
    const chat = vi.fn(async (_e: string, _m: string, messages: { content: string }[]) => {
      const texts = parseTexts(messages)
      return { ok: true as const, content: JSON.stringify(texts.map((t) => `ES:${t}`)) }
    })
    const tpl = 'MARKER into {{targetLang}}\n### Source Data\n{{texts}}'
    const { results } = await translateSegments(
      [{ id: 1, text: 'hi' }],
      { settings: { ...settings, promptTemplate: tpl }, cache: new TranslationCache(10), chat },
    )
    expect(results[0].translated).toBe('ES:hi')
    const sent = chat.mock.calls[0][2] as { role: string; content: string }[]
    expect(sent).toHaveLength(1)
    expect(sent[0].content).toContain('MARKER into Spanish')
    expect(sent[0].content).toContain('["hi"]')
  })

  it('does not serve cache entries across different prompt templates', async () => {
    const chat = vi.fn(async (_e: string, _m: string, messages: { content: string }[]) => {
      const texts = parseTexts(messages)
      return { ok: true as const, content: JSON.stringify(texts.map((t) => `ES:${t}`)) }
    })
    const cache = new TranslationCache(10)
    const base = 'base {{targetLang}}\n### Source Data\n{{texts}}'
    const other = 'other {{targetLang}}\n### Source Data\n{{texts}}'
    await translateSegments(
      [{ id: 1, text: 'hello' }],
      { settings: { ...settings, promptTemplate: base }, cache, chat },
    )
    await translateSegments(
      [{ id: 2, text: 'hello' }],
      { settings: { ...settings, promptTemplate: other }, cache, chat },
    )
    expect(chat).toHaveBeenCalledTimes(2) // same text, different template → cache miss
  })

  it('passes settings.sourceLang to buildMessages (prompt pins direction)', async () => {
    const chat = vi.fn(async (_e: string, _m: string, messages: { content: string }[]) => {
      const texts = parseTexts(messages)
      return { ok: true as const, content: JSON.stringify(texts.map((t) => `ES:${t}`)) }
    })
    await translateSegments(
      [{ id: 1, text: 'hi' }],
      { settings: { ...settings, sourceLang: 'ja' }, cache: new TranslationCache(10), chat },
    )
    expect((chat.mock.calls[0][2] as { content: string }[])[0].content).toContain(
      'Translate from Japanese into Spanish.',
    )
  })

  it('does not serve cache entries across different source languages', async () => {
    const chat = vi.fn(async (_e: string, _m: string, messages: { content: string }[]) => {
      const texts = parseTexts(messages)
      return { ok: true as const, content: JSON.stringify(texts.map((t) => `ES:${t}`)) }
    })
    const cache = new TranslationCache(10)
    await translateSegments([{ id: 1, text: 'hello' }], { settings, cache, chat })
    await translateSegments(
      [{ id: 2, text: 'hello' }],
      { settings: { ...settings, sourceLang: 'ja' }, cache, chat },
    )
    expect(chat).toHaveBeenCalledTimes(2) // same text, different source lang → cache miss
  })

  it('passes parsed extraParams to the provider (arg index 5)', async () => {
    const chat = vi.fn(
      async (_e: string, _m: string, _messages: { content: string }[], _apiKey?: string, _timeoutMs?: number, extraParams?: Record<string, unknown>) => ({
        ok: true as const,
        content: '["ES:hi"]',
      }),
    )
    const d: TranslatorDeps = {
      settings: { ...settings, extraParams: '{"reasoning_effort":"low"}' },
      cache: new TranslationCache(10),
      chat,
    }
    await translateSegments([{ id: 1, text: 'hi' }], d)
    expect(chat).toHaveBeenCalledTimes(1)
    expect(chat.mock.calls[0][5]).toEqual({ reasoning_effort: 'low' })
  })

  it('degrades a corrupt stored extraParams to {} instead of throwing', async () => {
    const chat = vi.fn(
      async (_e: string, _m: string, _messages: { content: string }[], _apiKey?: string, _timeoutMs?: number, extraParams?: Record<string, unknown>) => ({
        ok: true as const,
        content: '["ES:hi"]',
      }),
    )
    const d: TranslatorDeps = {
      settings: { ...settings, extraParams: '{bad json' },
      cache: new TranslationCache(10),
      chat,
    }
    const { providerDown } = await translateSegments([{ id: 1, text: 'hi' }], d)
    expect(providerDown).toBe(false)
    expect(chat.mock.calls[0][5]).toEqual({})
  })
})
