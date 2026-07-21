import { expect, FIXTURE_URL, seedSettings, test } from './extension'

test('Logs view is reachable and lists the provider ping', async ({ context, serviceWorker, extensionId }) => {
  await seedSettings(serviceWorker)
  const page = await context.newPage()
  await page.goto(FIXTURE_URL)
  const tabId = await serviceWorker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url })
    return tab.id!
  }, FIXTURE_URL)

  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tabId=${tabId}`)
  await expect(popup.locator('#section-ready')).toBeVisible()

  // render() pings the provider on open → one 'ping ✓' entry exists.
  await popup.locator('#open-logs').click()
  await expect(popup.locator('#view-logs')).toBeVisible()
  await expect(popup.locator('#log-list')).toContainText('ping')
  await expect(popup.locator('#log-list')).toContainText('✓')

  await popup.locator('#logs-back').click()
  await expect(popup.locator('#section-ready')).toBeVisible()
})
