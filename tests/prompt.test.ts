import { describe, expect, it } from 'vitest'
import {
  buildMessages,
  DEFAULT_PROMPT_TEMPLATE,
  languageName,
  parseResponse,
  renderPrompt,
  validatePromptTemplate,
} from '../src/lib/prompt'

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
