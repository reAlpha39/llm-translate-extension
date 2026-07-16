import { needsPermission, normalizeEndpoint, originPattern } from '@/lib/endpoint'
import { validatePromptTemplate } from '@/lib/prompt'
import { saveSettings } from '@/lib/settings'

export const MAX_PROMPT_TEMPLATE_CHARS = 8000

export interface OptionsForm {
  endpoint: string
  apiKey: string
  model: string | null
  targetLang: string
  sourceLang: string
  maxSegments: number
  maxChars: number
  promptTemplate: string
}

export type SaveResult =
  | { ok: true; needsGrant: false }
  | { ok: true; needsGrant: true; pattern: string }
  | { ok: false; error: string }

/**
 * Persist settings first, then report whether the endpoint's host permission
 * is still missing. The grant is a separate, idempotent step: a permission
 * prompt cannot run safely inside the action popup — the native dialog closes
 * the popup, killing any code awaiting the result (and the save with it).
 */
export async function saveOptions(
  form: OptionsForm,
  hasPermission: (pattern: string) => Promise<boolean>,
): Promise<SaveResult> {
  const endpoint = normalizeEndpoint(form.endpoint)
  if (!endpoint) {
    return { ok: false, error: 'Endpoint must be a valid http(s) URL, e.g. http://localhost:11434' }
  }
  const promptTemplate = form.promptTemplate.trim().slice(0, MAX_PROMPT_TEMPLATE_CHARS)
  const templateCheck = validatePromptTemplate(promptTemplate)
  if (!templateCheck.ok) {
    return { ok: false, error: templateCheck.error }
  }
  await saveSettings({
    endpoint,
    apiKey: form.apiKey.trim(),
    model: form.model,
    targetLang: form.targetLang.trim() || 'en',
    sourceLang: form.sourceLang.trim(),
    maxSegments: form.maxSegments,
    maxChars: form.maxChars,
    promptTemplate,
  })
  if (needsPermission(endpoint) && !(await hasPermission(originPattern(endpoint)))) {
    return { ok: true, needsGrant: true, pattern: originPattern(endpoint) }
  }
  return { ok: true, needsGrant: false }
}
