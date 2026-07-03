import { expect, FIXTURE_URL, seedSettings, test } from './extension'

test('registered origin translates on load without user action', async ({ context, serviceWorker }) => {
  await seedSettings(serviceWorker)
  await serviceWorker.evaluate(async (origin) => {
    await chrome.storage.local.set({ autoOrigins: [origin] })
  }, new URL(FIXTURE_URL).origin)

  const page = await context.newPage()
  await page.goto(FIXTURE_URL)
  await expect(page.locator('h1')).toHaveText('«t»WELCOME TO THE FIXTURE')
})
