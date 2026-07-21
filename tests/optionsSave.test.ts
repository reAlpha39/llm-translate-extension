import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing'
import { MAX_PROMPT_TEMPLATE_CHARS, parseExtraParams, saveOptions } from '../src/lib/optionsSave'
import { DEFAULT_PROMPT_TEMPLATE } from '../src/lib/prompt'
import { getSettings } from '../src/lib/settings'

beforeEach(() => fakeBrowser.reset())

const form = {
  endpoint: 'http://localhost:11434',
  apiKey: '',
  model: 'llama3.2',
  targetLang: 'es',
  sourceLang: '',
  maxSegments: 8,
  maxChars: 1200,
  promptTemplate: DEFAULT_PROMPT_TEMPLATE,
  extraParams: '',
}

describe('saveOptions', () => {
  it('rejects an invalid endpoint without saving', async () => {
    const hasPermission = vi.fn()
    const result = await saveOptions({ ...form, endpoint: 'nope' }, hasPermission)
    expect(result.ok).toBe(false)
    expect(hasPermission).not.toHaveBeenCalled()
    expect((await getSettings()).model).toBeNull()
  })

  it('saves the default endpoint without a permission check', async () => {
    const hasPermission = vi.fn()
    const result = await saveOptions(form, hasPermission)
    expect(result).toEqual({ ok: true, needsGrant: false })
    expect(hasPermission).not.toHaveBeenCalled()
    const s = await getSettings()
    expect(s).toMatchObject({ model: 'llama3.2', targetLang: 'es', maxSegments: 8, maxChars: 1200 })
  })

  it('saves a custom endpoint even when the grant is still missing', async () => {
    const hasPermission = vi.fn(async () => false)
    const result = await saveOptions({ ...form, endpoint: 'http://192.168.1.2:11434/' }, hasPermission)
    expect(result).toEqual({ ok: true, needsGrant: true, pattern: 'http://192.168.1.2:11434/*' })
    expect(hasPermission).toHaveBeenCalledWith('http://192.168.1.2:11434/*')
    // The save must not be blocked on the grant: the popup cannot host the
    // permission prompt (the dialog closes it), so settings persist first.
    expect((await getSettings()).endpoint).toBe('http://192.168.1.2:11434')
  })

  it('reports no grant needed when the custom origin is already permitted', async () => {
    const hasPermission = vi.fn(async () => true)
    const result = await saveOptions({ ...form, endpoint: 'http://192.168.1.2:11434' }, hasPermission)
    expect(result).toEqual({ ok: true, needsGrant: false })
    expect((await getSettings()).endpoint).toBe('http://192.168.1.2:11434')
  })

  it('trims and persists a valid prompt template', async () => {
    const hasPermission = vi.fn()
    const result = await saveOptions(
      { ...form, promptTemplate: '  Into {{targetLang}}: {{texts}}  ' },
      hasPermission,
    )
    expect(result).toEqual({ ok: true, needsGrant: false })
    expect((await getSettings()).promptTemplate).toBe('Into {{targetLang}}: {{texts}}')
  })

  it('caps the prompt template at MAX_PROMPT_TEMPLATE_CHARS', async () => {
    const hasPermission = vi.fn()
    // Tokens up front so they survive the slice and the template stays valid.
    const long = '{{texts}} {{targetLang}} ' + 'x'.repeat(MAX_PROMPT_TEMPLATE_CHARS)
    await saveOptions({ ...form, promptTemplate: long }, hasPermission)
    expect((await getSettings()).promptTemplate).toHaveLength(MAX_PROMPT_TEMPLATE_CHARS)
  })

  it('rejects an invalid prompt template without saving', async () => {
    const hasPermission = vi.fn()
    const result = await saveOptions({ ...form, promptTemplate: 'no tokens here' }, hasPermission)
    expect(result.ok).toBe(false)
    expect((result as { error: string }).error).toContain('{{texts}}')
    expect((await getSettings()).model).toBeNull() // nothing persisted
  })

  it('trims and persists the source language', async () => {
    const hasPermission = vi.fn()
    const result = await saveOptions({ ...form, sourceLang: ' ja ' }, hasPermission)
    expect(result).toEqual({ ok: true, needsGrant: false })
    expect((await getSettings()).sourceLang).toBe('ja')
  })

  it('saves whitespace-only source language as empty (auto-detect)', async () => {
    const hasPermission = vi.fn()
    await saveOptions({ ...form, sourceLang: '   ' }, hasPermission)
    expect((await getSettings()).sourceLang).toBe('')
  })

  it('persists a valid extraParams JSON object', async () => {
    const result = await saveOptions({ ...form, extraParams: '{"reasoning_effort":"low"}' }, vi.fn())
    expect(result).toEqual({ ok: true, needsGrant: false })
    expect((await getSettings()).extraParams).toBe('{"reasoning_effort":"low"}')
  })

  it('persists empty/whitespace extraParams as an empty string', async () => {
    const result = await saveOptions({ ...form, extraParams: '   ' }, vi.fn())
    expect(result.ok).toBe(true)
    expect((await getSettings()).extraParams).toBe('')
  })

  it('rejects invalid extraParams JSON without saving', async () => {
    const result = await saveOptions({ ...form, extraParams: '{bad' }, vi.fn())
    expect(result.ok).toBe(false)
    expect((await getSettings()).model).toBeNull() // nothing persisted
  })

  it('rejects a non-object extraParams (array)', async () => {
    const result = await saveOptions({ ...form, extraParams: '[1,2]' }, vi.fn())
    expect(result.ok).toBe(false)
  })

  it('rejects extraParams containing a managed key (model/messages/stream)', async () => {
    const result = await saveOptions({ ...form, extraParams: '{"model":"x"}' }, vi.fn())
    expect(result.ok).toBe(false)
  })
})

describe('parseExtraParams', () => {
  it('returns {} for empty or whitespace-only input', () => {
    expect(parseExtraParams('')).toEqual({})
    expect(parseExtraParams('   ')).toEqual({})
  })

  it('parses a JSON object', () => {
    expect(parseExtraParams('{"reasoning_effort":"low"}')).toEqual({ reasoning_effort: 'low' })
  })

  it('throws on invalid JSON', () => {
    expect(() => parseExtraParams('{bad')).toThrow()
  })

  it('throws on non-object JSON (array, primitive, null)', () => {
    expect(() => parseExtraParams('[1,2]')).toThrow()
    expect(() => parseExtraParams('"x"')).toThrow()
    expect(() => parseExtraParams('null')).toThrow()
  })
})
