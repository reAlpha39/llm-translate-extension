import { describe, expect, it } from 'vitest'
import { languageDisplayName } from '../src/lib/languageName'

describe('languageDisplayName', () => {
  it('resolves BCP-47 codes to display names', () => {
    expect(languageDisplayName('es')).toBe('Spanish')
    expect(languageDisplayName('fr')).toBe('French')
  })

  it('falls back to the raw code for invalid or empty tags', () => {
    expect(languageDisplayName('not a tag')).toBe('not a tag')
    expect(languageDisplayName('')).toBe('')
  })
})
