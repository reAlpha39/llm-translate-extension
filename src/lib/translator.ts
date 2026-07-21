import { TranslationCache, cacheKey } from './cache'
import { makeBatches } from './batcher'
import type { SegmentPayload, SegmentResult } from './messages'
import { chatBatch } from './provider'
import { buildMessages, parseResponse } from './prompt'
import type { Settings } from './settings'
import { validateTokens } from './placeholder'
import { parseExtraParams } from './optionsSave'

export interface TranslatorDeps {
  settings: Settings
  cache: TranslationCache
  chat: typeof chatBatch
}

const MAX_IN_FLIGHT = 2

function makeSemaphore(limit: number) {
  let active = 0
  const waiters: (() => void)[] = []
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= limit) await new Promise<void>((r) => waiters.push(r))
    active++
    try {
      return await fn()
    } finally {
      active--
      waiters.shift()?.()
    }
  }
}

// Module-scoped so ALL concurrent callers share the cap: the content script runs
// DRAIN_WORKERS translateSegments loops plus selection-popup calls at once, and the
// Global Constraint is a hard "max 2 in-flight provider requests" across the process.
const withSlot = makeSemaphore(MAX_IN_FLIGHT)

export async function translateSegments(
  segments: SegmentPayload[],
  deps: TranslatorDeps,
): Promise<{ results: SegmentResult[]; providerDown: boolean }> {
  const { settings, cache } = deps
  const model = settings.model
  if (!model) {
    return { results: segments.map((s) => ({ id: s.id, translated: null })), providerDown: false }
  }

  // Validated at save time; a corrupt stored value must degrade to {} rather than
  // crash every translation.
  let extraParams: Record<string, unknown> = {}
  try {
    extraParams = parseExtraParams(settings.extraParams)
  } catch {
    extraParams = {}
  }

  const results = new Map<number, string | null>()
  let providerDown = false

  // 1. Cache pass
  const misses: SegmentPayload[] = []
  for (const seg of segments) {
    const hit = await cache.get(
      await cacheKey(model, settings.targetLang, seg.text, settings.promptTemplate, settings.sourceLang, settings.extraParams),
    )
    if (hit !== undefined) results.set(seg.id, hit)
    else misses.push(seg)
  }

  const attempt = async (batch: SegmentPayload[], corrective: boolean): Promise<void> => {
    if (providerDown) {
      for (const seg of batch) results.set(seg.id, null)
      return
    }
    const texts = batch.map((s) => s.text)
    const response = await withSlot(() =>
      deps.chat(
        settings.endpoint,
        model,
        buildMessages(texts, settings.targetLang, settings.promptTemplate, corrective, settings.sourceLang),
        settings.apiKey,
        undefined,
        extraParams,
      ),
    )

    if (!response.ok) {
      // unreachable/timeout/forbidden all mean "the provider can't be reached right now"
      // (server down, or a revoked permission / rejected key returning 401/403). Per spec
      // these surface as the paused "LLM server not detected" state with Retry — never a
      // silent skip. Other http errors stay non-fatal.
      const kind = response.error.kind
      if (kind === 'unreachable' || kind === 'timeout' || kind === 'forbidden') providerDown = true
      for (const seg of batch) results.set(seg.id, null)
      return
    }

    const parsed = parseResponse(response.content, batch.length)
    if (parsed) {
      const invalid: SegmentPayload[] = []
      for (let i = 0; i < batch.length; i++) {
        const seg = batch[i]
        if (validateTokens(seg.text, parsed[i])) {
          results.set(seg.id, parsed[i])
          await cache.set(
            await cacheKey(model, settings.targetLang, seg.text, settings.promptTemplate, settings.sourceLang, settings.extraParams),
            parsed[i],
          )
        } else {
          invalid.push(seg)
        }
      }
      // Token-mangled segments get one corrective retry each (batch of 1), then null.
      await Promise.all(
        invalid.map(async (seg) => {
          if (corrective) {
            results.set(seg.id, null)
            console.debug('[llmt] segment skipped after corrective retry', seg.id)
          } else {
            await attempt([seg], true)
          }
        }),
      )
      return
    }

    // Batch-level garbage: split in half to isolate a poison segment; cap at 1.
    if (batch.length > 1) {
      const mid = Math.ceil(batch.length / 2)
      await Promise.all([attempt(batch.slice(0, mid), corrective), attempt(batch.slice(mid), corrective)])
      return
    }
    if (!corrective) {
      await attempt(batch, true)
      return
    }
    results.set(batch[0].id, null)
    console.debug('[llmt] segment skipped, unparseable output', batch[0].id)
  }

  const batches = makeBatches(
    misses.map((s) => ({ id: s.id, text: s.text, priority: 0 })),
    { maxSegments: settings.maxSegments, maxChars: settings.maxChars },
  )
  const byId = new Map(misses.map((s) => [s.id, s]))
  await Promise.all(batches.map((b) => attempt(b.map((i) => byId.get(i.id)!), false)))

  return {
    results: segments.map((s) => ({ id: s.id, translated: results.get(s.id) ?? null })),
    providerDown,
  }
}
