import { describe, expect, it } from 'vitest'
import { needsPermission, normalizeEndpoint, originPattern } from '../src/lib/endpoint'

describe('normalizeEndpoint', () => {
  it('accepts http/https and strips trailing slashes', () => {
    expect(normalizeEndpoint('http://localhost:11434/')).toBe('http://localhost:11434')
    expect(normalizeEndpoint('  https://ollama.lan:11434  ')).toBe('https://ollama.lan:11434')
  })
  it('auto-prepends http:// when no scheme is given', () => {
    expect(normalizeEndpoint('100.64.118.182:1234')).toBe('http://100.64.118.182:1234')
    expect(normalizeEndpoint('localhost:11434')).toBe('http://localhost:11434')
  })
  it('strips a trailing /v1 so the transport suffix never doubles', () => {
    expect(normalizeEndpoint('http://host:1234/v1')).toBe('http://host:1234')
    expect(normalizeEndpoint('http://host:1234/v1/')).toBe('http://host:1234')
    expect(normalizeEndpoint('192.168.1.2:1234/v1')).toBe('http://192.168.1.2:1234')
  })
  it.each(['', 'not a url', 'ftp://x', 'nope'])('rejects %j', (input) => {
    expect(normalizeEndpoint(input)).toBeNull()
  })
})

describe('originPattern', () => {
  it('builds an origin match pattern', () => {
    expect(originPattern('http://192.168.1.2:11434')).toBe('http://192.168.1.2:11434/*')
  })
})

describe('needsPermission', () => {
  it('default localhost endpoint needs none', () => {
    expect(needsPermission('http://localhost:11434')).toBe(false)
  })
  it('any other origin needs a grant', () => {
    expect(needsPermission('http://192.168.1.2:11434')).toBe(true)
    expect(needsPermission('http://localhost:9999')).toBe(true)
  })
})
