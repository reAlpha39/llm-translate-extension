import { expect, seedSettings, setStubMode, test } from './extension'

test('popup shows setup guidance when Ollama is unreachable', async ({ context, serviceWorker, extensionId }) => {
  await seedSettings(serviceWorker)
  await setStubMode('down')
  try {
    const popup = await context.newPage()
    await popup.goto(`chrome-extension://${extensionId}/popup.html`)
    await expect(popup.locator('#section-down')).toBeVisible()
    await expect(popup.locator('#guidance')).toContainText('ollama serve')
    await expect(popup.locator('#guidance')).toContainText('https://ollama.com/download')
  } finally {
    await setStubMode('ok')
  }
})
