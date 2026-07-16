import { describe, expect, it } from 'vitest'
import { buildMessages, languageName, parseResponse } from '../src/lib/prompt'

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

describe('buildMessages', () => {
  it('emits a single user message with no system prompt (Hy-MT2 single-turn style)', () => {
    const msgs = buildMessages(['Hello [[1]]world[[/1]]', 'Bye'], 'es')
    expect(msgs).toHaveLength(1)
    expect(msgs[0].role).toBe('user')
    expect(msgs.some((m) => m.role === 'system')).toBe(false)
  })

  it('puts the JSON array in the ### Source Data section', () => {
    const [msg] = buildMessages(['Hello [[1]]world[[/1]]', 'Bye'], 'es')
    expect(msg.content).toContain('Spanish')
    expect(msg.content).toContain('[[')
    expect(msg.content.toLowerCase()).toContain('json')
    const marker = '### Source Data\n'
    const idx = msg.content.indexOf(marker)
    expect(idx).toBeGreaterThan(-1)
    expect(JSON.parse(msg.content.slice(idx + marker.length))).toEqual(['Hello [[1]]world[[/1]]', 'Bye'])
  })

  it('uses the Hy-MT2 instruction structure (Task / Strict Rules / Source Data)', () => {
    const [msg] = buildMessages(['Hi'], 'es')
    expect(msg.content).toContain('### Task')
    expect(msg.content).toContain('### Strict Rules')
    expect(msg.content).toContain('### Source Data')
    expect(msg.content).toContain('**Output Format:**')
    expect(msg.content).toContain('**Delimiter Preservation:**')
    expect(msg.content).toContain('**Selective Translation:**')
  })

  it('adds a corrective retry rule when retrying', () => {
    expect(buildMessages(['x'], 'es', true)[0].content).toContain('previous answer was invalid')
    expect(buildMessages(['x'], 'es')[0].content).not.toContain('previous answer was invalid')
  })

  it('folds a custom prompt into the rules as an Additional Instruction', () => {
    const [msg] = buildMessages(['Hi'], 'es', false, 'Formal tone.')
    expect(msg.content).toContain('**Additional Instruction:** Formal tone.')
    expect(msg.content).toContain('["Hi"]') // source payload still intact
  })

  it('trims the custom prompt and ignores empty or whitespace-only values', () => {
    expect(buildMessages(['Hi'], 'es', false, '  Formal tone.  ')[0].content).toContain(
      '**Additional Instruction:** Formal tone.',
    )
    expect(buildMessages(['Hi'], 'es', false, '')[0]).toEqual(buildMessages(['Hi'], 'es')[0])
    expect(buildMessages(['Hi'], 'es', false, '   ')[0]).toEqual(buildMessages(['Hi'], 'es')[0])
  })

  it('keeps both the custom prompt and corrective rule on retries', () => {
    const [msg] = buildMessages(['x'], 'es', true, 'Formal tone.')
    expect(msg.content).toContain('**Additional Instruction:** Formal tone.')
    expect(msg.content).toContain('previous answer was invalid')
  })

  it('pins direction when sourceLang is set', () => {
    const [msg] = buildMessages(['Hi'], 'en', false, '', 'ja')
    expect(msg.content).toContain('Translate each string from Japanese into English.')
    expect(msg.content).toContain('Every output string must be in English — never reply in Japanese')
    expect(msg.content).toContain('never mix languages within a string')
    expect(msg.content).not.toContain('Auto-detect')
  })

  it('keeps auto-detect wording when sourceLang is empty, whitespace, or omitted', () => {
    expect(buildMessages(['Hi'], 'en')[0].content).toContain(
      'Auto-detect the source language and translate each string into English.',
    )
    expect(buildMessages(['Hi'], 'en', false, '', '')[0]).toEqual(buildMessages(['Hi'], 'en')[0])
    expect(buildMessages(['Hi'], 'en', false, '', '   ')[0]).toEqual(buildMessages(['Hi'], 'en')[0])
  })

  it('keeps the JSON contract, token rules, corrective, and custom prompt with sourceLang set', () => {
    const [msg] = buildMessages(['x'], 'en', true, 'Formal tone.', 'ja')
    expect(msg.content.toLowerCase()).toContain('json')
    expect(msg.content).toContain('[[')
    expect(msg.content).toContain('previous answer was invalid')
    expect(msg.content).toContain('**Additional Instruction:** Formal tone.')
    expect(msg.content).toContain('["x"]')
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
