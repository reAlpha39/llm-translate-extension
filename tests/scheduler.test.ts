import { beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing'
import { TranslationSession } from '../src/entrypoints/content/scheduler'
import type { WorkerRequest } from '../src/lib/messages'

class FakeObserver {
  observe() {}
  disconnect() {}
  takeRecords() { return [] }
}

beforeEach(() => {
  fakeBrowser.reset()
  ;(globalThis as any).IntersectionObserver = FakeObserver
  ;(globalThis as any).MutationObserver = FakeObserver
  document.body.innerHTML = '<h1>title one</h1><p>para <b>two</b></p>'
  // Fake worker: uppercases text outside tokens.
  fakeBrowser.runtime.onMessage.addListener((raw: unknown) => {
    const msg = raw as WorkerRequest
    if (msg.type === 'translateSegments') {
      return Promise.resolve({
        results: msg.segments.map((s) => ({
          id: s.id,
          translated: s.text.replace(/[^⟦⟧/\d]+/g, (m) => m.toUpperCase()),
        })),
        ollamaDown: false,
      })
    }
  })
})

describe('TranslationSession', () => {
  it('start() translates every block and reports done', async () => {
    const session = new TranslationSession()
    await session.start()
    expect(document.querySelector('h1')?.textContent).toBe('TITLE ONE')
    expect(document.querySelector('p')?.innerHTML).toBe('PARA <b>TWO</b>')
    expect(session.status()).toEqual({ state: 'done', translated: 2, skipped: 0, pending: 0 })
  })

  it('revert() restores the original DOM and idle state', async () => {
    const before = document.body.innerHTML
    const session = new TranslationSession()
    await session.start()
    session.revert()
    expect(document.body.innerHTML).toBe(before)
    expect(session.status().state).toBe('idle')
  })

  it('start() is idempotent while active', async () => {
    const session = new TranslationSession()
    await Promise.all([session.start(), session.start()])
    expect(session.status().translated).toBe(2)
  })

  it('pauses when the worker reports ollamaDown', async () => {
    fakeBrowser.reset()
    fakeBrowser.runtime.onMessage.addListener((raw: unknown) => {
      const msg = raw as WorkerRequest
      if (msg.type === 'translateSegments') {
        return Promise.resolve({
          results: msg.segments.map((s) => ({ id: s.id, translated: null })),
          ollamaDown: true,
        })
      }
    })
    const session = new TranslationSession()
    await session.start()
    expect(session.status().state).toBe('paused')
    expect(document.querySelector('h1')?.textContent).toBe('title one') // originals kept
  })
})
