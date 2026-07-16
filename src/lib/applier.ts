import { decodeToNodes, encodeBlock, sanitizeForeignBrackets, validateTokens } from './placeholder'
import { findBlocks } from './segmenter'
import { DONE_ATTR, DONE_VALUE, PENDING_ATTR } from './marks'

export type SegmentState = 'pending' | 'done' | 'skipped'

export interface SegmentRecord {
  id: number
  block: Element
  text: string
  slots: Element[]
  originalChildren: Node[]
  state: SegmentState
  translated?: string
  reapplyCount?: number
  reapplyWindowStart?: number
}

/** Strip placeholder tokens ([[n]] / [[/n]]) to compare against a block's plain textContent. */
const stripTokens = (encoded: string): string => encoded.replace(/\[\[\/?\d+\]\]/gu, '')

// Circuit breaker for reconcile(): if a surface re-stamps a block faster than we can
// reapply (an unanticipated tug-of-war), stop reapplying it rather than spinning — the
// failure class behind the reverted re-translate loop. Occasional re-stamps (seconds
// apart) never trip this; only a tight loop does.
const REAPPLY_WINDOW_MS = 1000
const REAPPLY_MAX_PER_WINDOW = 10

export class SegmentRegistry {
  private records = new Map<number, SegmentRecord>()
  private known = new WeakSet<Element>()
  private byBlock = new WeakMap<Element, SegmentRecord>()
  private nextId = 1

  collect(root: Element): SegmentRecord[] {
    const fresh: SegmentRecord[] = []
    for (const block of findBlocks(root)) {
      if (this.known.has(block)) continue
      this.known.add(block)
      const { text, slots } = encodeBlock(block)
      const record: SegmentRecord = {
        id: this.nextId++,
        block,
        text,
        slots,
        originalChildren: Array.from(block.childNodes),
        state: 'pending',
      }
      this.records.set(record.id, record)
      this.byBlock.set(block, record)
      fresh.push(record)
    }
    return fresh
  }

  apply(id: number, translated: string | null): boolean {
    const record = this.records.get(id)
    if (!record || record.state !== 'pending') return false
    // Collapse foreign [[…]] the model transliterated from source brackets (e.g. 【】) before
    // validating, so a stray bracket does not drop an otherwise-good translation.
    const clean = translated === null ? null : sanitizeForeignBrackets(record.text, translated)
    if (clean === null || !validateTokens(record.text, clean)) {
      record.state = 'skipped'
      console.debug('[llmt] segment kept original (skipped)', id)
      return false
    }
    record.translated = clean
    record.block.replaceChildren(...decodeToNodes(clean, record.slots))
    record.block.setAttribute(DONE_ATTR, DONE_VALUE)
    record.block.removeAttribute(PENDING_ATTR) // done ⇒ never shimmers, atomic with marking done
    record.state = 'done'
    return true
  }

  /**
   * A translated block was mutated from outside. This is REAPPLY-ONLY: it restores the
   * stored translation when the block was clobbered by a re-stamp of the SAME source, and
   * otherwise leaves the block untouched. It NEVER re-translates — a guard that generated
   * new translation work from arbitrary DOM mutations caused a runaway loop on YouTube.
   *
   * YouTube's Polymer (`yt-formatted-string`) re-renders by APPENDING its source text node
   * next to our translation (keeping ours), so the clobbered content is either the bare
   * source (a rare full replace) or `translation + source` (the observed append). Both mean
   * "same source re-stamped" → re-apply. Any other content (the description expander's full
   * text, genuinely new text) is left alone so it is never clobbered by a stale translation.
   * Comparison is on plain textContent so it is robust to the framework rebuilding inline
   * structure (links) with different element identities.
   */
  reconcile(block: Element): 'stable' | 'reapplied' | 'left' {
    const record = this.byBlock.get(block)
    if (!record || record.state !== 'done' || record.translated === undefined) return 'stable'
    const cur = block.textContent ?? ''
    const translated = stripTokens(record.translated)
    if (cur === translated) return 'stable' // our own write / already correct
    const source = stripTokens(record.text)
    const rest = cur.startsWith(translated) ? cur.slice(translated.length) : cur
    if (cur === source || rest === source) {
      const now = Date.now()
      if (record.reapplyWindowStart === undefined || now - record.reapplyWindowStart > REAPPLY_WINDOW_MS) {
        record.reapplyWindowStart = now
        record.reapplyCount = 0
      }
      record.reapplyCount = (record.reapplyCount ?? 0) + 1
      if (record.reapplyCount > REAPPLY_MAX_PER_WINDOW) {
        console.debug('[llmt] restamp reapply rate exceeded; leaving block', record.id)
        return 'left'
      }
      record.block.replaceChildren(...decodeToNodes(record.translated, record.slots))
      record.block.setAttribute(DONE_ATTR, DONE_VALUE)
      record.block.removeAttribute(PENDING_ATTR)
      return 'reapplied'
    }
    return 'left'
  }

  /**
   * Forget a still-pending record whose block left the DOM (e.g. live chat
   * pruning old messages). Done/skipped records are kept so revert works.
   * The block stays in `known`, so a re-attached block is not re-collected.
   */
  discard(id: number): boolean {
    const record = this.records.get(id)
    if (!record || record.state !== 'pending') return false
    this.records.delete(id)
    return true
  }

  revertAll(): void {
    for (const record of this.records.values()) {
      if (record.block.hasAttribute('data-llmt-wrap')) {
        // Synthetic wrapper the segmenter spliced around loose text: remove it,
        // restoring the original nodes in place. Done in every state because
        // collect() inserts the wrapper before any translation happens.
        record.block.replaceWith(...record.originalChildren)
      } else if (record.state === 'done') {
        record.block.replaceChildren(...record.originalChildren)
        record.block.removeAttribute(DONE_ATTR)
      }
    }
    this.records = new Map()
    this.known = new WeakSet()
    // Deliberately NOT resetting nextId: drain loops are not cancelled on revert, so
    // a batch can still be in flight. Keeping ids monotonic across generations means a
    // stale response addresses ids that no longer exist (harmless no-op) instead of
    // colliding with a freshly-collected record and applying the wrong translation.
  }

  counts(): { translated: number; skipped: number; pending: number } {
    let translated = 0
    let skipped = 0
    let pending = 0
    for (const r of this.records.values()) {
      if (r.state === 'done') translated++
      else if (r.state === 'skipped') skipped++
      else pending++
    }
    return { translated, skipped, pending }
  }
}
