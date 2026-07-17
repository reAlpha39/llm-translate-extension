import { expect, seedSettings, startTranslate, test } from './extension'

const PAGE_URL = 'http://127.0.0.1:8123/live-chat.html'

// The loading shimmer is intentionally DISABLED: on infinite, fast-churning surfaces
// (YouTube live chat) it produced perpetual visual noise, and on a slow local model the
// whole visible chat stayed dim + pulsing indefinitely. Blocks now translate silently and
// swap in when ready. This test guards the disable: no block — pending OR done — may run a
// loading animation, and the shimmer stylesheet must not be injected.
test('the loading shimmer is disabled — no block ever animates', async ({
  context,
  serviceWorker,
}) => {
  await seedSettings(serviceWorker)
  const page = await context.newPage()
  await page.goto(PAGE_URL)
  await startTranslate(serviceWorker, PAGE_URL)

  const first = page.locator('.msg').first()
  await expect(first).toHaveText('«t»HELLO WORLD ONE') // translated → data-llmt="done"

  // No shimmer stylesheet is injected anymore.
  const styleInjected = await page.evaluate(() => !!document.getElementById('llmt-style'))
  expect(styleInjected).toBe(false)

  // A translated (done) block runs no animation — even with a stray pending marker.
  await first.evaluate((el) => el.setAttribute('data-llmt-pending', ''))
  expect(await first.evaluate((el) => el.getAnimations().length)).toBe(0)

  // A pending, not-yet-done block also runs no animation (the shimmer is gone entirely).
  const pendingRunning = await page.evaluate(() => {
    const el = document.createElement('div')
    el.setAttribute('data-llmt-pending', '') // pending, no data-llmt="done"
    document.body.append(el)
    return el.getAnimations().length
  })
  expect(pendingRunning).toBe(0)

  // And nothing anywhere is left running a loading pulse.
  const stuck = await page.evaluate(
    () => [...document.querySelectorAll('[data-llmt-pending]')].filter((el) => el.getAnimations().length > 0).length,
  )
  expect(stuck).toBe(0)
})
