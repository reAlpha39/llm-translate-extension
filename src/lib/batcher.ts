export interface QueueItem {
  id: number
  text: string
  priority: number // 0 = in/near viewport (translate now); 2 = parked off-screen (wait for scroll)
}

export interface BatchLimits {
  maxSegments: number
  maxChars: number
}

export const DEFAULT_LIMITS: BatchLimits = { maxSegments: 10, maxChars: 1500 }

export function makeBatches(items: QueueItem[], limits: BatchLimits = DEFAULT_LIMITS): QueueItem[][] {
  const sorted = [...items].sort((a, b) => a.priority - b.priority) // Array.sort is stable
  const batches: QueueItem[][] = []
  let current: QueueItem[] = []
  let chars = 0

  for (const it of sorted) {
    const wouldOverflow =
      current.length >= limits.maxSegments || (current.length > 0 && chars + it.text.length > limits.maxChars)
    if (wouldOverflow) {
      batches.push(current)
      current = []
      chars = 0
    }
    current = [...current, it]
    chars += it.text.length
  }
  if (current.length > 0) batches.push(current)
  return batches
}
