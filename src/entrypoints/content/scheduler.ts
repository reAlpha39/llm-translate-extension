import { browser } from 'wxt/browser'
import { SegmentRegistry } from '@/lib/applier'
import { makeBatches, type QueueItem } from '@/lib/batcher'
import type { PageStatus, WorkerResponses } from '@/lib/messages'
import { getSettings } from '@/lib/settings'
import { DONE_ATTR, DONE_VALUE, PENDING_ATTR } from '@/lib/marks'
import { clearPending, hideOfflineToast, markPending, showOfflineToast } from './ui'

const NEAR_VIEWPORT_MARGIN = '400px'
const DRAIN_WORKERS = 2 // matches worker-side MAX_IN_FLIGHT

export class TranslationSession {
  private registry = new SegmentRegistry()
  private queue = new Map<number, QueueItem>()
  private blocks = new Map<number, Element>()
  // Ids whose payload is an attribute (title/placeholder/alt), not the element's children.
  // These get the queue, the batcher and the viewport gating for free, but must skip the
  // two things that assume child text: the pending shimmer (an icon button would flash
  // because its tooltip is in flight) and the restamp guard (nothing re-stamps an attribute).
  private attrIds = new Set<number>()
  private state: PageStatus['state'] = 'idle'
  private intersection?: IntersectionObserver
  private mutation?: MutationObserver
  private emptyMarkGuard?: MutationObserver
  private restampGuard?: MutationObserver
  private active = false

  async start(): Promise<void> {
    if (this.active) return
    this.active = true
    this.state = 'translating'
    hideOfflineToast()

    this.intersection = new IntersectionObserver(
      (entries) => {
        let promoted = false
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          for (const [id, el] of this.blocks) {
            if (el !== entry.target) continue
            const item = this.queue.get(id)
            if (!item || item.priority === 0) continue
            this.queue.set(id, { ...item, priority: 0 })
            // mark in-flight only once near the viewport, never for parked ones
            if (!this.attrIds.has(id)) markPending(el)
            promoted = true
          }
        }
        // Intersection is the trigger to translate, not merely to reorder: off-screen
        // blocks stay parked in the queue (priority 2, no LLM work) until they scroll
        // near the viewport. This is what keeps a 13k-block page from firing ~1,300
        // calls the instant translation starts.
        if (promoted && this.state !== 'paused') {
          this.state = 'translating'
          void this.drainAll()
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
          if (el.closest(`[${DONE_ATTR}], [${PENDING_ATTR}]`)) continue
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
          el.getAttribute(DONE_ATTR) === DONE_VALUE &&
          el.hasAttribute('is-empty') &&
          el.hasChildNodes()
        ) {
          el.removeAttribute('is-empty')
        }
      }
    })

    // A translated block can be overwritten in place after apply(): YouTube's Polymer
    // (yt-formatted-string) re-renders by APPENDING its source text node next to our
    // translation, and the main `mutation` observer skips [data-llmt] subtrees so it
    // never sees this. Watch each done block; reconcile() is REAPPLY-ONLY — it restores
    // our stored translation when the block was clobbered by a re-stamp of the same
    // source, and leaves anything else untouched. It never re-translates, so there is no
    // loop (an earlier re-translate-on-change guard ran away on YouTube). Our own reapply
    // does not re-trigger the framework — verified: YouTube does not re-render on external
    // DOM writes, only on its own data changes.
    this.restampGuard = new MutationObserver((mutations) => {
      const dirty = new Set<Element>()
      for (const m of mutations) {
        const start =
          m.target.nodeType === Node.ELEMENT_NODE
            ? (m.target as Element)
            : m.target.parentElement
        const block = start?.closest(`[${DONE_ATTR}="${DONE_VALUE}"]`)
        if (block) dirty.add(block)
      }
      for (const block of dirty) this.registry.reconcile(block)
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

  private enqueue(records: { id: number; text: string; block: Element; attr?: string }[]): void {
    for (const record of records) {
      // priority 2 = parked: queued and observed, but not translated (and not shimmering)
      // until the IntersectionObserver promotes it on scroll. markPending happens there.
      this.queue.set(record.id, { id: record.id, text: record.text, priority: 2 })
      this.blocks.set(record.id, record.block)
      if (record.attr !== undefined) this.attrIds.add(record.id)
      this.intersection?.observe(record.block)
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
   * LLM work is spent on them. Off-screen-but-connected blocks are kept parked
   * in the queue (priority 2) until they scroll near the viewport. In-flight
   * batches were already deleted from the queue, so they are never swept.
   */
  private sweepDisconnected(): void {
    for (const [id] of this.queue) {
      const block = this.blocks.get(id)
      if (!block || block.isConnected) continue
      this.queue.delete(id)
      this.blocks.delete(id)
      this.intersection?.unobserve(block)
      if (!this.attrIds.delete(id)) clearPending(block)
      this.registry.discard(id)
    }
  }

  private async drainLoop(): Promise<void> {
    const settings = await getSettings()
    while (this.queue.size > 0 && this.state !== 'paused') {
      this.sweepDisconnected()
      // Only translate blocks promoted into (or near) the viewport. If the queue holds
      // nothing but parked off-screen blocks, stop and wait — the IntersectionObserver
      // re-triggers drainAll when one scrolls in.
      const ready = [...this.queue.values()].filter((it) => it.priority === 0)
      if (ready.length === 0) return
      const [batch] = makeBatches(ready, {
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
        const isAttr = this.attrIds.has(result.id)
        // An element can own BOTH a text block and a tooltip. Clearing the shimmer on the
        // tooltip's result would stop it while the text block is still in flight.
        if (block && !isAttr) clearPending(block)
        const applied = this.registry.apply(result.id, result.translated)
        // Watch the block for a post-apply clobber (see restampGuard in start()). Only
        // done blocks are observed; each is a single sentence, so the idle cost is
        // negligible. reconcile() self-heals via reapply — nothing to do with the result.
        if (applied && block && !isAttr) {
          this.restampGuard?.observe(block, {
            childList: true,
            characterData: true,
            subtree: true,
          })
        }
        // Done/skipped ids are never looked up through blocks/intersection again —
        // the registry keeps the record for revert(), so release tracking here to
        // keep both bounded on long-lived pages (e.g. a multi-hour live chat).
        this.blocks.delete(result.id)
        this.attrIds.delete(result.id)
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
    this.restampGuard?.disconnect()
    hideOfflineToast()
    for (const el of this.blocks.values()) clearPending(el)
    this.registry.revertAll()
    this.queue = new Map()
    this.blocks = new Map()
    this.attrIds = new Set()
    this.state = 'idle'
    this.active = false
  }

  status(): PageStatus {
    const counts = this.registry.counts()
    return { state: this.state, ...counts }
  }
}
