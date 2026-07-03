import { DEFAULT_ENDPOINT } from './settings'

export function normalizeEndpoint(input: string): string | null {
  const trimmed = input.trim().replace(/\/+$/, '')
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  return trimmed
}

export function originPattern(endpoint: string): string {
  return `${new URL(endpoint).origin}/*`
}

export function needsPermission(endpoint: string): boolean {
  return new URL(endpoint).origin !== new URL(DEFAULT_ENDPOINT).origin
}
