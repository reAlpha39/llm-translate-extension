import { beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing'
import { setAutoOrigin } from '../src/lib/autoRegistry'
import { isTabTranslating, setTabTranslating, shouldAutoStart } from '../src/lib/tabTranslating'

beforeEach(() => {
  fakeBrowser.reset()
})

describe('tabTranslating registry', () => {
  it('round-trips set/get', async () => {
    expect(await isTabTranslating(7)).toBe(false)
    await setTabTranslating(7, true)
    expect(await isTabTranslating(7)).toBe(true)
    await setTabTranslating(7, false)
    expect(await isTabTranslating(7)).toBe(false)
  })

  it('tracks tabs independently and set is idempotent', async () => {
    await setTabTranslating(1, true)
    await setTabTranslating(1, true)
    await setTabTranslating(2, true)
    await setTabTranslating(1, false)
    expect(await isTabTranslating(1)).toBe(false)
    expect(await isTabTranslating(2)).toBe(true)
  })

  it('concurrent writes for different tabs do not clobber each other', async () => {
    await Promise.all([setTabTranslating(1, true), setTabTranslating(2, true)])
    expect(await isTabTranslating(1)).toBe(true)
    expect(await isTabTranslating(2)).toBe(true)
  })
})

describe('shouldAutoStart', () => {
  it('starts when the origin has auto-translate enabled', async () => {
    await setAutoOrigin('https://example.com', true)
    expect(await shouldAutoStart('https://example.com', undefined)).toBe(true)
  })

  it('starts when the tab is manually translating', async () => {
    await setTabTranslating(3, true)
    expect(await shouldAutoStart('https://example.com', 3)).toBe(true)
  })

  it('does not start when neither applies (wrong or unknown tab)', async () => {
    await setTabTranslating(3, true)
    expect(await shouldAutoStart('https://example.com', 4)).toBe(false)
    expect(await shouldAutoStart('https://example.com', undefined)).toBe(false)
  })
})
