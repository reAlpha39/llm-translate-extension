import { expect, FIXTURE_URL, seedSettings, setStubMode, test } from './extension'

test('popup shows setup guidance when the LLM server is unreachable', async ({ context, serviceWorker, extensionId }) => {
  await seedSettings(serviceWorker)
  await setStubMode('down')
  try {
    const page = await context.newPage()
    await page.goto(FIXTURE_URL)
    const tabId = await serviceWorker.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url })
      return tab.id!
    }, FIXTURE_URL)

    const popup = await context.newPage()
    await popup.goto(`chrome-extension://${extensionId}/popup.html?tabId=${tabId}`)
    await expect(popup.locator('#section-down')).toBeVisible()
    await expect(popup.locator('#guidance')).toContainText('LM Studio')
    await expect(popup.locator('#guidance')).toContainText('ollama serve')
  } finally {
    await setStubMode('ok')
  }
})
