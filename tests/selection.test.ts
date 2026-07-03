import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderSelectionBubble } from '../src/entrypoints/content/selection'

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
