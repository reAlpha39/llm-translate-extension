import { expect, FIXTURE_URL, seedSettings, startTranslate, test } from './extension'

const REQUESTS_URL = 'http://127.0.0.1:11434/__requests'

/** User-message content of every chat request the stub has seen so far. */
async function userMessages(): Promise<string[]> {
  const res = await fetch(REQUESTS_URL)
  const all = (await res.json()) as { role: string; content: string }[][]
  return all.map((messages) => messages[1].content)
}

test('custom prompt set via popup settings prefixes chat requests; clearing removes it and re-requests', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  await seedSettings(serviceWorker)

  // Set the prompt through the real settings UI (round-trip: load → edit → save).
  const settings = await context.newPage()
  await settings.goto(`chrome-extension://${extensionId}/popup.html#settings`)
  await expect(settings.locator('#customPrompt')).toHaveValue('') // default for seeded settings
  await settings.fill('#customPrompt', 'Formal tone.')
  await settings.click('button[type=submit]')
  await expect(settings.locator('#message')).toHaveText('Saved.')

  const before = (await userMessages()).length
  const page = await context.newPage()
  await page.goto(FIXTURE_URL)
  await startTranslate(serviceWorker, FIXTURE_URL)
  await expect(page.locator('h1')).toHaveText('«t»WELCOME TO THE FIXTURE')
  const withPrompt = (await userMessages()).slice(before)
  expect(withPrompt.length).toBeGreaterThan(0)
  for (const content of withPrompt) {
    expect(content.startsWith('Formal tone.\n\n[')).toBe(true)
  }
  await page.close()

  // Clear the prompt, save, translate a fresh copy of the page: requests carry
  // no prefix, and the cache must not serve entries written under the old
  // prompt (a fresh request per batch proves the key differs).
  await settings.bringToFront()
  await settings.fill('#customPrompt', '')
  await settings.click('button[type=submit]')
  await expect(settings.locator('#message')).toHaveText('Saved.')

  const mid = (await userMessages()).length
  const page2 = await context.newPage()
  await page2.goto(FIXTURE_URL)
  await startTranslate(serviceWorker, FIXTURE_URL)
  await expect(page2.locator('h1')).toHaveText('«t»WELCOME TO THE FIXTURE')
  const cleared = (await userMessages()).slice(mid)
  expect(cleared.length).toBeGreaterThan(0) // re-requested, not served from the old prompt's cache
  for (const content of cleared) {
    expect(content.startsWith('[')).toBe(true)
  }
})
