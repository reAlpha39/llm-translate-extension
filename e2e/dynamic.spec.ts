import { expect, FIXTURE_URL, seedSettings, startTranslate, test } from './extension'

test('nodes appended after translation get translated too', async ({ context, serviceWorker }) => {
  await seedSettings(serviceWorker)
  const page = await context.newPage()
  await page.goto(FIXTURE_URL)
  await startTranslate(serviceWorker, FIXTURE_URL)
  await expect(page.locator('h1')).toHaveText('«t»WELCOME TO THE FIXTURE')

  await page.evaluate(() => {
    const p = document.createElement('p')
    p.id = 'appended'
    p.textContent = 'freshly added content'
    document.body.append(p)
  })
  await expect(page.locator('#appended')).toHaveText('«t»FRESHLY ADDED CONTENT')
})
