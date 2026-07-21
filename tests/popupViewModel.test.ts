import { describe, expect, it } from 'vitest'
import { popupViewModel } from '../src/lib/popupViewModel'
import type { PageStatus, PingResult } from '../src/lib/messages'
import type { Settings } from '../src/lib/settings'
import { DEFAULT_PROMPT_TEMPLATE } from '../src/lib/prompt'

const settings = (over: Partial<Settings> = {}): Settings => ({
  endpoint: 'http://localhost:11434',
  apiKey: '',
  model: 'llama3.2',
  targetLang: 'es',
  sourceLang: '',
  maxSegments: 10,
  maxChars: 1500,
  promptTemplate: DEFAULT_PROMPT_TEMPLATE,
  extraParams: '',
  ...over,
})

const up: PingResult = { ok: true, models: ['llama3.2'], modelInstalled: true }
const idle: PageStatus = { state: 'idle', translated: 0, skipped: 0, pending: 0 }

describe('popupViewModel', () => {
  it('unreachable → provider-down with LM Studio + ollama serve guidance', () => {
    const view = popupViewModel({ ok: false, status: null }, settings(), null)
    expect(view.kind).toBe('provider-down')
    const guidance = (view as { guidance: string[] }).guidance.join('\n')
    expect(guidance).toContain('LM Studio')
    expect(guidance).toContain('ollama serve')
    expect(guidance).not.toContain('API key')
  })

  it('403 → adds auth/permission guidance mentioning the API key', () => {
    const view = popupViewModel({ ok: false, status: 403 }, settings(), null)
    const guidance = (view as { guidance: string[] }).guidance.join('\n')
    expect(guidance).toContain('API key')
    expect(guidance).toContain('403')
  })

  it('401 → adds auth/permission guidance mentioning the API key', () => {
    const view = popupViewModel({ ok: false, status: 401 }, settings(), null)
    expect((view as { guidance: string[] }).guidance.join('\n')).toContain('API key')
  })

  it('non-localhost endpoint down → adds remote-binding note', () => {
    const view = popupViewModel(
      { ok: false, status: null },
      settings({ endpoint: 'http://192.168.1.2:11434' }),
      null,
    )
    expect((view as { guidance: string[] }).guidance.join('\n')).toContain('OLLAMA_HOST=0.0.0.0')
  })

  it('no model configured → no-model', () => {
    expect(popupViewModel({ ok: true, models: ['x'], modelInstalled: false }, settings({ model: null }), idle))
      .toEqual({ kind: 'no-model' })
  })

  it('model configured but not installed → model-missing with model name', () => {
    const view = popupViewModel({ ok: true, models: ['other'], modelInstalled: false }, settings(), idle)
    expect(view).toEqual({ kind: 'model-missing', model: 'llama3.2' })
  })

  it('ready: formats counts line and revert availability', () => {
    const status: PageStatus = { state: 'done', translated: 142, skipped: 3, pending: 0 }
    expect(popupViewModel(up, settings(), status)).toEqual({
      kind: 'ready',
      state: 'done',
      countsLine: '142 / 145 translated · 3 skipped',
      canRevert: true,
    })
  })

  it('ready: total includes pending segments while translating', () => {
    const status: PageStatus = { state: 'translating', translated: 42, skipped: 3, pending: 83 }
    expect(popupViewModel(up, settings(), status)).toMatchObject({
      countsLine: '42 / 128 translated · 3 skipped',
    })
  })

  it('ready + idle: no revert, empty counts line', () => {
    expect(popupViewModel(up, settings(), idle)).toEqual({
      kind: 'ready',
      state: 'idle',
      countsLine: '',
      canRevert: false,
    })
  })

  it('null status (no content script in tab) behaves as idle', () => {
    expect(popupViewModel(up, settings(), null)).toMatchObject({ kind: 'ready', state: 'idle' })
  })

  it('untranslatable tab → cannot-translate (tab), no retry', () => {
    expect(popupViewModel(up, settings(), 'untranslatable')).toEqual({
      kind: 'cannot-translate',
      reason: 'tab',
      canRetry: false,
    })
  })

  it('untranslatable tab wins even when the provider is down', () => {
    expect(popupViewModel({ ok: false, status: null }, settings(), 'untranslatable')).toMatchObject({
      kind: 'cannot-translate',
      reason: 'tab',
    })
  })

  it('paused run → cannot-translate (failed) with retry', () => {
    const status: PageStatus = { state: 'paused', translated: 4, skipped: 0, pending: 6 }
    expect(popupViewModel(up, settings(), status)).toEqual({
      kind: 'cannot-translate',
      reason: 'failed',
      canRetry: true,
    })
  })

  it('done with nothing translated but some skipped → cannot-translate (failed), no retry', () => {
    const status: PageStatus = { state: 'done', translated: 0, skipped: 2, pending: 0 }
    expect(popupViewModel(up, settings(), status)).toEqual({
      kind: 'cannot-translate',
      reason: 'failed',
      canRetry: false,
    })
  })

  it('done with zero translated and zero skipped stays ready (empty page, not a failure)', () => {
    const status: PageStatus = { state: 'done', translated: 0, skipped: 0, pending: 0 }
    expect(popupViewModel(up, settings(), status)).toMatchObject({ kind: 'ready', state: 'done' })
  })
})
