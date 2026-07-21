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
  await expect(page.locator('h1')).toHaveText('«t»WELCOME TO THE FIXTURE')
  // Exact counts: fixture has 3 translatable blocks (h1, #rich, #plain); <pre> is skipped
  // by the segmenter (not counted). A phantom re-collection would push these numbers up.
  await expect(popup.locator('#counts')).toHaveText(/^3 \/ 3 translated · 0 skipped$/)

  // Once the run reaches 'done', the button must return to its resting state —
  // no stuck spinner (cf. the shimmer-stuck history in this repo).
  await expect(popup.locator('#translate')).toBeEnabled()
  await expect(popup.locator('#translate')).toHaveText('Translate page')
  await expect(popup.locator('#translate')).not.toHaveClass(/is-loading/)

  await popup.locator('#revert').click()
  await expect(page.locator('h1')).toHaveText('welcome to the fixture')

  await popup.locator('#auto').check()
  const stored = await serviceWorker.evaluate(async () => (await chrome.storage.local.get('autoOrigins')).autoOrigins)
  expect(stored).toEqual([new URL(FIXTURE_URL).origin])
})

test('gear flips to settings; save round-trips; back reflects the change', async ({
  context,
  serviceWorker,
  extensionId,
}) => {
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

  await popup.locator('#open-settings').click()
  await expect(popup.locator('#form')).toBeVisible()
  await expect(popup.locator('#endpoint')).toHaveValue('http://localhost:11434')

  await popup.fill('#targetLang', 'fr')
  await popup.click('button[type=submit]')
  await expect(popup.locator('#message')).toHaveText('Saved.')

  await popup.locator('#back').click()
  await expect(popup.locator('#section-ready')).toBeVisible()
  await expect(popup.locator('#lang-pair')).toContainText('French')

  // Reopening settings must not show the stale "Saved." message.
  await popup.locator('#open-settings').click()
  await expect(popup.locator('#form')).toBeVisible()
  await expect(popup.locator('#message')).toHaveText('')
})

test('popup.html#settings deep-links into the settings view', async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  await seedSettings(serviceWorker)
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/popup.html#settings`)
  await expect(popup.locator('#form')).toBeVisible()
  await expect(popup.locator('#view-main')).toBeHidden()
  await expect(popup.locator('#promptTemplate')).toHaveValue(/### Task/)
})

test('manifest has no options page', async ({ serviceWorker }) => {
  const manifest = await serviceWorker.evaluate(() => chrome.runtime.getManifest())
  expect(manifest.options_ui).toBeUndefined()
  expect(manifest.options_page).toBeUndefined()
})

test('non-default endpoint saves immediately and surfaces the grant button', async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  await seedSettings(serviceWorker)
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/popup.html#settings`)
  await expect(popup.locator('#endpoint')).toHaveValue('http://localhost:11434')

  // 127.0.0.1 is outside the manifest's localhost grant → needs a host permission.
  await popup.fill('#endpoint', 'http://127.0.0.1:11434')
  await popup.click('button[type=submit]')
  await expect(popup.locator('#message')).toContainText('Allow access')
  await expect(popup.locator('#grant')).toBeVisible()

  // The save must not be blocked on the grant: settings persisted already,
  // and reopening the view re-surfaces the pending grant.
  await popup.reload()
  await expect(popup.locator('#endpoint')).toHaveValue('http://127.0.0.1:11434')
  await expect(popup.locator('#grant')).toBeVisible()
  await expect(popup.locator('#message')).toContainText('Allow access')
})

test('model field is a searchable input backed by a populated datalist', async ({
  context,
  serviceWorker,
  extensionId,
}) => {
  await seedSettings(serviceWorker)
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/popup.html#settings`)
  await expect(popup.locator('#form')).toBeVisible()

  // The stored model is shown in the field.
  await expect(popup.locator('#model')).toHaveValue('fake-model:latest')

  // The datalist is populated from /v1/models — this is what makes it searchable.
  await expect(popup.locator('#models > option')).toHaveCount(1)
  await expect(popup.locator('#models > option').first()).toHaveAttribute('value', 'fake-model:latest')

  // Free text is accepted (a <select> would reject .fill): hosted-provider models
  // absent from the fetched list can still be entered, and survive a save round-trip.
  await popup.fill('#model', 'anthropic/claude-3.5-sonnet')
  await popup.click('button[type=submit]')
  await expect(popup.locator('#message')).toHaveText('Saved.')
  await expect(popup.locator('#model')).toHaveValue('anthropic/claude-3.5-sonnet')
})
