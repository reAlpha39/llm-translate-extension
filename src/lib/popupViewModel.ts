import type { PageStatus, PingResult } from './messages'
import { DEFAULT_ENDPOINT, type Settings } from './settings'

export type PopupView =
  | { kind: 'ollama-down'; guidance: string[] }
  | { kind: 'no-model' }
  | { kind: 'model-missing'; pullCommand: string }
  | { kind: 'ready'; state: PageStatus['state']; countsLine: string; canRevert: boolean }

const IDLE: PageStatus = { state: 'idle', translated: 0, skipped: 0, pending: 0 }

export function popupViewModel(ping: PingResult, settings: Settings, status: PageStatus | null): PopupView {
  if (!ping.ok) {
    const guidance = [
      'Start Ollama: run `ollama serve` in a terminal.',
      'No Ollama yet? Install it: https://ollama.com/download',
    ]
    if (ping.status === 403) {
      guidance.push(
        'Got 403? Allow the extension origin: set OLLAMA_ORIGINS=chrome-extension://* before starting Ollama.',
      )
    }
    if (new URL(settings.endpoint).origin !== new URL(DEFAULT_ENDPOINT).origin) {
      guidance.push(
        `Remote endpoint ${settings.endpoint}: the server must bind the network interface (OLLAMA_HOST=0.0.0.0) ` +
          'and allow the extension origin (OLLAMA_ORIGINS).',
      )
    }
    return { kind: 'ollama-down', guidance }
  }
  if (settings.model === null) return { kind: 'no-model' }
  if (!ping.modelInstalled) return { kind: 'model-missing', pullCommand: `ollama pull ${settings.model}` }

  const s = status ?? IDLE
  const countsLine = s.state === 'idle' ? '' : `${s.translated} translated, ${s.skipped} skipped`
  return { kind: 'ready', state: s.state, countsLine, canRevert: s.state !== 'idle' }
}
