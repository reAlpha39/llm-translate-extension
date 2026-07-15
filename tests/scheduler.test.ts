import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing'
import { TranslationSession } from '../src/entrypoints/content/scheduler'
import type { WorkerRequest } from '../src/lib/messages'

// happy-dom's real MutationObserver, captured before beforeEach swaps in the stub.
const RealMutationObserver = globalThis.MutationObserver

/** Uppercases text outside placeholder tokens — matches the beforeEach fake worker. */
const uppercaseOutsideTokens = (text: string): string =>
  text.replace(/[^[\]/\d]+/g, (m) => m.toUpperCase())

/** Yield to the event loop repeatedly so real MutationObserver delivery + any drain settle. */
const flushMacrotasks = async (rounds = 10): Promise<void> => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0))
}

class FakeObserver {
  static instances: FakeObserver[] = []
  callback: (...args: any[]) => void
  constructor(cb: (...args: any[]) => void) {
    this.callback = cb
    FakeObserver.instances.push(this)
  }
  observed: unknown[] = []
  unobserved: unknown[] = []
  observe(el: unknown) { this.observed.push(el) }
  unobserve(el: unknown) { this.unobserved.push(el) }
  disconnect() {}
  takeRecords() { return [] }
}

beforeEach(() => {
  fakeBrowser.reset()
  FakeObserver.instances = []
  ;(globalThis as any).IntersectionObserver = FakeObserver
  ;(globalThis as any).MutationObserver = FakeObserver
  document.body.innerHTML = '<h1>title one</h1><p>para <b>two</b></p>'
  // Fake worker: uppercases text outside tokens.
  fakeBrowser.runtime.onMessage.addListener((raw: unknown) => {
    const msg = raw as WorkerRequest
    if (msg.type === 'translateSegments') {
      return Promise.resolve({
        results: msg.segments.map((s) => ({ id: s.id, translated: uppercaseOutsideTokens(s.text) })),
        providerDown: false,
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

  it('releases translated blocks from tracking once done (bounded memory on long-lived pages)', async () => {
    const session = new TranslationSession()
    await session.start()
    // IntersectionObserver is constructed before the MutationObserver in start().
    const io = FakeObserver.instances[0]
    expect(io.observed).toHaveLength(2)
    // Every observed block was released once translated — none lingers after done.
    expect(new Set(io.unobserved)).toEqual(new Set(io.observed))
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

  it('pauses when the worker reports providerDown', async () => {
    fakeBrowser.reset()
    fakeBrowser.runtime.onMessage.addListener((raw: unknown) => {
      const msg = raw as WorkerRequest
      if (msg.type === 'translateSegments') {
        return Promise.resolve({
          results: msg.segments.map((s) => ({ id: s.id, translated: null })),
          providerDown: true,
        })
      }
    })
    const session = new TranslationSession()
    await session.start()
    expect(session.status().state).toBe('paused')
    expect(document.querySelector('h1')?.textContent).toBe('title one') // originals kept
  })

  it('retry() resumes translation after a pause', async () => {
    fakeBrowser.reset()
    let down = true
    fakeBrowser.runtime.onMessage.addListener((raw: unknown) => {
      const msg = raw as WorkerRequest
      if (msg.type === 'translateSegments') {
        if (down) {
          return Promise.resolve({
            results: msg.segments.map((s) => ({ id: s.id, translated: null })),
            providerDown: true,
          })
        }
        return Promise.resolve({
          results: msg.segments.map((s) => ({
            id: s.id,
            translated: s.text.replace(/[^[\]/\d]+/g, (m) => m.toUpperCase()),
          })),
          providerDown: false,
        })
      }
    })
    const session = new TranslationSession()
    await session.start()
    expect(session.status().state).toBe('paused')
    down = false
    session.retry()
    await vi.waitFor(() => expect(session.status().state).toBe('done'))
    expect(document.querySelector('h1')?.textContent).toBe('TITLE ONE')
    expect(session.status().translated).toBe(2)
  })

  it('re-queues the batch and pauses when the worker send rejects (no lost batch)', async () => {
    fakeBrowser.reset()
    let calls = 0
    fakeBrowser.runtime.onMessage.addListener((raw: unknown) => {
      const msg = raw as WorkerRequest
      if (msg.type === 'translateSegments') {
        calls++
        return Promise.reject(new Error('worker exploded'))
      }
    })
    const session = new TranslationSession()
    // Must resolve (rejection caught), not propagate an unhandled rejection.
    await expect(session.start()).resolves.toBeUndefined()
    expect(calls).toBeGreaterThan(0)
    const status = session.status()
    expect(status.state).toBe('paused')
    // Batch items kept queued for Retry — none lost, none wrongly marked skipped.
    expect(status.pending).toBe(2)
    expect(status.translated).toBe(0)
    expect(status.skipped).toBe(0)
  })

  it('translates blocks added while the page is translated', async () => {
    const session = new TranslationSession()
    await session.start()
    expect(session.status().state).toBe('done')
    document.body.insertAdjacentHTML('beforeend', '<p id="late">fresh content</p>')
    // second FakeObserver instance is the MutationObserver (IO constructed first in start())
    const mutationObserver = FakeObserver.instances[1]
    mutationObserver.callback([
      { addedNodes: [document.getElementById('late')!] } as unknown as MutationRecord,
    ])
    await vi.waitFor(() =>
      expect(document.getElementById('late')?.textContent).toBe('FRESH CONTENT'),
    )
  })

  it('drops a stale in-flight batch after revert + retranslate (no corruption)', async () => {
    fakeBrowser.reset()
    document.body.innerHTML = '<h1>original text</h1>'
    let releaseStale!: (v: unknown) => void
    const staleResponse = new Promise((r) => (releaseStale = r))
    let call = 0
    fakeBrowser.runtime.onMessage.addListener((raw: unknown) => {
      const msg = raw as WorkerRequest
      if (msg.type !== 'translateSegments') return
      call++
      if (call === 1) return staleResponse // first batch hangs in-flight
      return Promise.resolve({
        results: msg.segments.map((s) => ({ id: s.id, translated: uppercaseOutsideTokens(s.text) })),
        providerDown: false,
      })
    })

    const session = new TranslationSession()
    const first = session.start() // in-flight on the hanging first batch
    await flushMacrotasks(2)
    expect(call).toBe(1)

    session.revert() // revert while the first batch is still in flight
    document.body.innerHTML = '<h1>new content</h1>'
    await session.start() // retranslate the replaced content

    // The stale response carries an OLD id with STALE text. It must not land on the
    // new record (which would leave the wrong text and block the correct one).
    releaseStale({ results: [{ id: 1, translated: 'STALE OLD' }], providerDown: false })
    await first
    await flushMacrotasks()

    expect(document.querySelector('h1')?.textContent).toBe('NEW CONTENT')
  })

  it('does not re-collect decoded inline clones as phantom segments (real MutationObserver)', async () => {
    // Use the REAL observer: apply()'s replaceChildren must not feed the decoded
    // inline clones back into collect() as fragment segments.
    ;(globalThis as any).MutationObserver = RealMutationObserver
    document.body.innerHTML = '<p>hola <b>mundo</b></p>'
    const session = new TranslationSession()
    await session.start()
    await flushMacrotasks()

    // Exactly one block translated — no phantom "MUNDO" segment enqueued/translated.
    expect(session.status()).toEqual({ state: 'done', translated: 1, skipped: 0, pending: 0 })
    expect(document.querySelector('p')?.innerHTML).toBe('HOLA <b>MUNDO</b>')
  })

  it('drops queued blocks removed from the DOM before spending LLM work', async () => {
    fakeBrowser.reset()
    document.body.innerHTML = '<h1>title one</h1>'
    const sentTexts: string[] = []
    let release!: (v: unknown) => void
    const gate = new Promise((r) => (release = r))
    let call = 0
    fakeBrowser.runtime.onMessage.addListener((raw: unknown) => {
      const msg = raw as WorkerRequest
      if (msg.type !== 'translateSegments') return
      call++
      sentTexts.push(...msg.segments.map((s) => s.text))
      const respond = () => ({
        results: msg.segments.map((s) => ({ id: s.id, translated: uppercaseOutsideTokens(s.text) })),
        providerDown: false,
      })
      if (call === 1) return gate.then(respond) // hold the first batch in flight
      return Promise.resolve(respond())
    })

    const session = new TranslationSession()
    const started = session.start() // first batch (h1) hangs on the gate
    await flushMacrotasks(2)
    expect(call).toBe(1)

    // Two chat-like messages arrive while the batch is in flight; one is pruned
    // from the DOM before the queue drains again.
    document.body.insertAdjacentHTML(
      'beforeend',
      '<p id="gone">pruned message</p><p id="kept">kept message</p>',
    )
    const mutationObserver = FakeObserver.instances[1]
    mutationObserver.callback([
      {
        addedNodes: [document.getElementById('gone')!, document.getElementById('kept')!],
      } as unknown as MutationRecord,
    ])
    await flushMacrotasks(2)
    document.getElementById('gone')!.remove()

    release({}) // unblock the first batch; the drain loop continues
    await started
    await flushMacrotasks()

    expect(sentTexts.join('|')).not.toContain('pruned message')
    expect(document.getElementById('kept')?.textContent).toBe('KEPT MESSAGE')
    expect(session.status()).toEqual({ state: 'done', translated: 2, skipped: 0, pending: 0 })
  })

  it('strips a stale is-empty marker added to a translated block (real MutationObserver)', async () => {
    // YouTube's yt-formatted-string re-marks itself is-empty after apply() swaps
    // the text node it stamped, and site CSS hides [is-empty] — the title vanishes.
    ;(globalThis as any).MutationObserver = RealMutationObserver
    document.body.innerHTML = '<h1>title one</h1>'
    const session = new TranslationSession()
    await session.start()
    await flushMacrotasks()
    const h1 = document.querySelector('h1')!
    expect(h1.getAttribute('data-llmt')).toBe('done')

    h1.setAttribute('is-empty', '') // component's stale emptiness bookkeeping
    await flushMacrotasks()
    expect(h1.hasAttribute('is-empty')).toBe(false)
    expect(h1.textContent).toBe('TITLE ONE')
  })

  it('leaves is-empty alone on elements it did not translate (real MutationObserver)', async () => {
    ;(globalThis as any).MutationObserver = RealMutationObserver
    document.body.innerHTML = '<h1>title one</h1>'
    const session = new TranslationSession()
    await session.start()
    await flushMacrotasks()

    // A genuinely empty element the extension never touched keeps its marker.
    const spacer = document.createElement('div')
    document.body.append(spacer)
    await flushMacrotasks()
    spacer.setAttribute('is-empty', '')
    await flushMacrotasks()
    expect(spacer.hasAttribute('is-empty')).toBe(true)
  })
})
