import { describe, expect, it } from 'vitest'
import { fakeBrowser } from 'wxt/testing'

describe('scaffold', () => {
  it('has a working DOM and fake browser', async () => {
    document.body.innerHTML = '<p>hello</p>'
    expect(document.querySelector('p')?.textContent).toBe('hello')
    await fakeBrowser.storage.local.set({ k: 1 })
    expect((await fakeBrowser.storage.local.get('k')).k).toBe(1)
  })
})
