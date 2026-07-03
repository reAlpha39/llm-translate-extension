import { expect, FIXTURE_URL, seedSettings, startTranslate, test } from './extension'

test('full-page translate replaces blocks, keeps formatting; revert restores DOM', async ({
  context,
  serviceWorker,
}) => {
  await seedSettings(serviceWorker)
  const page = await context.newPage()
  await page.goto(FIXTURE_URL)
  const originalBody = await page.evaluate(() => document.body.innerHTML)

  await startTranslate(serviceWorker, FIXTURE_URL)
  await expect(page.locator('h1')).toHaveText('«t»WELCOME TO THE FIXTURE')
  // Inline formatting intact: same link href, translated text inside it. The «t»
  // prefix sits at the block start (before "CLICK"), so the inline slots are clean.
  const link = page.locator('#rich a')
  await expect(link).toHaveText('HERE')
  await expect(link).toHaveAttribute('href', '/target')
  await expect(page.locator('#rich b')).toHaveText('BOLD TEXT')
  // Skip rules: <pre> untouched.
  await expect(page.locator('pre')).toHaveText('do not translate this code')

  // Revert → byte-identical DOM.
  await serviceWorker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url })
    await chrome.tabs.sendMessage(tab.id!, { type: 'revert' })
  }, FIXTURE_URL)
  await expect(page.locator('h1')).toHaveText('welcome to the fixture')
  expect(await page.evaluate(() => document.body.innerHTML)).toBe(originalBody)
})
