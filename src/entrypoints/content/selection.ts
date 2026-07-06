import { browser } from 'wxt/browser'
import type { WorkerResponses } from '@/lib/messages'
import { isSkippableText } from '@/lib/segmenter'

const HOST_ID = 'llmt-selection'
const BUBBLE_STYLE =
  'position:absolute;z-index:2147483647;background:#1f2937;color:#f9fafb;border-radius:8px;' +
  'padding:6px 10px;font:13px/1.5 system-ui;max-width:360px;box-shadow:0 4px 12px rgba(0,0,0,.35)'
const BUTTON_STYLE =
  'background:#3b82f6;color:white;border:0;border-radius:6px;padding:4px 10px;cursor:pointer;font:inherit'

export interface SelectionBubble {
  host: HTMLElement
  showButton(onClick: () => void): void
  showText(text: string): void
  dismiss(): void
}

export function renderSelectionBubble(x: number, y: number): SelectionBubble {
  document.getElementById(HOST_ID)?.remove()
  const host = document.createElement('div')
  host.id = HOST_ID
  const shadow = host.attachShadow({ mode: 'open' })
  const wrap = document.createElement('div')
  wrap.setAttribute('style', `${BUBBLE_STYLE};left: ${x}px;top: ${y}px`)
  shadow.append(wrap)
  document.body.append(host)

  return {
    host,
    showButton(onClick) {
      const button = document.createElement('button')
      button.textContent = 'Translate'
      button.setAttribute('style', BUTTON_STYLE)
      button.addEventListener('click', onClick)
      wrap.replaceChildren(button)
    },
    showText(text) {
      wrap.replaceChildren(document.createTextNode(text)) // textContent only — LLM output is untrusted
    },
    dismiss() {
      host.remove()
    },
  }
}

export function initSelectionPopup(): void {
  let bubble: SelectionBubble | undefined

  document.addEventListener('mouseup', (event) => {
    // Let the bubble's own button handle its click.
    if (bubble?.host.contains(event.target as Node)) return
    const selection = window.getSelection()
    const text = selection?.toString().trim() ?? ''
    if (!text || isSkippableText(text)) return

    const rect = selection!.getRangeAt(0).getBoundingClientRect()
    const x = rect.left + window.scrollX
    const y = rect.bottom + window.scrollY + 6
    bubble = renderSelectionBubble(x, y)
    bubble.showButton(async () => {
      const current = bubble! // the instance this click belongs to
      current.showText('…')
      let translated: string | null = null
      let offline = false
      try {
        const response: WorkerResponses['translateSegments'] = await browser.runtime.sendMessage({
          type: 'translateSegments',
          segments: [{ id: 1, text }],
        })
        translated = response.results[0]?.translated ?? null
        offline = response.providerDown
      } catch (err) {
        console.debug('[llmt] selection translate failed', err)
      }
      if (!current.host.isConnected) return // dismissed or replaced while in flight
      current.showText(
        translated ?? (offline ? 'Ollama offline — is `ollama serve` running?' : 'Translation failed'),
      )
    })
  })

  document.addEventListener('mousedown', (event) => {
    if (bubble && !bubble.host.contains(event.target as Node)) {
      bubble.dismiss()
      bubble = undefined
    }
  })

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      bubble?.dismiss()
      bubble = undefined
    }
  })
}
