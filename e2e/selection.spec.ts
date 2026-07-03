import { expect, FIXTURE_URL, seedSettings, test } from './extension'

test('selecting text shows a translate bubble with the translation', async ({ context, serviceWorker }) => {
  await seedSettings(serviceWorker)
  const page = await context.newPage()
  await page.goto(FIXTURE_URL)

  await page.evaluate(() => {
    const node = document.getElementById('plain')!.firstChild!
    const range = document.createRange()
    range.setStart(node, 0)
    range.setEnd(node, 20) // "plain paragraph text"
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
  })
  await page.locator('#plain').dispatchEvent('mouseup')

  await page.locator('#llmt-selection button').click() // Playwright pierces shadow DOM
  await expect(page.locator('#llmt-selection')).toContainText('«t»PLAIN PARAGRAPH TEXT')
})
