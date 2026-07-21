import type { LogEntry } from './messages'
import type { ProviderError } from './provider'

const MAX = 50

// Module-scoped ring buffer in worker memory. Lost when MV3 idles the worker;
// populated when it matters (ping on popup-open, failures while translating).
let buffer: readonly LogEntry[] = []

function sameCall(a: LogEntry, b: LogEntry): boolean {
  return (
    a.kind === b.kind &&
    a.ok === b.ok &&
    a.status === b.status &&
    a.model === b.model &&
    a.endpoint === b.endpoint &&
    a.error === b.error &&
    a.detail === b.detail
  )
}

export function record(entry: LogEntry): void {
  const last = buffer[buffer.length - 1]
  // Collapse consecutive identical calls (e.g. the popup's 1s ping poll) so they
  // can't flood the buffer and evict real translate failures — keep the latest.
  if (last && sameCall(last, entry)) {
    buffer = [...buffer.slice(0, -1), entry]
    return
  }
  buffer = [...buffer, entry].slice(-MAX)
}

export function getLogs(): readonly LogEntry[] {
  return buffer
}

/** Map a provider Result to a LogEntry and record it. Shared by chat + listModels. */
export function logResult(
  kind: LogEntry['kind'],
  endpoint: string,
  model: string | null,
  ms: number,
  result: { ok: true } | { ok: false; error: ProviderError },
): void {
  record({
    ts: Date.now(),
    kind,
    endpoint,
    model,
    ms,
    ok: result.ok,
    status: result.ok ? 200 : (result.error.status ?? null),
    error: result.ok ? undefined : result.error.kind,
    detail: result.ok ? undefined : result.error.detail,
  })
}
