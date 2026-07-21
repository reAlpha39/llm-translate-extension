import { expect, FIXTURE_URL, seedSettings, setStubMode, test } from './extension'

for (const scheme of ['light', 'dark'] as const) {
  test(`popup screenshots — ${scheme}`, async ({ context, serviceWorker, extensionId }) => {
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
    await popup.screenshot({ path: `test-results/screens/main-${scheme}.png` })

    await popup.locator('#open-settings').click()
    await expect(popup.locator('#form')).toBeVisible()
    await popup.screenshot({ path: `test-results/screens/settings-${scheme}.png`, fullPage: true })
    await popup.locator('#back').click()

    await setStubMode('down')
    try {
      await popup.reload()
      await expect(popup.locator('#section-down')).toBeVisible()
      await popup.screenshot({ path: `test-results/screens/down-${scheme}.png` })
    } finally {
      await setStubMode('ok')
    }
  })
}
