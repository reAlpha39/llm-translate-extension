import { expect, seedSettings, setStubMode, test } from './extension'

for (const scheme of ['light', 'dark'] as const) {
  test(`popup screenshots — ${scheme}`, async ({ context, serviceWorker, extensionId }) => {
    await seedSettings(serviceWorker)
    const popup = await context.newPage()
    await popup.emulateMedia({ colorScheme: scheme })
    await popup.goto(`chrome-extension://${extensionId}/popup.html`)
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
