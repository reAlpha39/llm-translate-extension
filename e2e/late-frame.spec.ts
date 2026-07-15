import { expect, seedSettings, startTranslate, test } from './extension'

const PAGE_URL = 'http://127.0.0.1:8123/iframe-page.html'

/** Runs in the page: append a fresh chat iframe, as YouTube does when the user
 * toggles chat visibility after translation already started. */
function injectLateFrame(frameId: string) {
  const late = document.createElement('iframe')
  late.id = frameId
  late.src = '/iframe-chat.html'
  late.width = '300'
  late.height = '400'
  document.body.append(late)
}

test('an iframe created after translate starts translating on its own', async ({
  context,
  serviceWorker,
}) => {
  await seedSettings(serviceWorker)
  const page = await context.newPage()
  await page.goto(PAGE_URL)
  await startTranslate(serviceWorker, PAGE_URL)
  await expect(page.locator('h1')).toHaveText('«t»HOST PAGE HEADING')

  // Simulate YouTube recreating the chat frame after the one-shot broadcast.
  await page.evaluate(injectLateFrame, 'late-chat')
  await expect(page.frameLocator('#late-chat').locator('#first')).toHaveText(
    '«t»EXISTING CHAT MESSAGE',
  )
})

test('an iframe created after revert stays untranslated', async ({ context, serviceWorker }) => {
  await seedSettings(serviceWorker)
  const page = await context.newPage()
  await page.goto(PAGE_URL)
  await startTranslate(serviceWorker, PAGE_URL)
  await expect(page.locator('h1')).toHaveText('«t»HOST PAGE HEADING')

  await serviceWorker.evaluate(async (targetUrl) => {
    const [tab] = await chrome.tabs.query({ url: targetUrl })
    await chrome.tabs.sendMessage(tab.id!, { type: 'revert' })
  }, PAGE_URL)
  await expect(page.locator('h1')).toHaveText('host page heading')

  await page.evaluate(injectLateFrame, 'late-after-revert')
  const first = page.frameLocator('#late-after-revert').locator('#first')
  await expect(first).toHaveText('existing chat message')
  // Bounded negative window: a wrongly-triggered auto-start would land within
  // the frame's startup roundtrip; 1.5s is generous for the local stub.
  await page.waitForTimeout(1500)
  await expect(first).toHaveText('existing chat message')
})
