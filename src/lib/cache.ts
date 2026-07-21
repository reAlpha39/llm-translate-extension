import { browser } from 'wxt/browser'

const SEP = '\x00'
const SESSION_PREFIX = 'tc:'
const DEFAULT_MAX_MEMORY_ENTRIES = 500

export async function cacheKey(
  model: string,
  targetLang: string,
  text: string,
  promptTemplate = '',
  sourceLang = '',
  extraParams = '',
): Promise<string> {
  const data = new TextEncoder().encode(
    [model, targetLang, text, promptTemplate, sourceLang, extraParams].join(SEP),
  )
  const digest = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * LRU in memory; evictions overflow to storage.session so the cache survives
 * service-worker suspends but dies with the browser (intentional size bound).
 */
export class TranslationCache {
  private memory = new Map<string, string>()

  constructor(private maxMemoryEntries = DEFAULT_MAX_MEMORY_ENTRIES) {}

  async get(key: string): Promise<string | undefined> {
    const hit = this.memory.get(key)
    if (hit !== undefined) {
      this.memory.delete(key) // Map iteration order = insertion order → re-insert to refresh recency
      this.memory.set(key, hit)
      return hit
    }
    const sessionKey = SESSION_PREFIX + key
    let stored: unknown
    try {
      stored = (await browser.storage.session.get(sessionKey))[sessionKey]
    } catch {
      return undefined // best-effort cache: storage failure degrades to a miss
    }
    if (typeof stored === 'string') {
      await this.set(key, stored) // promote back to memory
      try {
        await browser.storage.session.remove(sessionKey)
      } catch {
        // best-effort cleanup; stale copy is harmless and dies with the browser
      }
      return stored
    }
    return undefined
  }

  async set(key: string, value: string): Promise<void> {
    this.memory.delete(key)
    this.memory.set(key, value)
    if (this.memory.size > this.maxMemoryEntries) {
      const [lruKey, lruValue] = this.memory.entries().next().value as [string, string]
      this.memory.delete(lruKey)
      try {
        await browser.storage.session.set({ [SESSION_PREFIX + lruKey]: lruValue })
      } catch (err) {
        console.debug('[llmt] session cache write failed', err)
      }
    }
  }
}
