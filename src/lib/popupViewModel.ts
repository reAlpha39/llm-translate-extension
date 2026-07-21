import type { PageStatus, PingResult } from './messages'
import { DEFAULT_ENDPOINT, type Settings } from './settings'

export type PopupView =
  | { kind: 'cannot-translate'; reason: 'tab' | 'failed'; canRetry: boolean }
  | { kind: 'provider-down'; guidance: string[] }
  | { kind: 'no-model' }
  | { kind: 'model-missing'; model: string }
  | { kind: 'ready'; state: PageStatus['state']; countsLine: string; canRevert: boolean }

const IDLE: PageStatus = { state: 'idle', translated: 0, skipped: 0, pending: 0 }

export function popupViewModel(
  ping: PingResult,
  settings: Settings,
  status: PageStatus | 'untranslatable' | null,
): PopupView {
  // Page-level and terminal: a chrome://, PDF, or store tab can't be translated
  // regardless of provider state, so this wins over provider-down.
  if (status === 'untranslatable') return { kind: 'cannot-translate', reason: 'tab', canRetry: false }

  if (!ping.ok) {
    const guidance = [
      'Start your LLM server: launch LM Studio and enable its local server, or run `ollama serve`.',
      "Then load a model and confirm the endpoint in this extension's settings.",
    ]
    if (ping.status === 401 || ping.status === 403) {
      guidance.push(
        `Server rejected the request (${ping.status}): check the API key in settings, ` +
          'or for Ollama set OLLAMA_ORIGINS=chrome-extension://* before starting it.',
      )
    }
    if (new URL(settings.endpoint).origin !== new URL(DEFAULT_ENDPOINT).origin) {
      guidance.push(
        `Remote endpoint ${settings.endpoint}: the server must listen on the network interface ` +
          '(for Ollama, OLLAMA_HOST=0.0.0.0) and allow the extension origin.',
      )
    }
    return { kind: 'provider-down', guidance }
  }
  if (settings.model === null) return { kind: 'no-model' }
  if (!ping.modelInstalled) return { kind: 'model-missing', model: settings.model }

  const s = status ?? IDLE
  // Mid-run failure: the run paused (provider died) or finished with nothing usable.
  if (s.state === 'paused') return { kind: 'cannot-translate', reason: 'failed', canRetry: true }
  if (s.state === 'done' && s.translated === 0 && s.skipped > 0) {
    return { kind: 'cannot-translate', reason: 'failed', canRetry: false }
  }

  const total = s.translated + s.skipped + s.pending
  const countsLine =
    s.state === 'idle' ? '' : `${s.translated} / ${total} translated · ${s.skipped} skipped`
  return { kind: 'ready', state: s.state, countsLine, canRevert: s.state !== 'idle' }
}
