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

    async function checkAutoTranslate(): Promise<void> {
      if (negligibleFrame) return
      const { enabled } = await browser.runtime.sendMessage({
        type: 'getAutoTranslate',
        origin: location.origin,
      })
      if (enabled) void session.start()
    }

    browser.runtime.onMessage.addListener((message: TabRequest) => {
      switch (message.type) {
        case 'startTranslate':
          void session.start()
          return Promise.resolve({ ok: true })
        case 'revert':
          session.revert()
          return Promise.resolve({ ok: true })
        case 'getPageStatus':
          return Promise.resolve(session.status())
        case 'urlChanged':
          session.revert()
          session = new TranslationSession()
          void checkAutoTranslate()
          return Promise.resolve({ ok: true })
      }
    })

    void checkAutoTranslate()
    if (!negligibleFrame) initSelectionPopup()
  },
})
