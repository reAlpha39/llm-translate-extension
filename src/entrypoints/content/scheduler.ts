import { browser } from 'wxt/browser'
import { SegmentRegistry } from '@/lib/applier'
import { makeBatches, type QueueItem } from '@/lib/batcher'
import type { PageStatus, WorkerResponses } from '@/lib/messages'
import { getSettings } from '@/lib/settings'
import { clearPending, hideOfflineToast, markPending, showOfflineToast } from './ui'

const NEAR_VIEWPORT_MARGIN = '400px'
const DRAIN_WORKERS = 2 // matches worker-side MAX_IN_FLIGHT

export class TranslationSession {
  private registry = new SegmentRegistry()
  private queue = new Map<number, QueueItem>()
  private blocks = new Map<number, Element>()
  private state: PageStatus['state'] = 'idle'
  private intersection?: IntersectionObserver
  private mutation?: MutationObserver
  private emptyMarkGuard?: MutationObserver
  private active = false

  async start(): Promise<void> {
    if (this.active) return
    this.active = true
    this.state = 'translating'
    hideOfflineToast()

    this.intersection = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          for (const [id, el] of this.blocks) {
            if (el === entry.target) {
              const item = this.queue.get(id)
              if (item) this.queue.set(id, { ...item, priority: 0 })
            }
          }
        }
      },
      { rootMargin: NEAR_VIEWPORT_MARGIN },
    )

    this.mutation = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE) continue
          const el = node as Element
          // apply() uses replaceChildren, which re-notifies this observer with the
          // decoded inline clones (and the marked block itself). Re-collecting them
          // would create phantom fragment segments. Skip anything inside — or that
          // is — an already-translated (data-llmt) or in-flight (data-llmt-pending)
          // block; only genuinely new page content reaches collect().
          if (el.closest('[data-llmt], [data-llmt-pending]')) continue
          this.enqueue(this.registry.collect(el))
        }
      }
      void this.drainAll()
    })

    // Polymer components (YouTube's yt-formatted-string) track the text node THEY
    // stamped: after apply() swaps it, their next internal re-evaluation marks the
    // element is-empty even though it holds our translation — and site CSS hides
    // [is-empty], vanishing translated titles. Strip the stale marker from blocks
    // we demonstrably filled. Removals can't loop: the follow-up mutation record
    // fails the hasAttribute check.
    this.emptyMarkGuard = new MutationObserver((mutations) => {
      for (const m of mutations) {
        const el = m.target as Element
        if (
          el.getAttribute('data-llmt') === 'done' &&
          el.hasAttribute('is-empty') &&
          el.hasChildNodes()
        ) {
          el.removeAttribute('is-empty')
        }
      }
    })

    this.enqueue(this.registry.collect(document.body))
    this.mutation.observe(document.body, { childList: true, subtree: true })
    this.emptyMarkGuard.observe(document.body, {
      attributes: true,
      attributeFilter: ['is-empty'],
      subtree: true,
    })
    await this.drainAll()
  }

  private enqueue(records: { id: number; text: string; block: Element }[]): void {
    for (const record of records) {
      this.queue.set(record.id, { id: record.id, text: record.text, priority: 2 })
      this.blocks.set(record.id, record.block)
      this.intersection?.observe(record.block)
      markPending(record.block)
    }
  }

  private draining = false
  private async drainAll(): Promise<void> {
    if (this.draining || this.state === 'paused') return
    this.draining = true
    try {
      await Promise.all(Array.from({ length: DRAIN_WORKERS }, () => this.drainLoop()))
    } finally {
      this.draining = false
    }
    if (this.state === 'translating') this.state = 'done'
  }

  /**
   * Drop queued blocks that left the DOM (live chat prunes old messages) so no
   * LLM work is spent on them. Off-screen-but-connected blocks are untouched —
   * whole-page translation queues below-the-fold content on purpose. In-flight
   * batches were already deleted from the queue, so they are never swept.
   */
  private sweepDisconnected(): void {
    for (const [id] of this.queue) {
      const block = this.blocks.get(id)
      if (!block || block.isConnected) continue
      this.queue.delete(id)
      this.blocks.delete(id)
      this.intersection?.unobserve(block)
      clearPending(block)
      this.registry.discard(id)
    }
  }

  private async drainLoop(): Promise<void> {
    const settings = await getSettings()
    while (this.queue.size > 0 && this.state !== 'paused') {
      this.sweepDisconnected()
      const [batch] = makeBatches([...this.queue.values()], {
        maxSegments: settings.maxSegments,
        maxChars: settings.maxChars,
      })
      if (!batch) return
      for (const item of batch) this.queue.delete(item.id)

      let response: WorkerResponses['translateSegments']
      try {
        response = await browser.runtime.sendMessage({
          type: 'translateSegments',
          segments: batch.map(({ id, text }) => ({ id, text })),
        })
      } catch (err) {
        // Extension reload / worker throw: the batch was deleted from the queue but
        // never translated. Re-queue it (never mark skipped) and pause so Retry can
        // resend it — otherwise the batch is lost with a stuck shimmer forever.
        console.debug('[llmt] translateSegments send failed, re-queuing batch', err)
        for (const item of batch) this.queue.set(item.id, item)
        this.pauseOffline()
        return
      }

      // When the provider went down, null results are retryable — do NOT mark them
      // skipped; keep them queued so Retry can re-translate them.
      const retryable = response.providerDown
        ? new Set(response.results.filter((r) => r.translated === null).map((r) => r.id))
        : new Set<number>()

      for (const result of response.results) {
        if (retryable.has(result.id)) continue
        const block = this.blocks.get(result.id)
        if (block) clearPending(block)
        this.registry.apply(result.id, result.translated)
        // Done/skipped ids are never looked up through blocks/intersection again —
        // the registry keeps the record for revert(), so release tracking here to
        // keep both bounded on long-lived pages (e.g. a multi-hour live chat).
        this.blocks.delete(result.id)
        if (block) this.intersection?.unobserve(block)
      }

      if (response.providerDown) {
        for (const item of batch) {
          if (retryable.has(item.id)) this.queue.set(item.id, item)
        }
        this.pauseOffline()
        return
      }
    }
  }

  /** Pause translation, clear the shimmer on still-queued blocks, and offer Retry. */
  private pauseOffline(): void {
    this.state = 'paused'
    for (const [id] of this.queue) {
      const block = this.blocks.get(id)
      if (block) clearPending(block) // no stuck shimmer while paused
    }
    showOfflineToast(() => this.retry())
  }

  retry(): void {
    if (this.state !== 'paused') return
    this.state = 'translating'
    void this.drainAll()
  }

  revert(): void {
    this.intersection?.disconnect()
    this.mutation?.disconnect()
    this.emptyMarkGuard?.disconnect()
    hideOfflineToast()
    for (const el of this.blocks.values()) clearPending(el)
    this.registry.revertAll()
    this.queue = new Map()
    this.blocks = new Map()
    this.state = 'idle'
    this.active = false
  }

  status(): PageStatus {
    const counts = this.registry.counts()
    return { state: this.state, ...counts }
  }
}
