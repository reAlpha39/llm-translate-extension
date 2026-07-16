import { decodeToNodes, encodeBlock, sanitizeForeignBrackets, validateTokens } from './placeholder'
import { findBlocks } from './segmenter'

export type SegmentState = 'pending' | 'done' | 'skipped'

export interface SegmentRecord {
  id: number
  block: Element
  text: string
  slots: Element[]
  originalChildren: Node[]
  state: SegmentState
}

export class SegmentRegistry {
  private records = new Map<number, SegmentRecord>()
  private known = new WeakSet<Element>()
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
    record.block.replaceChildren(...decodeToNodes(clean, record.slots))
    record.block.setAttribute('data-llmt', 'done')
    record.state = 'done'
    return true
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
        record.block.removeAttribute('data-llmt')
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
