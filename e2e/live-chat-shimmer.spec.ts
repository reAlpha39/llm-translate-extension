import { expect, seedSettings, startTranslate, test } from './extension'

const PAGE_URL = 'http://127.0.0.1:8123/live-chat.html'

// A translated (data-llmt="done") block must NEVER run the loading shimmer, even if a
// stray data-llmt-pending marker lingers on it — the stuck-shimmer bug seen on YouTube
// live chat. Force that exact DOM state and assert the pulse animation does not run.
test('a translated block never shimmers even if data-llmt-pending lingers', async ({
  context,
  serviceWorker,
}) => {
  await seedSettings(serviceWorker)
  const page = await context.newPage()
  await page.goto(PAGE_URL)
  await startTranslate(serviceWorker, PAGE_URL)

  const first = page.locator('.msg').first()
  await expect(first).toHaveText('«t»HELLO WORLD ONE') // translated → data-llmt="done"

  // Reproduce the stranded-marker race: re-add the shimmer attribute AFTER the block is
  // done (what live-chat DOM churn does across the async translate gap).
  await first.evaluate((el) => el.setAttribute('data-llmt-pending', ''))

  // Invariant: a done block runs no animation, regardless of the stray marker.
  const running = await first.evaluate((el) => el.getAnimations().length)
  expect(running).toBe(0)

  // And no done element anywhere is left with a running pulse.
  const stuck = await page.evaluate(
    () =>
      [...document.querySelectorAll('[data-llmt="done"][data-llmt-pending]')].filter(
        (el) => el.getAnimations().length > 0,
      ).length,
  )
  expect(stuck).toBe(0)
})
