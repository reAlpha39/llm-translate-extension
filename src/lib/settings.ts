import { browser } from 'wxt/browser'
import { DEFAULT_PROMPT_TEMPLATE } from './prompt'

export const DEFAULT_ENDPOINT = 'http://localhost:11434'
const STORAGE_KEY = 'settings'

export interface Settings {
  endpoint: string
  apiKey: string
  model: string | null
  targetLang: string
  sourceLang: string
  maxSegments: number
  maxChars: number
  promptTemplate: string
  extraParams: string
}

function defaultTargetLang(): string {
  try {
    const ui = browser.i18n.getUILanguage() // e.g. "en-US"
    return ui.split('-')[0] || 'en'
  } catch {
    return 'en'
  }
}

function defaults(): Settings {
  return {
    endpoint: DEFAULT_ENDPOINT,
    apiKey: '',
    model: null,
    targetLang: defaultTargetLang(),
    sourceLang: '',
    maxSegments: 10,
    maxChars: 1500,
    promptTemplate: DEFAULT_PROMPT_TEMPLATE,
    extraParams: '',
  }
}

export async function getSettings(): Promise<Settings> {
  const stored = (await browser.storage.local.get(STORAGE_KEY))[STORAGE_KEY] as
    | Partial<Settings>
    | undefined
  return { ...defaults(), ...stored }
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  const stored = (await browser.storage.local.get(STORAGE_KEY))[STORAGE_KEY] as
    | Partial<Settings>
    | undefined
  await browser.storage.local.set({ [STORAGE_KEY]: { ...stored, ...patch } })
}
