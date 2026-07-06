import { browser } from 'wxt/browser'
import { isAutoOrigin, setAutoOrigin } from '@/lib/autoRegistry'
import { TranslationCache } from '@/lib/cache'
import type { PingResult, WorkerRequest } from '@/lib/messages'
import { chatBatch, listModels } from '@/lib/provider'
import { getSettings } from '@/lib/settings'
import { translateSegments } from '@/lib/translator'

export default defineBackground(() => {
  const cache = new TranslationCache()

  async function ping(): Promise<PingResult> {
    const settings = await getSettings()
    const result = await listModels(settings.endpoint, settings.apiKey)
    if (!result.ok) {
      return { ok: false, status: result.error.status ?? null }
    }
    return {
      ok: true,
      models: result.models,
      modelInstalled: settings.model !== null && result.models.includes(settings.model),
    }
  }

  browser.runtime.onMessage.addListener((message: WorkerRequest) => {
    switch (message.type) {
      case 'translateSegments':
        return (async () =>
          translateSegments(message.segments, { settings: await getSettings(), cache, chat: chatBatch }))()
      case 'pingProvider':
        return ping()
      case 'listModels':
        return (async () => {
          const settings = await getSettings()
          const r = await listModels(settings.endpoint, settings.apiKey)
          return { models: r.ok ? r.models : [] }
        })()
      case 'getAutoTranslate':
        return isAutoOrigin(message.origin).then((enabled) => ({ enabled }))
      case 'setAutoTranslate':
        return setAutoOrigin(message.origin, message.enabled).then(() => ({ ok: true as const }))
    }
  })

  // SPA navigation: tell the tab its URL changed so it can revert + re-check auto-translate.
  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url) {
      browser.tabs.sendMessage(tabId, { type: 'urlChanged' }).catch(() => {
        // Tab has no content script (chrome://, store pages) — expected, ignore.
      })
    }
  })
})
