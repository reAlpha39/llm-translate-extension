import { browser } from 'wxt/browser'

const KEY = 'autoOrigins'

async function readOrigins(): Promise<string[]> {
  const stored = (await browser.storage.local.get(KEY))[KEY]
  return Array.isArray(stored) ? (stored as string[]) : []
}

export async function isAutoOrigin(origin: string): Promise<boolean> {
  return (await readOrigins()).includes(origin)
}

export async function setAutoOrigin(origin: string, enabled: boolean): Promise<void> {
  const origins = await readOrigins()
  const next = enabled
    ? origins.includes(origin) ? origins : [...origins, origin]
    : origins.filter((o) => o !== origin)
  await browser.storage.local.set({ [KEY]: next })
}
