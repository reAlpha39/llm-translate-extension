import { browser } from 'wxt/browser'
import { isAutoOrigin } from './autoRegistry'

const KEY = 'tabTranslating'

async function readTabs(): Promise<number[]> {
  const stored = (await browser.storage.session.get(KEY))[KEY]
  return Array.isArray(stored) ? (stored as number[]) : []
}

/** Tabs where the user explicitly hit Translate. storage.session survives MV3
 * worker suspends and dies with the browser; only the background reads/writes
 * it (session storage is trusted-contexts-only by default). */
export async function isTabTranslating(tabId: number): Promise<boolean> {
  return (await readTabs()).includes(tabId)
}

export async function setTabTranslating(tabId: number, active: boolean): Promise<void> {
  const tabs = await readTabs()
  const next = active
    ? tabs.includes(tabId) ? tabs : [...tabs, tabId]
    : tabs.filter((t) => t !== tabId)
  await browser.storage.session.set({ [KEY]: next })
}

/** A new frame starts translating if its origin has auto-translate enabled OR
 * its tab is mid-manual-translation (late-created chat iframes join in). */
export async function shouldAutoStart(origin: string, tabId: number | undefined): Promise<boolean> {
  if (await isAutoOrigin(origin)) return true
  return tabId !== undefined && (await isTabTranslating(tabId))
}
