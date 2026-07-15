import { expect, seedSettings, startTranslate, test } from './extension'

const PAGE_URL = 'http://127.0.0.1:8123/iframe-page.html'

test('iframe content translates, including messages added later', async ({
  context,
  serviceWorker,
}) => {
  await seedSettings(serviceWorker)
  const page = await context.newPage()
  await page.goto(PAGE_URL)
  await startTranslate(serviceWorker, PAGE_URL)

  // Top frame and iframe both translate from one broadcast startTranslate.
  await expect(page.locator('h1')).toHaveText('«t»HOST PAGE HEADING')
  const chat = page.frameLocator('#chat')
  await expect(chat.locator('#first')).toHaveText('«t»EXISTING CHAT MESSAGE')

  // A "live chat message" arriving later is picked up by the frame's own
  // MutationObserver and translated without any new user action.
  await chat.locator('body').evaluate((body) => {
    const p = body.ownerDocument.createElement('p')
    p.id = 'live'
    p.textContent = 'new live message'
    body.append(p)
  })
  await expect(chat.locator('#live')).toHaveText('«t»NEW LIVE MESSAGE')
})
