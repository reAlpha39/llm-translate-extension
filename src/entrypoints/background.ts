import { browser } from 'wxt/browser'
import { isAutoOrigin, setAutoOrigin } from '@/lib/autoRegistry'
import { TranslationCache } from '@/lib/cache'
import type { PingResult, WorkerRequest } from '@/lib/messages'
import { chatBatch, listModels } from '@/lib/provider'
import { getSettings } from '@/lib/settings'
import { setTabTranslating, shouldAutoStart } from '@/lib/tabTranslating'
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

  browser.runtime.onMessage.addListener((message: WorkerRequest, sender) => {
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
      case 'shouldAutoStart':
        return shouldAutoStart(message.origin, sender.tab?.id).then((start) => ({ start }))
      case 'setTabTranslating':
        return (async () => {
          if (sender.tab?.id !== undefined) await setTabTranslating(sender.tab.id, message.active)
          return { ok: true as const }
        })()
    }
  })

  // SPA navigation: drop the manual-translate flag first, then tell the tab its
  // URL changed so frames revert + re-check — otherwise the re-check would see
  // the stale flag and restart translation on the new page.
  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url) {
      void setTabTranslating(tabId, false)
        .catch((err) => console.debug('[llmt] tabTranslating clear failed', err))
        .then(() => {
          browser.tabs.sendMessage(tabId, { type: 'urlChanged' }).catch(() => {
            // Tab has no content script (chrome://, store pages) — expected, ignore.
          })
        })
    }
  })

  browser.tabs.onRemoved.addListener((tabId) => {
    void setTabTranslating(tabId, false).catch((err) => console.debug('[llmt] tabTranslating clear failed', err))
  })
})
