/** Human-readable language name for a BCP-47 code; falls back to the raw code. */
export function languageDisplayName(code: string): string {
  try {
    return new Intl.DisplayNames(undefined, { type: 'language' }).of(code) ?? code
  } catch {
    return code
  }
}
