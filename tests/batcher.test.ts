import { describe, expect, it } from 'vitest'
import { makeBatches, type QueueItem } from '../src/lib/batcher'

const item = (id: number, priority = 0, len = 10): QueueItem => ({
  id,
  priority,
  text: 'x'.repeat(len),
})

describe('makeBatches', () => {
  it('returns empty for no items', () => {
    expect(makeBatches([])).toEqual([])
  })

  it('splits at maxSegments', () => {
    const batches = makeBatches(Array.from({ length: 25 }, (_, i) => item(i)))
    expect(batches.map((b) => b.length)).toEqual([10, 10, 5])
  })

  it('splits at maxChars', () => {
    const batches = makeBatches([item(1, 0, 800), item(2, 0, 800), item(3, 0, 100)])
    expect(batches.map((b) => b.map((i) => i.id))).toEqual([[1], [2, 3]])
  })

  it('an item larger than maxChars still ships alone', () => {
    const batches = makeBatches([item(1, 0, 4000)])
    expect(batches).toHaveLength(1)
    expect(batches[0][0].id).toBe(1)
  })

  it('orders by priority, stable within priority', () => {
    const batches = makeBatches([item(3, 2), item(1, 0), item(4, 2), item(2, 1)], {
      maxSegments: 2,
      maxChars: 1500,
    })
    expect(batches.map((b) => b.map((i) => i.id))).toEqual([[1, 2], [3, 4]])
  })

  it('respects custom limits', () => {
    const batches = makeBatches([item(1), item(2), item(3)], { maxSegments: 1, maxChars: 1500 })
    expect(batches).toHaveLength(3)
  })
})
