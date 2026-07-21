import { expect, FIXTURE_URL, seedSettings, test } from './extension'

// Overscroll white-flash guards live on the root element (html), not body:
// overscroll-behavior only propagates to the viewport from the root, and only a
// solid background-color paints the rubber-band canvas region. Screenshots can't
// capture a live bounce, so assert the computed styles directly.
const WASH_BASE = {
  light: 'rgb(223, 228, 242)', // --wash-base #dfe4f2
  dark: 'rgb(35, 38, 58)', //     --wash-base #23263a
} as const

for (const scheme of ['light', 'dark'] as const) {
  test(`root suppresses overscroll white — ${scheme}`, async ({ context, serviceWorker, extensionId }) => {
    await seedSettings(serviceWorker)
    const page = await context.newPage()
    await page.goto(FIXTURE_URL)
    const tabId = await serviceWorker.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url })
      return tab.id!
    }, FIXTURE_URL)

    const popup = await context.newPage()
    await popup.emulateMedia({ colorScheme: scheme })
    await popup.goto(`chrome-extension://${extensionId}/popup.html?tabId=${tabId}`)
    await expect(popup.locator('#section-ready')).toBeVisible()

    const root = await popup.evaluate(() => {
      const s = getComputedStyle(document.documentElement)
      return { overscrollY: s.overscrollBehaviorY, background: s.backgroundColor }
    })

    expect(root.overscrollY).toBe('none')
    expect(root.background).toBe(WASH_BASE[scheme])
  })
}
