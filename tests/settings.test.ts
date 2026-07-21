import { beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing'
import { DEFAULT_ENDPOINT, getSettings, saveSettings } from '../src/lib/settings'
import { DEFAULT_PROMPT_TEMPLATE } from '../src/lib/prompt'

beforeEach(() => {
  fakeBrowser.reset()
})

describe('settings', () => {
  it('returns defaults when nothing stored', async () => {
    const s = await getSettings()
    expect(s.endpoint).toBe(DEFAULT_ENDPOINT)
    expect(s.model).toBeNull()
    expect(s.maxSegments).toBe(10)
    expect(s.maxChars).toBe(1500)
    expect(s.targetLang).toMatch(/^[a-z]{2,3}$/i) // primary subtag only
  })

  it('persists and merges patches', async () => {
    await saveSettings({ model: 'llama3.2', targetLang: 'es' })
    const s = await getSettings()
    expect(s.model).toBe('llama3.2')
    expect(s.targetLang).toBe('es')
    expect(s.endpoint).toBe(DEFAULT_ENDPOINT) // untouched default survives
  })

  it('later patches win, earlier fields survive', async () => {
    await saveSettings({ model: 'a' })
    await saveSettings({ targetLang: 'fr' })
    const s = await getSettings()
    expect(s.model).toBe('a')
    expect(s.targetLang).toBe('fr')
  })

  it('derives default target language from the browser UI language', async () => {
    const original = fakeBrowser.i18n.getUILanguage
    fakeBrowser.i18n.getUILanguage = () => 'pt-BR'
    try {
      const s = await getSettings()
      expect(s.targetLang).toBe('pt')
    } finally {
      fakeBrowser.i18n.getUILanguage = original
    }
  })
})

describe('settings apiKey', () => {
  it('defaults apiKey to an empty string', async () => {
    expect((await getSettings()).apiKey).toBe('')
  })

  it('round-trips apiKey through save', async () => {
    await saveSettings({ apiKey: 'sk-test' })
    expect((await getSettings()).apiKey).toBe('sk-test')
  })
})

describe('settings promptTemplate', () => {
  it('defaults promptTemplate to the shipped default and persists overrides', async () => {
    expect((await getSettings()).promptTemplate).toBe(DEFAULT_PROMPT_TEMPLATE)
    await saveSettings({ promptTemplate: 'custom {{targetLang}} {{texts}}' })
    expect((await getSettings()).promptTemplate).toBe('custom {{targetLang}} {{texts}}')
  })
})

describe('settings sourceLang', () => {
  it('defaults sourceLang to empty string (auto-detect)', async () => {
    expect((await getSettings()).sourceLang).toBe('')
  })

  it('fills sourceLang for legacy stored settings saved without it', async () => {
    await saveSettings({ model: 'llama3.2' }) // legacy-shaped patch, no sourceLang key
    expect((await getSettings()).sourceLang).toBe('')
  })

  it('round-trips sourceLang through save', async () => {
    await saveSettings({ sourceLang: 'ja' })
    expect((await getSettings()).sourceLang).toBe('ja')
  })
})

describe('settings extraParams', () => {
  it('defaults extraParams to an empty string', async () => {
    const s = await getSettings()
    expect(s.extraParams).toBe('')
  })
})
