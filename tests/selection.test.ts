import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing'
import { initSelectionPopup, renderSelectionBubble } from '../src/entrypoints/content/selection'
import type { WorkerResponses } from '../src/lib/messages'

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('renderSelectionBubble', () => {
  it('mounts a shadow-DOM host positioned at the given point', () => {
    const bubble = renderSelectionBubble(120, 80)
    expect(document.getElementById('llmt-selection')).toBe(bubble.host)
    expect(bubble.host.shadowRoot).not.toBeNull()
    const wrap = bubble.host.shadowRoot!.querySelector('div')!
    expect(wrap.getAttribute('style')).toContain('left: 120px')
    expect(wrap.getAttribute('style')).toContain('top: 80px')
  })

  it('showButton renders a button that fires the callback', () => {
    const bubble = renderSelectionBubble(0, 0)
    const onClick = vi.fn()
    bubble.showButton(onClick)
    const button = bubble.host.shadowRoot!.querySelector('button')!
    button.click()
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('showText replaces the button with translated text via textContent', () => {
    const bubble = renderSelectionBubble(0, 0)
    bubble.showButton(() => {})
    bubble.showText('<b>hola</b>') // must render inert
    expect(bubble.host.shadowRoot!.querySelector('button')).toBeNull()
    expect(bubble.host.shadowRoot!.querySelector('b')).toBeNull()
    expect(bubble.host.shadowRoot!.textContent).toContain('<b>hola</b>')
  })

  it('dismiss removes the host; a new bubble replaces an old one', () => {
    const first = renderSelectionBubble(0, 0)
    renderSelectionBubble(10, 10)
    expect(document.body.contains(first.host)).toBe(false)
    expect(document.querySelectorAll('#llmt-selection')).toHaveLength(1)
  })
})

describe('initSelectionPopup', () => {
  beforeAll(() => {
    initSelectionPopup() // registers document-level listeners once for this block
  })

  beforeEach(() => {
    fakeBrowser.reset()
  })

  function selectParagraph(text: string): void {
    document.body.innerHTML = '<p id="plain"></p>'
    document.getElementById('plain')!.textContent = text
    const range = document.createRange()
    range.selectNodeContents(document.getElementById('plain')!)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  }

  it('shows no bubble for skippable selections', () => {
    selectParagraph('42')
    expect(document.getElementById('llmt-selection')).toBeNull()
  })

  it('shows Translation failed when the worker rejects', async () => {
    fakeBrowser.runtime.onMessage.addListener(() => Promise.reject(new Error('port closed')))
    selectParagraph('plain paragraph text')
    const host = document.getElementById('llmt-selection')!
    host.shadowRoot!.querySelector('button')!.click()
    await vi.waitFor(() => {
      expect(host.shadowRoot!.textContent).toContain('Translation failed')
    })
  })

  it('drops the in-flight result after dismissal (no throw, no bubble)', async () => {
    let resolveResponse!: (value: WorkerResponses['translateSegments']) => void
    const deferred = new Promise<WorkerResponses['translateSegments']>((resolve) => {
      resolveResponse = resolve
    })
    fakeBrowser.runtime.onMessage.addListener(() => deferred)

    selectParagraph('plain paragraph text')
    const host = document.getElementById('llmt-selection')!
    host.shadowRoot!.querySelector('button')!.click()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(document.getElementById('llmt-selection')).toBeNull()

    resolveResponse({ results: [{ id: 1, translated: 'hola' }], providerDown: false })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    expect(document.getElementById('llmt-selection')).toBeNull()
  })

  it('shows the translated text when the worker succeeds', async () => {
    fakeBrowser.runtime.onMessage.addListener(() =>
      Promise.resolve({
        results: [{ id: 1, translated: 'hola mundo' }],
        providerDown: false,
      } as WorkerResponses['translateSegments']),
    )
    selectParagraph('hello world')
    const host = document.getElementById('llmt-selection')!
    host.shadowRoot!.querySelector('button')!.click()
    await vi.waitFor(() => {
      expect(host.shadowRoot!.textContent).toContain('hola mundo')
    })
  })

  it('shows Ollama offline message when providerDown is true', async () => {
    fakeBrowser.runtime.onMessage.addListener(() =>
      Promise.resolve({
        results: [],
        providerDown: true,
      } as WorkerResponses['translateSegments']),
    )
    selectParagraph('hello world')
    const host = document.getElementById('llmt-selection')!
    host.shadowRoot!.querySelector('button')!.click()
    await vi.waitFor(() => {
      expect(host.shadowRoot!.textContent).toContain('Ollama offline — is `ollama serve` running?')
    })
  })
})
