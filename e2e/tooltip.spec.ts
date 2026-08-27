import { expect, seedSettings, startTranslate, test } from './extension'

const TOOLTIP_URL = 'http://127.0.0.1:8123/tooltip.html'

// The reported bug: hovering an icon button shows a native tooltip in the source language.
// Tooltips (title), input hints (placeholder) and image fallbacks (alt) are attribute-borne
// text, which the text-node segmenter can never reach — they need their own records.
test('translates title, placeholder and alt attributes', async ({ context, serviceWorker }) => {
  await seedSettings(serviceWorker)
  const page = await context.newPage()
  await page.goto(TOOLTIP_URL)

  await startTranslate(serviceWorker, TOOLTIP_URL)

  // Ordinary text still translates. Awaiting it is the sync point: the drain has run.
  await expect(page.locator('#control')).toHaveText('«t»A CONTROL PARAGRAPH')

  await expect(page.locator('#save')).toHaveAttribute('title', '«t»SAVE CHANGES')
  await expect(page.locator('#search')).toHaveAttribute('placeholder', '«t»SEARCH THE DOCS')
  await expect(page.locator('#bike')).toHaveAttribute('alt', '«t»A RED BICYCLE')

  // Opt-outs cover attributes: [translate=no] and <pre> keep their originals.
  await expect(page.locator('#brand')).toHaveAttribute('title', 'acme corp tagline')
  await expect(page.locator('#raw')).toHaveAttribute('title', 'raw markup sample')

  // An attribute host is never marked: data-llmt means "children are a translation"
  // (it would poison the text path), and the shimmer would flash an icon button.
  expect(await page.locator('#save[data-llmt], #save[data-llmt-pending]').count()).toBe(0)
  expect(await page.locator('#save').textContent()).toBe('+')
})
