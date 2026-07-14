import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing'
import { MAX_CUSTOM_PROMPT_CHARS, saveOptions } from '../src/entrypoints/options/save'
import { getSettings } from '../src/lib/settings'

beforeEach(() => fakeBrowser.reset())

const form = {
  endpoint: 'http://localhost:11434',
  apiKey: '',
  model: 'llama3.2',
  targetLang: 'es',
  maxSegments: 8,
  maxChars: 1200,
  customPrompt: '',
}

describe('saveOptions', () => {
  it('rejects an invalid endpoint without saving', async () => {
    const requestPermission = vi.fn()
    const result = await saveOptions({ ...form, endpoint: 'nope' }, requestPermission)
    expect(result.ok).toBe(false)
    expect(requestPermission).not.toHaveBeenCalled()
    expect((await getSettings()).model).toBeNull()
  })

  it('saves the default endpoint without any permission prompt', async () => {
    const requestPermission = vi.fn()
    const result = await saveOptions(form, requestPermission)
    expect(result).toEqual({ ok: true })
    expect(requestPermission).not.toHaveBeenCalled()
    const s = await getSettings()
    expect(s).toMatchObject({ model: 'llama3.2', targetLang: 'es', maxSegments: 8, maxChars: 1200 })
  })

  it('requests the specific origin pattern for a custom endpoint', async () => {
    const requestPermission = vi.fn(async () => true)
    const result = await saveOptions({ ...form, endpoint: 'http://192.168.1.2:11434/' }, requestPermission)
    expect(result).toEqual({ ok: true })
    expect(requestPermission).toHaveBeenCalledWith('http://192.168.1.2:11434/*')
    expect((await getSettings()).endpoint).toBe('http://192.168.1.2:11434')
  })

  it('rejects save with a clear message when the grant is declined', async () => {
    const requestPermission = vi.fn(async () => false)
    const result = await saveOptions({ ...form, endpoint: 'http://192.168.1.2:11434' }, requestPermission)
    expect(result.ok).toBe(false)
    expect((result as { error: string }).error).toContain('declined')
    expect((await getSettings()).endpoint).toBe('http://localhost:11434') // unchanged
  })

  it('trims and persists the custom prompt', async () => {
    const requestPermission = vi.fn()
    const result = await saveOptions({ ...form, customPrompt: '  Formal tone.  ' }, requestPermission)
    expect(result).toEqual({ ok: true })
    expect((await getSettings()).customPrompt).toBe('Formal tone.')
  })

  it('caps the custom prompt at MAX_CUSTOM_PROMPT_CHARS', async () => {
    const requestPermission = vi.fn()
    await saveOptions({ ...form, customPrompt: 'x'.repeat(MAX_CUSTOM_PROMPT_CHARS + 5) }, requestPermission)
    expect((await getSettings()).customPrompt).toHaveLength(MAX_CUSTOM_PROMPT_CHARS)
  })
})
