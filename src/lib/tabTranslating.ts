import { browser } from 'wxt/browser'
import { isAutoOrigin } from './autoRegistry'

const KEY_PREFIX = 'tabTranslating:'

function tabKey(tabId: number): string {
  return `${KEY_PREFIX}${tabId}`
}

/** Tabs where the user explicitly hit Translate. Each tab gets its own
 * storage.session key (rather than one shared array) so concurrent
 * writes from different tabs never clobber each other in a get-then-set
 * race. storage.session survives MV3 worker suspends and dies with the
 * browser; only the background reads/writes it (session storage is
 * trusted-contexts-only by default). */
export async function isTabTranslating(tabId: number): Promise<boolean> {
  const key = tabKey(tabId)
  return (await browser.storage.session.get(key))[key] === true
}

export async function setTabTranslating(tabId: number, active: boolean): Promise<void> {
  const key = tabKey(tabId)
  if (active) {
    await browser.storage.session.set({ [key]: true })
  } else {
    await browser.storage.session.remove(key)
  }
}

/** A new frame starts translating if its origin has auto-translate enabled OR
 * its tab is mid-manual-translation (late-created chat iframes join in). */
export async function shouldAutoStart(origin: string, tabId: number | undefined): Promise<boolean> {
  if (await isAutoOrigin(origin)) return true
  return tabId !== undefined && (await isTabTranslating(tabId))
}
