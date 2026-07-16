import { expect, seedSettings, startTranslate, test } from './extension'

const TALL_URL = 'http://127.0.0.1:8123/tall-page.html'

// Whole-page translation is viewport-gated: on start only blocks in (or near) the
// viewport translate; below-the-fold blocks stay in the original language until they
// scroll into view. This is what keeps a huge page from firing one LLM call per block
// the instant translation starts.
test('below-the-fold blocks stay parked until they scroll into view', async ({
  context,
  serviceWorker,
}) => {
  await seedSettings(serviceWorker)
  const page = await context.newPage()
  await page.goto(TALL_URL)

  await startTranslate(serviceWorker, TALL_URL)

  // The top block is on screen — it translates.
  await expect(page.locator('#top')).toHaveText('«t»TOP HEADING IN THE VIEWPORT')
  // The bottom block is 4000px down. The top block already translated (the pipeline
  // ran), yet the bottom one is untouched — it was parked, not translated eagerly.
  await expect(page.locator('#bottom')).toHaveText('bottom paragraph far below the fold')

  // Scroll it into view → now it translates.
  await page.locator('#bottom').scrollIntoViewIfNeeded()
  await expect(page.locator('#bottom')).toHaveText('«t»BOTTOM PARAGRAPH FAR BELOW THE FOLD')
})
