import { expect, FIXTURE_URL, seedSettings, startTranslate, test } from './extension'

const REQUESTS_URL = 'http://127.0.0.1:11434/__requests'

/** User-message content of every chat request the stub has seen so far. */
async function userMessages(): Promise<string[]> {
  const res = await fetch(REQUESTS_URL)
  const all = (await res.json()) as { role: string; content: string }[][]
  return all.map((messages) => messages[0].content)
}

test('prompt template is editable in settings, drives requests, validates, and resets', async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  await seedSettings(serviceWorker)

  const settings = await context.newPage()
  await settings.goto(`chrome-extension://${extensionId}/popup.html#settings`)
  // Seeded settings have no stored template → the default is shown.
  await expect(settings.locator('#promptTemplate')).toHaveValue(/### Task/)

  // Save a custom template (keeps the required tokens).
  const custom = 'ROLE: pirate. Into {{targetLang}}.\n\n### Source Data\n{{texts}}'
  await settings.fill('#promptTemplate', custom)
  await settings.click('button[type=submit]')
  await expect(settings.locator('#message')).toHaveText('Saved.')

  // The custom template drives every chat request (targetLang "es" → "Spanish").
  const before = (await userMessages()).length
  const page = await context.newPage()
  await page.goto(FIXTURE_URL)
  await startTranslate(serviceWorker, FIXTURE_URL)
  await expect(page.locator('h1')).toHaveText('«t»WELCOME TO THE FIXTURE')
  const sent = (await userMessages()).slice(before)
  expect(sent.length).toBeGreaterThan(0)
  for (const content of sent) {
    expect(content.startsWith('ROLE: pirate. Into Spanish.')).toBe(true)
  }
  await page.close()

  // Invalid template (no tokens) is rejected with an error, not saved.
  await settings.bringToFront()
  await settings.fill('#promptTemplate', 'broken, no tokens')
  await settings.click('button[type=submit]')
  await expect(settings.locator('#message')).toContainText('{{texts}}')
  await expect(settings.locator('#message')).not.toHaveText('Saved.')

  // Reset restores the shipped default in the textarea.
  await settings.click('#reset-prompt')
  await expect(settings.locator('#promptTemplate')).toHaveValue(/### Task/)
})
