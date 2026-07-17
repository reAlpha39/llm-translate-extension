import { PENDING_ATTR } from '@/lib/marks'

const TOAST_ID = 'llmt-toast'

// The loading shimmer is intentionally disabled: on infinite, fast-churning surfaces
// (YouTube live chat) it produced perpetual visual noise. Blocks now translate silently
// and swap in when ready. markPending still stamps PENDING_ATTR because the scheduler's
// mutation observer uses it to skip re-collecting in-flight blocks — it just no longer
// paints anything.
export function markPending(el: Element): void {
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
