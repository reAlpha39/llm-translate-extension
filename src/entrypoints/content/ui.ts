import { DONE_ATTR, DONE_VALUE, PENDING_ATTR } from '@/lib/marks'

const STYLE_ID = 'llmt-style'
const TOAST_ID = 'llmt-toast'

export function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `
    [${PENDING_ATTR}]:not([${DONE_ATTR}="${DONE_VALUE}"]) {
      opacity: 0.55;
      animation: llmt-pulse 1.2s ease-in-out infinite alternate;
    }
    @keyframes llmt-pulse { from { opacity: 0.55; } to { opacity: 0.85; } }
  `
  document.head.append(style)
}

export function markPending(el: Element): void {
  ensureStyles()
  el.setAttribute(PENDING_ATTR, '')
}

export function clearPending(el: Element): void {
  el.removeAttribute(PENDING_ATTR)
}

export function showOfflineToast(onRetry: () => void): void {
  hideOfflineToast()
  const host = document.createElement('div')
  host.id = TOAST_ID
  const shadow = host.attachShadow({ mode: 'open' })
  const wrap = document.createElement('div')
  wrap.setAttribute(
    'style',
    'position:fixed;bottom:16px;right:16px;z-index:2147483647;background:#1f2937;color:#f9fafb;' +
      'padding:10px 14px;border-radius:8px;font:13px/1.4 system-ui;display:flex;gap:10px;align-items:center;' +
      'box-shadow:0 4px 12px rgba(0,0,0,.35)',
  )
  wrap.append('Translation paused — LLM server offline')
  const button = document.createElement('button')
  button.textContent = 'Retry'
  button.setAttribute(
    'style',
    'background:#3b82f6;color:white;border:0;border-radius:6px;padding:4px 10px;cursor:pointer;font:inherit',
  )
  button.addEventListener('click', () => {
    hideOfflineToast()
    onRetry()
  })
  wrap.append(button)
  shadow.append(wrap)
  document.documentElement.append(host)
}

export function hideOfflineToast(): void {
  document.getElementById(TOAST_ID)?.remove()
}
