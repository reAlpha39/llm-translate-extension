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

const CORRECTIVE_NOTE =
  ' Your previous answer was invalid. Reply with exactly one translated string per input string,' +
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
    ? `Translate each input string from ${srcName} into ${lang}. Every output string must be in ${lang} — never reply in ${srcName}.`
    : `Auto-detect the source language and translate each input string into ${lang}.`
  const system =
    `You are a translation engine. ${direction} ` +
    'The input is a JSON array of strings. Reply with ONLY a JSON array of the translated strings, same length, same order. ' +
    'Strings may contain placeholder tokens like [[1]] and [[/1]] that mark formatting. ' +
    'Keep every token exactly as written, wrapping the corresponding translated words. Never translate, drop, or invent tokens. ' +
    'Do not explain. Do not add keys or wrap the array in an object.' +
    (corrective ? CORRECTIVE_NOTE : '')
  const custom = customPrompt.trim()
  const payload = JSON.stringify(texts)
  return [
    { role: 'system', content: system },
    { role: 'user', content: custom ? `${custom}\n\n${payload}` : payload },
  ]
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
