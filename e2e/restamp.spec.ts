import { expect, seedSettings, startTranslate, test } from './extension'

const PAGE_URL = 'http://127.0.0.1:8123/restamp-page.html'

const requestCount = async (): Promise<number> =>
  (await (await fetch('http://127.0.0.1:11434/__requests')).json()).length

test('re-applies the translation when the framework appends its source (YouTube Polymer behavior)', async ({
  context,
  serviceWorker,
}) => {
  await seedSettings(serviceWorker)
  const page = await context.newPage()
  await page.goto(PAGE_URL)
  await startTranslate(serviceWorker, PAGE_URL)
  await expect(page.locator('#restamp')).toHaveText('«t»ORIGINAL HEADING')

  const before = await requestCount()

  // Real YouTube behavior: Polymer keeps our translated text node and APPENDS its source
  // text node next to it (traced live). Content becomes translation + source.
  await page.evaluate(() => {
    document.getElementById('restamp')!.append(document.createTextNode('original heading'))
  })

  // The reapply-only guard restores the stored translation. The «t» prefix is
  // non-idempotent, so a wrong re-translate would show «t»«t»… and fail here.
  await expect(page.locator('#restamp')).toHaveText('«t»ORIGINAL HEADING')

  // And it must NOT have issued a new translation request (no re-translate loop).
  await page.waitForTimeout(1000)
  expect(await requestCount()).toBe(before)
  await expect(page.locator('#restamp')).toHaveText('«t»ORIGINAL HEADING')
})

test('leaves genuinely new text alone — does not clobber it or re-translate', async ({
  context,
  serviceWorker,
}) => {
  await seedSettings(serviceWorker)
  const page = await context.newPage()
  await page.goto(PAGE_URL)
  await startTranslate(serviceWorker, PAGE_URL)
  await expect(page.locator('#newtext')).toHaveText('«t»SHORT SUMMARY')

  const before = await requestCount()

  // Genuinely different text (as the description expander swaps in): the guard must
  // neither clobber it with the stale translation nor re-translate it.
  await page.evaluate(() => {
    document.getElementById('newtext')!.replaceChildren(
      document.createTextNode('a completely different sentence entirely'),
    )
  })

  await page.waitForTimeout(1000)
  await expect(page.locator('#newtext')).toHaveText('a completely different sentence entirely')
  expect(await requestCount()).toBe(before)
})
