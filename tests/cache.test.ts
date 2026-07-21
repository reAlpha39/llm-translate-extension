import { beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing'
import { cacheKey, TranslationCache } from '../src/lib/cache'

beforeEach(() => {
  fakeBrowser.reset()
})

describe('cacheKey', () => {
  it('is deterministic', async () => {
    expect(await cacheKey('m', 'es', 'hello')).toBe(await cacheKey('m', 'es', 'hello'))
  })
  it('differs by model, lang, and text', async () => {
    const base = await cacheKey('m', 'es', 'hello')
    expect(await cacheKey('m2', 'es', 'hello')).not.toBe(base)
    expect(await cacheKey('m', 'fr', 'hello')).not.toBe(base)
    expect(await cacheKey('m', 'es', 'hello!')).not.toBe(base)
  })
  it('separator prevents boundary collisions', async () => {
    expect(await cacheKey('ab', 'c', 'x')).not.toBe(await cacheKey('a', 'bc', 'x'))
  })

  it('differs by prompt template and is deterministic for equal templates', async () => {
    const base = await cacheKey('m', 'es', 'hello')
    expect(await cacheKey('m', 'es', 'hello', 'Formal tone.')).not.toBe(base)
    expect(await cacheKey('m', 'es', 'hello', 'Formal tone.')).toBe(
      await cacheKey('m', 'es', 'hello', 'Formal tone.'),
    )
  })

  it('prompt template separator prevents boundary collisions', async () => {
    expect(await cacheKey('m', 'es', 'xy', '')).not.toBe(await cacheKey('m', 'es', 'x', 'y'))
  })

  it('differs by source language and is deterministic for equal source languages', async () => {
    const base = await cacheKey('m', 'es', 'hello')
    expect(await cacheKey('m', 'es', 'hello', '', 'ja')).not.toBe(base)
    expect(await cacheKey('m', 'es', 'hello', '', 'ja')).toBe(
      await cacheKey('m', 'es', 'hello', '', 'ja'),
    )
  })

  it('source language separator prevents boundary collisions', async () => {
    expect(await cacheKey('m', 'es', 'x', 'yz', '')).not.toBe(await cacheKey('m', 'es', 'x', 'y', 'z'))
  })

  it('differs by extraParams and is deterministic for equal extraParams', async () => {
    const base = await cacheKey('m', 'es', 'hello')
    expect(await cacheKey('m', 'es', 'hello', '', '', '{"reasoning_effort":"low"}')).not.toBe(base)
    expect(await cacheKey('m', 'es', 'hello', '', '', '{"reasoning_effort":"low"}')).toBe(
      await cacheKey('m', 'es', 'hello', '', '', '{"reasoning_effort":"low"}'),
    )
  })

  it('extraParams separator prevents boundary collisions', async () => {
    expect(await cacheKey('m', 'es', 'x', '', 'yz', '')).not.toBe(await cacheKey('m', 'es', 'x', '', 'y', 'z'))
  })
})

describe('TranslationCache', () => {
  it('misses then hits', async () => {
    const c = new TranslationCache(10)
    expect(await c.get('k1')).toBeUndefined()
    await c.set('k1', 'hola')
    expect(await c.get('k1')).toBe('hola')
  })

  it('evicts LRU to session storage and reads it back', async () => {
    const c = new TranslationCache(2)
    await c.set('k1', 'v1')
    await c.set('k2', 'v2')
    await c.set('k3', 'v3') // evicts k1 → session
    expect((await fakeBrowser.storage.session.get('tc:k1'))['tc:k1']).toBe('v1')
    expect(await c.get('k1')).toBe('v1') // session fallback still serves it
  })

  it('get refreshes recency (k1 read → k2 is LRU)', async () => {
    const c = new TranslationCache(2)
    await c.set('k1', 'v1')
    await c.set('k2', 'v2')
    await c.get('k1')
    await c.set('k3', 'v3') // evicts k2, not k1
    expect((await fakeBrowser.storage.session.get('tc:k2'))['tc:k2']).toBe('v2')
    expect((await fakeBrowser.storage.session.get('tc:k1'))['tc:k1']).toBeUndefined()
  })

  it('removes the session copy after promotion back to memory', async () => {
    const c = new TranslationCache(2)
    await c.set('k1', 'v1')
    await c.set('k2', 'v2')
    await c.set('k3', 'v3') // evicts k1 → session
    await c.get('k1') // promotes
    expect((await fakeBrowser.storage.session.get('tc:k1'))['tc:k1']).toBeUndefined()
    expect(await c.get('k1')).toBe('v1')
  })

  it('tolerates session write failures (best-effort cache)', async () => {
    const c = new TranslationCache(1)
    const original = fakeBrowser.storage.session.set
    fakeBrowser.storage.session.set = () => Promise.reject(new Error('quota'))
    try {
      await c.set('k1', 'v1')
      await expect(c.set('k2', 'v2')).resolves.toBeUndefined() // eviction write fails silently
      expect(await c.get('k2')).toBe('v2')
    } finally {
      fakeBrowser.storage.session.set = original
    }
  })
})
