import { describe, expect, it } from 'vitest'
import { getLogs, logResult, record } from '../src/lib/logStore'
import type { LogEntry } from '../src/lib/messages'

const entry = (over: Partial<LogEntry> = {}): LogEntry => ({
  ts: 1,
  kind: 'translate',
  endpoint: 'http://localhost:11434',
  model: 'm',
  ok: true,
  status: 200,
  ms: 100,
  ...over,
})

describe('logStore', () => {
  it('caps at 50 entries, keeps the newest, drops the oldest', () => {
    for (let i = 0; i < 60; i++) record(entry({ model: String(i) }))
    const logs = getLogs()
    expect(logs).toHaveLength(50)
    expect(logs.at(-1)?.model).toBe('59') // newest retained
    expect(logs.some((e) => e.model === '0')).toBe(false) // oldest dropped
  })

  it('record does not mutate the previous array (immutable push)', () => {
    const before = getLogs()
    record(entry())
    expect(getLogs()).not.toBe(before)
    expect(before).not.toContain(getLogs().at(-1))
  })

  it('logResult maps a failed provider result to a log entry', () => {
    logResult('translate', 'http://x:1', 'm', 120, { ok: false, error: { kind: 'timeout' } })
    const e = getLogs().at(-1)!
    expect(e).toMatchObject({
      kind: 'translate',
      endpoint: 'http://x:1',
      model: 'm',
      ms: 120,
      ok: false,
      status: null,
      error: 'timeout',
    })
    expect(typeof e.ts).toBe('number')
  })

  it('logResult maps a forbidden result with its HTTP status', () => {
    logResult('ping', 'http://x:1', null, 5, { ok: false, error: { kind: 'forbidden', status: 403 } })
    expect(getLogs().at(-1)).toMatchObject({ ok: false, status: 403, error: 'forbidden', kind: 'ping' })
  })

  it('logResult maps an ok result to status 200 with no error', () => {
    logResult('translate', 'http://x:1', 'm', 42, { ok: true })
    expect(getLogs().at(-1)).toMatchObject({ ok: true, status: 200, error: undefined, ms: 42 })
  })

  it('collapses consecutive identical calls (keeps the latest) so the 1s ping poll cannot flood', () => {
    record(entry({ kind: 'ping', model: null, ts: 100, ms: 5 }))
    const len = getLogs().length
    record(entry({ kind: 'ping', model: null, ts: 200, ms: 9 }))
    record(entry({ kind: 'ping', model: null, ts: 300, ms: 7 }))
    expect(getLogs().length).toBe(len) // two more identical pings added no rows
    expect(getLogs().at(-1)).toMatchObject({ ts: 300, ms: 7 }) // latest kept
  })

  it('does not collapse when a field differs (a ping that starts failing gets its own row)', () => {
    // Assert distinct consecutive rows rather than a length delta: the shared
    // module buffer may already sit at the 50 cap, which would mask a +1.
    record(entry({ kind: 'ping', model: null, ok: true, status: 200 }))
    record(entry({ kind: 'ping', model: null, ok: false, status: 500, error: 'http' }))
    expect(getLogs().at(-1)).toMatchObject({ ok: false, status: 500 }) // failing ping is its own newest row
    expect(getLogs().at(-2)).toMatchObject({ ok: true, status: 200 }) // the prior ok ping was not overwritten
  })

  it('logResult carries the ProviderError detail into the entry', () => {
    logResult('translate', 'http://x:9', 'm', 8, {
      ok: false,
      error: { kind: 'bad-response', status: 200, detail: 'message.content is null (message keys: role, content)' },
    })
    expect(getLogs().at(-1)).toMatchObject({
      ok: false,
      error: 'bad-response',
      status: 200,
      detail: 'message.content is null (message keys: role, content)',
    })
  })

  it('does not collapse two failures that differ only in detail', () => {
    const fail = (detail: string) =>
      logResult('translate', 'http://x:9', 'm', 1, { ok: false, error: { kind: 'bad-response', status: 200, detail } })
    fail('reason A')
    fail('reason B')
    expect(getLogs().at(-1)).toMatchObject({ detail: 'reason B' })
    expect(getLogs().at(-2)).toMatchObject({ detail: 'reason A' })
  })
})
