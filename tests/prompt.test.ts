import { describe, expect, it } from 'vitest'
import {
  buildMessages,
  CONTEXT_PROMPT_TEMPLATE,
  DEFAULT_PROMPT_TEMPLATE,
  languageName,
  parseResponse,
  renderPrompt,
  validatePromptTemplate,
} from '../src/lib/prompt'

const CONTEXT_CUE =
  'The background above is context only. Do not translate it or include it in the output.'

describe('languageName', () => {
  it('maps codes to English names', () => {
    expect(languageName('es')).toBe('Spanish')
    expect(languageName('zh')).toBe('Chinese')
  })
  it('falls back to the code for unknown input', () => {
    expect(languageName('zz-weird')).toBe('zz-weird')
  })
  it('resolves region-qualified codes to full names', () => {
    expect(languageName('ja-JP')).toBe('Japanese (Japan)')
  })
})

describe('renderPrompt', () => {
  const base = { targetLang: 'es', sourceLang: '', texts: [] as string[], corrective: false }

  it('substitutes {{targetLang}} with the language name', () => {
    expect(renderPrompt('into {{targetLang}}', base)).toBe('into Spanish')
  })
  it('substitutes {{texts}} with the JSON payload', () => {
    expect(renderPrompt('{{texts}}', { ...base, texts: ['a', 'b'] })).toBe('["a","b"]')
  })
  it('substitutes {{sourceLang}} with the language name when set', () => {
    expect(renderPrompt('from {{sourceLang}}', { ...base, sourceLang: 'ja' })).toBe('from Japanese')
  })
  it('renders {{sourceLang}} as "the source language" when blank or whitespace', () => {
    expect(renderPrompt('from {{sourceLang}}', { ...base, sourceLang: '   ' })).toBe(
      'from the source language',
    )
  })
  it('appends the corrective retry note only when corrective', () => {
    expect(renderPrompt('x', { ...base, corrective: true })).toContain('previous answer was invalid')
    expect(renderPrompt('x', base)).not.toContain('previous answer was invalid')
  })
  it('substitutes {{texts}} last, so a token inside the payload stays literal', () => {
    expect(renderPrompt('{{targetLang}} {{texts}}', { ...base, texts: ['{{targetLang}}'] })).toBe(
      'Spanish ["{{targetLang}}"]',
    )
  })
})

describe('renderPrompt {{context}} (Hy-MT2 Structured Data 2)', () => {
  const base = { targetLang: 'es', sourceLang: '', texts: [] as string[], corrective: false }

  it('renders {{context}} as empty when context is absent or whitespace', () => {
    expect(renderPrompt('{{context}}X', base)).toBe('X')
    expect(renderPrompt('{{context}}X', { ...base, context: '   ' })).toBe('X')
  })

  it('renders a native [Background Information] block with a reference-only cue', () => {
    expect(renderPrompt('{{context}}### Task', { ...base, context: 'A: hi\nB: yo' })).toBe(
      `[Background Information]\nA: hi\nB: yo\n\n${CONTEXT_CUE}\n\n### Task`,
    )
  })

  it('ignores context when the template has no {{context}} token', () => {
    expect(renderPrompt('into {{targetLang}}', { ...base, context: 'unused' })).toBe('into Spanish')
  })

  it('still substitutes {{texts}} last relative to the context block', () => {
    expect(renderPrompt('{{context}}{{texts}}', { ...base, texts: ['x'], context: 'c' })).toBe(
      `[Background Information]\nc\n\n${CONTEXT_CUE}\n\n["x"]`,
    )
  })
})

describe('CONTEXT_PROMPT_TEMPLATE (SD2 A/B candidate)', () => {
  it('is the default template with a leading {{context}} token', () => {
    expect(CONTEXT_PROMPT_TEMPLATE).toBe(`{{context}}${DEFAULT_PROMPT_TEMPLATE}`)
  })

  it('passes template validation', () => {
    expect(validatePromptTemplate(CONTEXT_PROMPT_TEMPLATE)).toEqual({ ok: true })
  })

  it('renders identically to the default when no context is supplied', () => {
    const withDefault = buildMessages(['Hi [[1]]there[[/1]]'], 'es', DEFAULT_PROMPT_TEMPLATE)[0].content
    const withContext = buildMessages(['Hi [[1]]there[[/1]]'], 'es', CONTEXT_PROMPT_TEMPLATE)[0].content
    expect(withContext).toBe(withDefault)
  })

  it('injects the background block ahead of ### Task when context is provided', () => {
    const [msg] = buildMessages(['Hi'], 'en', CONTEXT_PROMPT_TEMPLATE, false, 'ja', 'prev turn: おはよう')
    expect(msg.content.startsWith('[Background Information]\nprev turn: おはよう')).toBe(true)
    expect(msg.content.indexOf('[Background Information]')).toBeLessThan(msg.content.indexOf('### Task'))
    expect(msg.content).toContain('Translate from Japanese into English.')
  })
})

describe('validatePromptTemplate', () => {
  it('accepts the shipped default', () => {
    expect(validatePromptTemplate(DEFAULT_PROMPT_TEMPLATE)).toEqual({ ok: true })
  })
  it('rejects an empty or whitespace-only template', () => {
    expect(validatePromptTemplate('   ')).toEqual({ ok: false, error: 'Prompt template cannot be empty.' })
  })
  it('rejects a template missing {{texts}}', () => {
    const r = validatePromptTemplate('into {{targetLang}}')
    expect(r.ok).toBe(false)
    expect((r as { error: string }).error).toContain('{{texts}}')
  })
  it('rejects a template missing {{targetLang}}', () => {
    const r = validatePromptTemplate('data {{texts}}')
    expect(r.ok).toBe(false)
    expect((r as { error: string }).error).toContain('{{targetLang}}')
  })
})

describe('buildMessages', () => {
  it('emits a single user message with no system prompt (Hy-MT2 single-turn style)', () => {
    const msgs = buildMessages(['Hello [[1]]world[[/1]]', 'Bye'], 'es', DEFAULT_PROMPT_TEMPLATE)
    expect(msgs).toHaveLength(1)
    expect(msgs[0].role).toBe('user')
    expect(msgs.some((m) => m.role === 'system')).toBe(false)
  })

  it('renders the default template with the payload in the ### Source Data section', () => {
    const [msg] = buildMessages(['Hello [[1]]world[[/1]]', 'Bye'], 'es', DEFAULT_PROMPT_TEMPLATE)
    expect(msg.content).toContain('### Task')
    expect(msg.content).toContain('### Strict Rules')
    expect(msg.content).toContain('**Output Format:**')
    expect(msg.content).toContain('**Delimiter Preservation:**')
    expect(msg.content).toContain('**Selective Translation:**')
    expect(msg.content).toContain('Spanish')
    const marker = '### Source Data\n'
    const idx = msg.content.indexOf(marker)
    expect(idx).toBeGreaterThan(-1)
    expect(JSON.parse(msg.content.slice(idx + marker.length))).toEqual([
      'Hello [[1]]world[[/1]]',
      'Bye',
    ])
  })

  it('pins direction when sourceLang is set', () => {
    const [msg] = buildMessages(['Hi'], 'en', DEFAULT_PROMPT_TEMPLATE, false, 'ja')
    expect(msg.content).toContain('Translate from Japanese into English.')
  })

  it('uses auto-detect wording when sourceLang is empty', () => {
    const [msg] = buildMessages(['Hi'], 'en', DEFAULT_PROMPT_TEMPLATE)
    expect(msg.content).toContain('Translate from the source language into English.')
  })

  it('adds the corrective retry note on retry', () => {
    expect(buildMessages(['x'], 'es', DEFAULT_PROMPT_TEMPLATE, true)[0].content).toContain(
      'previous answer was invalid',
    )
  })

  it('renders a fully custom template verbatim with tokens filled', () => {
    const [msg] = buildMessages(['hi'], 'es', 'TONE=formal into {{targetLang}}\n{{texts}}')
    expect(msg.content).toBe('TONE=formal into Spanish\n["hi"]')
  })
})

describe('parseResponse', () => {
  it('accepts a bare JSON array of matching length', () => {
    expect(parseResponse('["a","b"]', 2)).toEqual(['a', 'b'])
  })
  it('accepts a single-key object wrapping the array', () => {
    expect(parseResponse('{"translations":["a","b"]}', 2)).toEqual(['a', 'b'])
  })
  it('rejects malformed JSON', () => {
    expect(parseResponse('not json', 1)).toBeNull()
  })
  it('rejects length mismatch', () => {
    expect(parseResponse('["a"]', 2)).toBeNull()
  })
  it('rejects non-string elements', () => {
    expect(parseResponse('["a", 42]', 2)).toBeNull()
  })
  it('rejects empty-string results (gate 3)', () => {
    expect(parseResponse('["a", ""]', 2)).toBeNull()
  })
  it('rejects objects with multiple keys', () => {
    expect(parseResponse('{"a":["x"],"b":["y"]}', 1)).toBeNull()
  })
})

describe('parseResponse quote-drop salvage (1.8b single-string malform)', () => {
  it('recovers a single string whose closing quote was dropped', () => {
    expect(parseResponse('["log in again.]', 1)).toEqual(['log in again.'])
  })
  it('recovers even with trailing whitespace before the bracket', () => {
    expect(parseResponse('["Save changes  ]', 1)).toEqual(['Save changes'])
  })
  it('leaves well-formed single arrays untouched', () => {
    expect(parseResponse('["Save"]', 1)).toEqual(['Save'])
  })
  it('never salvages when more than one string is expected', () => {
    expect(parseResponse('["a.]', 2)).toBeNull()
  })
  it('does not salvage empty content', () => {
    expect(parseResponse('["]', 1)).toBeNull()
  })
  it('does not salvage non-array garbage', () => {
    expect(parseResponse('I cannot do that.', 1)).toBeNull()
    expect(parseResponse('log in again.', 1)).toBeNull()
  })
})
