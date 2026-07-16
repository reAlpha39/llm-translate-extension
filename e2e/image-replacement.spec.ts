import { expect, seedSettings, startTranslate, test } from './extension'

const IMG_REPLACEMENT_URL = 'http://127.0.0.1:8123/image-replacement.html'

// Reproduces the azarashi-soft o-kanojo2 #story bug: text hidden via font-size:0 with the
// visible glyphs supplied by a background-image. The segmenter must skip it — never send it
// for translation, never mark it — while normal visible content still translates.
test('skips font-size:0 image-replacement text, translates the rest', async ({
  context,
  serviceWorker,
}) => {
  await seedSettings(serviceWorker)
  const page = await context.newPage()
  await page.goto(IMG_REPLACEMENT_URL)

  await startTranslate(serviceWorker, IMG_REPLACEMENT_URL)

  // Visible content translates. Awaiting this is the sync point: once it lands the drain
  // has run, so anything that was going to be sent has been sent.
  await expect(page.locator('#visible')).toHaveText('«t»PLAIN VISIBLE PARAGRAPH')
  await expect(page.locator('h1')).toHaveText('«t»VISIBLE HEADING')

  // The image-replacement story spans are left untouched: original text, no data-llmt marker.
  const spans = page.locator('#story .text')
  await expect(spans.nth(0)).toHaveText('hidden synopsis alpha')
  await expect(spans.nth(1)).toHaveText('hidden synopsis beta')
  expect(await page.locator('#story [data-llmt]').count()).toBe(0)

  // Strongest check: the stub provider never received the story text at all, but did receive
  // the visible control text. (chatRequests stores original request payloads; both strings
  // are unique to this fixture, so cross-test accumulation cannot false-positive either way.)
  const requests = await (await fetch('http://127.0.0.1:11434/__requests')).json()
  const allSent = JSON.stringify(requests)
  expect(allSent).not.toContain('hidden synopsis')
  expect(allSent).toContain('plain visible paragraph')
})
