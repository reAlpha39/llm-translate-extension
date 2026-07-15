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
  it('builds system + user messages with target language and segment array', () => {
    const [sys, user] = buildMessages(['Hello [[1]]world[[/1]]', 'Bye'], 'es')
    expect(sys.role).toBe('system')
    expect(sys.content).toContain('Spanish')
    expect(sys.content).toContain('[[')
    expect(sys.content.toLowerCase()).toContain('json')
    expect(user.role).toBe('user')
    expect(JSON.parse(user.content)).toEqual(['Hello [[1]]world[[/1]]', 'Bye'])
  })

  it('adds a corrective note when retrying', () => {
    const [sys] = buildMessages(['x'], 'es', true)
    expect(sys.content).toContain('previous answer was invalid')
    expect(buildMessages(['x'], 'es')[0].content).not.toContain('previous answer was invalid')
  })

  it('prepends a custom prompt before the JSON array in the user message', () => {
    const [sys, user] = buildMessages(['Hi'], 'es', false, 'Formal tone.')
    expect(user.content).toBe('Formal tone.\n\n["Hi"]')
    expect(sys.content).toBe(buildMessages(['Hi'], 'es')[0].content) // system prompt untouched
  })

  it('trims the custom prompt and ignores empty or whitespace-only values', () => {
    expect(buildMessages(['Hi'], 'es', false, '  Formal tone.  ')[1].content).toBe('Formal tone.\n\n["Hi"]')
    expect(buildMessages(['Hi'], 'es', false, '')[1]).toEqual(buildMessages(['Hi'], 'es')[1])
    expect(buildMessages(['Hi'], 'es', false, '   ')[1]).toEqual(buildMessages(['Hi'], 'es')[1])
  })

  it('keeps the custom prompt on corrective retries', () => {
    const [sys, user] = buildMessages(['x'], 'es', true, 'Formal tone.')
    expect(sys.content).toContain('previous answer was invalid')
    expect(user.content).toBe('Formal tone.\n\n["x"]')
  })

  it('pins direction when sourceLang is set', () => {
    const [sys] = buildMessages(['Hi'], 'en', false, '', 'ja')
    expect(sys.content).toContain('Translate each input string from Japanese into English.')
    expect(sys.content).toContain('Every output string must be in English — never reply in Japanese.')
    expect(sys.content).not.toContain('Auto-detect')
  })

  it('keeps auto-detect wording when sourceLang is empty, whitespace, or omitted', () => {
    expect(buildMessages(['Hi'], 'en')[0].content).toContain(
      'Auto-detect the source language and translate each input string into English.',
    )
    expect(buildMessages(['Hi'], 'en', false, '', '')[0]).toEqual(buildMessages(['Hi'], 'en')[0])
    expect(buildMessages(['Hi'], 'en', false, '', '   ')[0]).toEqual(buildMessages(['Hi'], 'en')[0])
  })

  it('keeps the JSON contract, token rules, corrective note, and custom prompt with sourceLang set', () => {
    const [sys, user] = buildMessages(['x'], 'en', true, 'Formal tone.', 'ja')
    expect(sys.content.toLowerCase()).toContain('json')
    expect(sys.content).toContain('[[')
    expect(sys.content).toContain('previous answer was invalid')
    expect(user.content).toBe('Formal tone.\n\n["x"]')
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
