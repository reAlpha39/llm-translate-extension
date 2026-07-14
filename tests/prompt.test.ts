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
