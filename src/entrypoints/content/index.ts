import { browser } from 'wxt/browser'
import type { TabRequest } from '@/lib/messages'
import { TranslationSession } from './scheduler'
import { initSelectionPopup } from './selection'

export default defineContentScript({
  matches: ['<all_urls>'],
  main() {
    let session = new TranslationSession()

    async function checkAutoTranslate(): Promise<void> {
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
    initSelectionPopup()
  },
})
