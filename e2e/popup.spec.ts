import { expect, FIXTURE_URL, seedSettings, test } from './extension'

test('popup drives translate/revert and shows counts', async ({ context, serviceWorker, extensionId }) => {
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

  await popup.locator('#translate').click()
  await expect(page.locator('h1')).toHaveText('WELCOME TO THE FIXTURE')
  await expect(popup.locator('#counts')).toContainText('translated') // e.g. "3 translated, 0 skipped"

  await popup.locator('#revert').click()
  await expect(page.locator('h1')).toHaveText('welcome to the fixture')

  await popup.locator('#auto').check()
  const stored = await serviceWorker.evaluate(async () => (await chrome.storage.local.get('autoOrigins')).autoOrigins)
  expect(stored).toEqual([new URL(FIXTURE_URL).origin])
})
