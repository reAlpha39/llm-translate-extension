import { browser } from 'wxt/browser'
import type { TabRequest } from '@/lib/messages'
import { TranslationSession } from './scheduler'
import { initSelectionPopup } from './selection'

export default defineContentScript({
  matches: ['<all_urls>'],
  allFrames: true,
  main() {
    let session = new TranslationSession()

    // Zero-size subframes (ad/tracking shells) never auto-start and get no
    // selection UI, but still answer messages so explicit popup actions work.
    const negligibleFrame =
      window.top !== window && (window.innerWidth === 0 || window.innerHeight === 0)

    // Only the top frame reports Translate/Revert to the background — the
    // per-tab flag lets frames created later (YouTube recreating the chat
    // iframe) join an in-progress manual translation via shouldAutoStart.
    const isTopFrame = window.top === window

    // Worker unreachable during extension reload — flag miss degrades to
    // pre-v4.1 behavior, no rethrow.
    function reportTabTranslating(active: boolean): void {
      void browser.runtime.sendMessage({ type: 'setTabTranslating', active }).catch(() => {})
    }

    async function checkAutoStart(): Promise<void> {
      if (negligibleFrame) return
      const { start } = await browser.runtime.sendMessage({
        type: 'shouldAutoStart',
        origin: location.origin,
      })
      if (start) void session.start()
    }

    browser.runtime.onMessage.addListener((message: TabRequest) => {
      switch (message.type) {
        case 'startTranslate':
          void session.start()
          if (isTopFrame) reportTabTranslating(true)
          return Promise.resolve({ ok: true })
        case 'revert':
          session.revert()
          if (isTopFrame) reportTabTranslating(false)
          return Promise.resolve({ ok: true })
        case 'retry':
          session.retry()
          return Promise.resolve({ ok: true })
        case 'getPageStatus':
          return Promise.resolve(session.status())
        case 'urlChanged':
          session.revert()
          session = new TranslationSession()
          void checkAutoStart()
          return Promise.resolve({ ok: true })
      }
    })

    void checkAutoStart()
    if (!negligibleFrame) initSelectionPopup()
  },
})
