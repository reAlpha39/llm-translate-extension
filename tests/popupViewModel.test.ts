import { describe, expect, it } from 'vitest'
import { popupViewModel } from '../src/lib/popupViewModel'
import type { PageStatus, PingResult } from '../src/lib/messages'
import type { Settings } from '../src/lib/settings'

const settings = (over: Partial<Settings> = {}): Settings => ({
  endpoint: 'http://localhost:11434',
  apiKey: '',
  model: 'llama3.2',
  targetLang: 'es',
  maxSegments: 10,
  maxChars: 1500,
  ...over,
})

const up: PingResult = { ok: true, models: ['llama3.2'], modelInstalled: true }
const idle: PageStatus = { state: 'idle', translated: 0, skipped: 0, pending: 0 }

describe('popupViewModel', () => {
  it('unreachable → ollama-down with serve + install guidance', () => {
    const view = popupViewModel({ ok: false, status: null }, settings(), null)
    expect(view.kind).toBe('ollama-down')
    const guidance = (view as { guidance: string[] }).guidance.join('\n')
    expect(guidance).toContain('ollama serve')
    expect(guidance).toContain('https://ollama.com/download')
    expect(guidance).not.toContain('OLLAMA_ORIGINS')
  })

  it('403 → adds OLLAMA_ORIGINS guidance', () => {
    const view = popupViewModel({ ok: false, status: 403 }, settings(), null)
    expect((view as { guidance: string[] }).guidance.join('\n')).toContain('OLLAMA_ORIGINS')
  })

  it('non-localhost endpoint down → adds OLLAMA_HOST binding note', () => {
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

  it('model configured but not installed → pull command', () => {
    const view = popupViewModel({ ok: true, models: ['other'], modelInstalled: false }, settings(), idle)
    expect(view).toEqual({ kind: 'model-missing', pullCommand: 'ollama pull llama3.2' })
  })

  it('ready: formats counts line and revert availability', () => {
    const status: PageStatus = { state: 'done', translated: 142, skipped: 3, pending: 0 }
    expect(popupViewModel(up, settings(), status)).toEqual({
      kind: 'ready',
      state: 'done',
      countsLine: '142 translated, 3 skipped',
      canRevert: true,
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
})
