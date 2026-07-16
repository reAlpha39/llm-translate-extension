export interface ChatMessage {
  role: 'system' | 'user'
  content: string
}

export function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(code) ?? code
  } catch {
    return code
  }
}

// Hy-MT2 is trained to follow the whole instruction + source text in ONE prompt turn
// (### Task / ### Strict Rules / ### Source Data), NOT a system+user split — see the
// Hy-MT2 tech report arXiv:2605.22064v2. buildMessages renders a user-editable template
// (DEFAULT_PROMPT_TEMPLATE below) and emits a single user message.
const CORRECTIVE_NOTE =
  'Your previous answer was invalid. Reply with exactly one translated string per input string,' +
  ' in the same order, preserving every [[n]] and [[/n]] token exactly as given, with no additions.'

export const DEFAULT_PROMPT_TEMPLATE = `### Task
Translate the user-facing text in the following JSON array into {{targetLang}}.

### Strict Rules
1. **Output Format:** Reply with ONLY a JSON array of the translated strings — same length, same order as the input. Do not add keys, wrap the array in an object, or write any explanation.
2. **Delimiter Preservation:** Strings may contain placeholder tokens such as [[1]] and [[/1]]. You MUST retain every token exactly as written, in the same position, wrapping the corresponding translated words. Never translate, escape, drop, reorder, or invent tokens.
3. **Selective Translation:** Translate ONLY the natural-language text. Leave URLs, code, and placeholder tokens unchanged.
4. **Language:** Translate from {{sourceLang}} into {{targetLang}}. Every output string must be in {{targetLang}}, and never mix languages within a string.

### Source Data
{{texts}}`

// Hy-MT2 "Structured Data 2" template (Table 1): prior conversation turns / page context are
// fed as a [Background Information] block ahead of the task — the native way the model was
// trained to use context. CONTEXT_PROMPT_TEMPLATE is DEFAULT_PROMPT_TEMPLATE with a leading
// {{context}} token; with empty context it renders byte-identical to the default.
export const CONTEXT_PROMPT_TEMPLATE = `{{context}}${DEFAULT_PROMPT_TEMPLATE}`

// The cue keeps the background reference-only so it never leaks into the JSON array (which
// would break the length/order contract enforced by parseResponse).
const CONTEXT_CUE =
  'The background above is context only. Do not translate it or include it in the output.'

function renderContext(context: string): string {
  const c = context.trim()
  if (!c) return ''
  return `[Background Information]\n${c}\n\n${CONTEXT_CUE}\n\n`
}

export interface RenderVars {
  targetLang: string
  sourceLang: string
  texts: string[]
  corrective: boolean
  context?: string
}

export function renderPrompt(template: string, vars: RenderVars): string {
  const src = vars.sourceLang.trim()
  const sourceName = src ? languageName(src) : 'the source language'
  // {{texts}} is substituted LAST so a token appearing inside the payload is not re-substituted.
  const content = template
    .replaceAll('{{targetLang}}', languageName(vars.targetLang))
    .replaceAll('{{sourceLang}}', sourceName)
    .replaceAll('{{context}}', renderContext(vars.context ?? ''))
    .replaceAll('{{texts}}', JSON.stringify(vars.texts))
  return vars.corrective ? `${content}\n\n### Retry\n${CORRECTIVE_NOTE}` : content
}

export function validatePromptTemplate(
  template: string,
): { ok: true } | { ok: false; error: string } {
  const t = template.trim()
  if (!t) return { ok: false, error: 'Prompt template cannot be empty.' }
  if (!t.includes('{{texts}}')) {
    return { ok: false, error: 'Prompt template must include the {{texts}} token.' }
  }
  if (!t.includes('{{targetLang}}')) {
    return { ok: false, error: 'Prompt template must include the {{targetLang}} token.' }
  }
  return { ok: true }
}

export function buildMessages(
  texts: string[],
  targetLang: string,
  template: string,
  corrective = false,
  sourceLang = '',
  context = '',
): ChatMessage[] {
  return [
    { role: 'user', content: renderPrompt(template, { targetLang, sourceLang, texts, corrective, context }) },
  ]
}

// hy-mt2-1.8b intermittently drops the closing quote on a single short string, emitting
// `["log in again.]` instead of `["log in again."]`. The translation itself is correct — only
// the JSON is malformed — so recover it by re-inserting the quote and re-parsing (real JSON
// parsing handles escapes and rejects genuinely-broken output). Narrow on purpose: single string
// only; a multi-element malform is too ambiguous to repair safely.
function salvageSingleQuoteDrop(raw: string): string[] | null {
  const s = raw.trim()
  if (!s.startsWith('["') || !s.endsWith(']') || s.endsWith('"]')) return null
  const repaired = `${s.slice(0, -1).replace(/\s*$/, '')}"]`
  try {
    const p: unknown = JSON.parse(repaired)
    if (Array.isArray(p) && p.length === 1 && typeof p[0] === 'string' && p[0].trim().length > 0) {
      return p as string[]
    }
  } catch {
    return null
  }
  return null
}

export function parseResponse(raw: string, expectedLength: number): string[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return expectedLength === 1 ? salvageSingleQuoteDrop(raw) : null
  }

  let arr: unknown = parsed
  if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const values = Object.values(parsed)
    if (values.length !== 1) return null
    arr = values[0]
  }

  if (!Array.isArray(arr) || arr.length !== expectedLength) return null
  if (!arr.every((x): x is string => typeof x === 'string' && x.trim().length > 0)) return null
  return arr
}
