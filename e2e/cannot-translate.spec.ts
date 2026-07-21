import { expect, seedSettings, test } from './extension'

test('untranslatable tab shows the cannot-translate state', async ({ context, serviceWorker, extensionId }) => {
  await seedSettings(serviceWorker)

  // about:blank gets no content script (about: is outside <all_urls>), so
  // getPageStatus throws → the popup reads it as untranslatable.
  const blank = await context.newPage()
  await blank.goto('about:blank')
  const tabId = await serviceWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({})
    return tabs.find((t) => t.url === 'about:blank')!.id!
  })

  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tabId=${tabId}`)
  await expect(popup.locator('#section-cannot-translate')).toBeVisible()
  await expect(popup.locator('#cannot-translate-msg')).toContainText("can't be translated")
  await expect(popup.locator('#section-ready')).toBeHidden()
  await expect(popup.locator('#retry')).toBeHidden() // reason 'tab' → no retry

  // "View logs" from the error surface reaches the Logs view.
  await popup.locator('#cannot-translate-logs').click()
  await expect(popup.locator('#view-main')).toBeHidden() // switched away from the main view
  await expect(popup.locator('#view-logs')).toBeVisible()
  await expect(popup.locator('#log-list')).toBeVisible()
})
