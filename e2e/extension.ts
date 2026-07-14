import path from 'node:path'
import { test as base, chromium, type BrowserContext, type Worker } from '@playwright/test'

export const FIXTURE_URL = 'http://127.0.0.1:8123/full-page.html'

interface ExtensionFixtures {
  context: BrowserContext
  extensionId: string
  serviceWorker: Worker
}

export const test = base.extend<ExtensionFixtures>({
  context: async ({}, use) => {
    const extensionPath = path.resolve('.output/chrome-mv3')
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
    })
    await use(context)
    await context.close()
  },
  serviceWorker: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
    await use(worker)
  },
  extensionId: async ({ serviceWorker }, use) => {
    await use(new URL(serviceWorker.url()).host)
  },
})

export const expect = test.expect

/** Seed settings so the extension talks to the stub without touching the settings UI. */
export async function seedSettings(serviceWorker: Worker): Promise<void> {
  await serviceWorker.evaluate(async () => {
    await chrome.storage.local.set({
      settings: {
        endpoint: 'http://localhost:11434',
        apiKey: '',
        model: 'fake-model:latest',
        targetLang: 'es',
        maxSegments: 10,
        maxChars: 1500,
      },
    })
  })
}

export async function startTranslate(serviceWorker: Worker, url: string): Promise<void> {
  await serviceWorker.evaluate(async (targetUrl) => {
    const [tab] = await chrome.tabs.query({ url: targetUrl })
    await chrome.tabs.sendMessage(tab.id!, { type: 'startTranslate' })
  }, url)
}

export async function setStubMode(mode: 'ok' | 'down'): Promise<void> {
  await fetch('http://127.0.0.1:11434/__config', { method: 'POST', body: JSON.stringify({ mode }) })
}
