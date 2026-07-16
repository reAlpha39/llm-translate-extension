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
// Hy-MT2 tech report arXiv:2605.22064v2, Table 1 ("Structured Data" template) and the
// case studies in Fig 3-5, where the source text sits inside the same prompt block.
// So we emit a single user message with the JSON payload in the ### Source Data section.
const CORRECTIVE_NOTE =
  'Your previous answer was invalid. Reply with exactly one translated string per input string,' +
  ' in the same order, preserving every [[n]] and [[/n]] token exactly as given, with no additions.'

export function buildMessages(
  texts: string[],
  targetLang: string,
  corrective = false,
  customPrompt = '',
  sourceLang = '',
): ChatMessage[] {
  const lang = languageName(targetLang)
  const src = sourceLang.trim()
  const srcName = src ? languageName(src) : ''
  const direction = src
    ? `Translate each string from ${srcName} into ${lang}. Every output string must be in ${lang} — never reply in ${srcName}, and never mix languages within a string.`
    : `Auto-detect the source language and translate each string into ${lang}. Every output string must be in ${lang}, and never mix languages within a string.`
  const custom = customPrompt.trim()
  const rules = [
    '1. **Output Format:** Reply with ONLY a JSON array of the translated strings — same length, same order as the input. Do not add keys, wrap the array in an object, or write any explanation.',
    '2. **Delimiter Preservation:** Strings may contain placeholder tokens such as [[1]] and [[/1]]. You MUST retain every token exactly as written, in the same position, wrapping the corresponding translated words. Never translate, escape, drop, reorder, or invent tokens.',
    '3. **Selective Translation:** Translate ONLY the natural-language text. Leave URLs, code, and placeholder tokens unchanged.',
    `4. **Language:** ${direction}`,
  ]
  if (custom) rules.push(`${rules.length + 1}. **Additional Instruction:** ${custom}`)
  if (corrective) rules.push(`${rules.length + 1}. **Retry:** ${CORRECTIVE_NOTE}`)
  const content =
    '### Task\n' +
    `Translate the user-facing text in the following JSON array into ${lang}.\n\n` +
    '### Strict Rules\n' +
    rules.join('\n') +
    '\n\n### Source Data\n' +
    JSON.stringify(texts)
  return [{ role: 'user', content }]
}

export function parseResponse(raw: string, expectedLength: number): string[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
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
