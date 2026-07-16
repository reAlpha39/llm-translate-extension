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
  observeOpts: unknown[] = []
  unobserved: unknown[] = []
  observe(el: unknown, opts?: unknown) { this.observed.push(el); this.observeOpts.push(opts) }
  unobserve(el: unknown) { this.unobserved.push(el) }
  disconnect() {}
  takeRecords() { return [] }
}

/**
 * The scheduler now translates lazily: blocks are queued but parked until the
 * IntersectionObserver reports them near the viewport. In jsdom nothing scrolls,
 * so tests drive it explicitly. The IntersectionObserver is the FakeObserver that
 * observed real block elements (the MutationObservers only ever observe document.body,
 * and in the real-MutationObserver tests they are not FakeObservers at all). Take the
 * most recent such observer so restart-in-a-test picks the fresh one.
 */
const currentIO = (): FakeObserver => {
  // Both the IntersectionObserver and the new restampGuard observe real block elements.
  // Only the IntersectionObserver calls observe() with NO options; restampGuard always
  // passes a MutationObserver options object — so require every observe call to be optionless.
  const ios = FakeObserver.instances.filter(
    (o) =>
      o.observed.some((el) => el instanceof Element && el !== document.body) &&
      o.observeOpts.every((opts) => opts === undefined),
  )
  return ios[ios.length - 1]
}

/** Simulate blocks scrolling into view (fire the IntersectionObserver), then let the drain settle. */
const scrollIntoView = async (targets?: Element[]): Promise<void> => {
  const io = currentIO()
  const list = targets ?? (io.observed as Element[])
  io.callback(list.map((target) => ({ isIntersecting: true, target })))
  await flushMacrotasks()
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
  it('parks blocks off-screen — nothing is translated until they enter the viewport', async () => {
    const session = new TranslationSession()
    await session.start()
    // No IntersectionObserver entry fired: nothing is near the viewport yet.
    expect(document.querySelector('h1')?.textContent).toBe('title one')
    expect(document.querySelector('p')?.innerHTML).toBe('para <b>two</b>')
    const s = session.status()
    expect(s.translated).toBe(0)
    expect(s.pending).toBe(2)
    // Parked blocks do not shimmer — the pending marker is only added on promotion.
    expect(document.querySelector('h1')?.hasAttribute('data-llmt-pending')).toBe(false)
    expect(document.querySelector('p')?.hasAttribute('data-llmt-pending')).toBe(false)
  })

  it('translates blocks once they scroll into view and reports done', async () => {
    const session = new TranslationSession()
    await session.start()
    await scrollIntoView()
    expect(document.querySelector('h1')?.textContent).toBe('TITLE ONE')
    expect(document.querySelector('p')?.innerHTML).toBe('PARA <b>TWO</b>')
    expect(session.status()).toEqual({ state: 'done', translated: 2, skipped: 0, pending: 0 })
  })

  it('leaves still-off-screen blocks parked when only some scroll in', async () => {
    const session = new TranslationSession()
    await session.start()
    await scrollIntoView([document.querySelector('h1')!]) // only the h1 enters the viewport
    expect(document.querySelector('h1')?.textContent).toBe('TITLE ONE')
    expect(document.querySelector('p')?.textContent).toBe('para two') // still parked
    // Done for the current viewport, one block still pending below the fold.
    expect(session.status()).toEqual({ state: 'done', translated: 1, skipped: 0, pending: 1 })
  })

  it('translates a parked block later, when it finally scrolls into view', async () => {
    const session = new TranslationSession()
    await session.start()
    await scrollIntoView([document.querySelector('h1')!])
    expect(session.status().pending).toBe(1)
    await scrollIntoView([document.querySelector('p')!]) // now the paragraph scrolls in
    expect(document.querySelector('p')?.innerHTML).toBe('PARA <b>TWO</b>')
    expect(session.status()).toEqual({ state: 'done', translated: 2, skipped: 0, pending: 0 })
  })

  it('releases translated blocks from tracking once done (bounded memory on long-lived pages)', async () => {
    const session = new TranslationSession()
    await session.start()
    await scrollIntoView()
    const io = currentIO()
    expect(io.observed).toHaveLength(2)
    // Every observed block was released once translated — none lingers after done.
    expect(new Set(io.unobserved)).toEqual(new Set(io.observed))
  })

  it('revert() restores the original DOM and idle state', async () => {
    const before = document.body.innerHTML
    const session = new TranslationSession()
    await session.start()
    await scrollIntoView()
    session.revert()
    expect(document.body.innerHTML).toBe(before)
    expect(session.status().state).toBe('idle')
  })

  it('start() is idempotent while active', async () => {
    const session = new TranslationSession()
    await Promise.all([session.start(), session.start()])
    await scrollIntoView()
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
    await scrollIntoView()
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
    await scrollIntoView()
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
    await session.start()
    // Scrolling in triggers the send that rejects; the rejection is caught, not propagated.
    await scrollIntoView()
    expect(calls).toBeGreaterThan(0)
    const status = session.status()
    expect(status.state).toBe('paused')
    // Batch items kept queued for Retry — none lost, none wrongly marked skipped.
    expect(status.pending).toBe(2)
    expect(status.translated).toBe(0)
    expect(status.skipped).toBe(0)
  })

  it('translates blocks added while the page is translated (once they scroll in)', async () => {
    const session = new TranslationSession()
    await session.start()
    await scrollIntoView()
    expect(session.status().state).toBe('done')
    document.body.insertAdjacentHTML('beforeend', '<p id="late">fresh content</p>')
    // second FakeObserver instance is the MutationObserver (IO constructed first in start())
    const mutationObserver = FakeObserver.instances[1]
    mutationObserver.callback([
      { addedNodes: [document.getElementById('late')!] } as unknown as MutationRecord,
    ])
    await scrollIntoView([document.getElementById('late')!])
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
    await session.start() // parks; nothing sent yet
    await scrollIntoView() // promote the h1 → first batch sent, hangs on staleResponse
    expect(call).toBe(1)

    session.revert() // revert while the first batch is still in flight
    document.body.innerHTML = '<h1>new content</h1>'
    await session.start() // retranslate the replaced content
    await scrollIntoView() // promote the new content

    // The stale response carries an OLD id with STALE text. It must not land on the
    // new record (which would leave the wrong text and block the correct one).
    releaseStale({ results: [{ id: 1, translated: 'STALE OLD' }], providerDown: false })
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
    await scrollIntoView()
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
    await session.start()
    await scrollIntoView() // first batch (h1) sent, hangs on the gate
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
    await scrollIntoView([document.getElementById('gone')!, document.getElementById('kept')!])
    document.getElementById('gone')!.remove()

    release({}) // unblock the first batch; the drain loop continues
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
    await scrollIntoView()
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
    await scrollIntoView()
    await flushMacrotasks()

    // A genuinely empty element the extension never touched keeps its marker.
    const spacer = document.createElement('div')
    document.body.append(spacer)
    await flushMacrotasks()
    spacer.setAttribute('is-empty', '')
    await flushMacrotasks()
    expect(spacer.hasAttribute('is-empty')).toBe(true)
  })

  it('re-applies the translation when a framework appends its source after ours (real MutationObserver)', async () => {
    ;(globalThis as any).MutationObserver = RealMutationObserver
    document.body.innerHTML = '<h1>title one</h1>'
    const session = new TranslationSession()
    await session.start()
    await scrollIntoView()
    await flushMacrotasks()
    const h1 = document.querySelector('h1')!
    expect(h1.textContent).toBe('TITLE ONE')

    // YouTube Polymer keeps our translated text node and APPENDS its source alongside it.
    h1.append(document.createTextNode('title one'))
    expect(h1.textContent).toBe('TITLE ONEtitle one')
    await flushMacrotasks()

    // restampGuard reapplied the stored translation — no double transform, no re-translate.
    expect(h1.textContent).toBe('TITLE ONE')
    expect(session.status().translated).toBe(1)
  })

  it('leaves genuinely new text alone — never clobbers or re-translates (real MutationObserver)', async () => {
    ;(globalThis as any).MutationObserver = RealMutationObserver
    document.body.innerHTML = '<h1>title one</h1>'
    const session = new TranslationSession()
    await session.start()
    await scrollIntoView()
    await flushMacrotasks()
    const h1 = document.querySelector('h1')!
    expect(h1.textContent).toBe('TITLE ONE')

    // The expander swaps in genuinely different text: the guard must NOT clobber it with
    // the stale translation, and must NOT re-translate (no loop).
    h1.replaceChildren(document.createTextNode('a totally different expanded heading'))
    await flushMacrotasks()
    expect(h1.textContent).toBe('a totally different expanded heading')
    expect(session.status().translated).toBe(1)
  })
})
