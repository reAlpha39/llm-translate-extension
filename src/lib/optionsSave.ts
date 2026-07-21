import { needsPermission, normalizeEndpoint, originPattern } from '@/lib/endpoint'
import { validatePromptTemplate } from '@/lib/prompt'
import { saveSettings } from '@/lib/settings'

/**
 * Parse the raw extra-params textarea into a request-body object.
 * Empty/whitespace → {}. Throws on invalid JSON or anything that isn't a
 * plain object (arrays, primitives, null), so the caller can reject it.
 */
export function parseExtraParams(text: string): Record<string, unknown> {
  const trimmed = text.trim()
  if (!trimmed) return {}
  const parsed: unknown = JSON.parse(trimmed) // throws on invalid JSON
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('extra parameters must be a JSON object')
  }
  return parsed as Record<string, unknown>
}

export const MAX_PROMPT_TEMPLATE_CHARS = 8000
export const MAX_EXTRA_PARAMS_CHARS = 4000

export interface OptionsForm {
  endpoint: string
  apiKey: string
  model: string | null
  targetLang: string
  sourceLang: string
  maxSegments: number
  maxChars: number
  promptTemplate: string
  extraParams: string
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
  const extraParams = form.extraParams.trim()
  if (extraParams.length > MAX_EXTRA_PARAMS_CHARS) {
    return { ok: false, error: `Extra parameters must be under ${MAX_EXTRA_PARAMS_CHARS} characters` }
  }
  let parsedExtra: Record<string, unknown>
  try {
    parsedExtra = parseExtraParams(extraParams)
  } catch {
    return { ok: false, error: 'Extra parameters must be a JSON object, e.g. {"reasoning_effort":"low"}' }
  }
  const managed = ['model', 'messages', 'stream'].filter((k) => k in parsedExtra)
  if (managed.length) {
    return { ok: false, error: `Remove managed key(s) from extra parameters: ${managed.join(', ')}` }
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
    extraParams,
  })
  if (needsPermission(endpoint) && !(await hasPermission(originPattern(endpoint)))) {
    return { ok: true, needsGrant: true, pattern: originPattern(endpoint) }
  }
  return { ok: true, needsGrant: false }
}
