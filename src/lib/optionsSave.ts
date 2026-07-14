import { needsPermission, normalizeEndpoint, originPattern } from '@/lib/endpoint'
import { saveSettings } from '@/lib/settings'

export const MAX_CUSTOM_PROMPT_CHARS = 2000

export interface OptionsForm {
  endpoint: string
  apiKey: string
  model: string | null
  targetLang: string
  maxSegments: number
  maxChars: number
  customPrompt: string
}

export async function saveOptions(
  form: OptionsForm,
  requestPermission: (pattern: string) => Promise<boolean>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const endpoint = normalizeEndpoint(form.endpoint)
  if (!endpoint) {
    return { ok: false, error: 'Endpoint must be a valid http(s) URL, e.g. http://localhost:11434' }
  }
  if (needsPermission(endpoint)) {
    const granted = await requestPermission(originPattern(endpoint))
    if (!granted) {
      return {
        ok: false,
        error: `Permission for ${originPattern(endpoint)} was declined — settings not saved. ` +
          'Custom endpoints need a one-time host permission.',
      }
    }
  }
  await saveSettings({
    endpoint,
    apiKey: form.apiKey.trim(),
    model: form.model,
    targetLang: form.targetLang.trim() || 'en',
    maxSegments: form.maxSegments,
    maxChars: form.maxChars,
    customPrompt: form.customPrompt.trim().slice(0, MAX_CUSTOM_PROMPT_CHARS),
  })
  return { ok: true }
}
