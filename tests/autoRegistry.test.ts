import { beforeEach, describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing'
import { isAutoOrigin, setAutoOrigin } from '../src/lib/autoRegistry'

beforeEach(() => fakeBrowser.reset())

describe('autoRegistry', () => {
  it('defaults to false', async () => {
    expect(await isAutoOrigin('https://example.com')).toBe(false)
  })
  it('enables and disables an origin', async () => {
    await setAutoOrigin('https://example.com', true)
    expect(await isAutoOrigin('https://example.com')).toBe(true)
    expect(await isAutoOrigin('https://other.com')).toBe(false)
    await setAutoOrigin('https://example.com', false)
    expect(await isAutoOrigin('https://example.com')).toBe(false)
  })
  it('enable is idempotent (no duplicates)', async () => {
    await setAutoOrigin('https://example.com', true)
    await setAutoOrigin('https://example.com', true)
    const { autoOrigins } = await fakeBrowser.storage.local.get('autoOrigins')
    expect(autoOrigins).toEqual(['https://example.com'])
  })
})
