import { DEFAULT_ENDPOINT } from './settings'

export function normalizeEndpoint(input: string): string | null {
  const raw = input.trim()
  if (!raw) return null
  // Bare host:port (no scheme) → assume http, but only when the input already looks
  // address-like (contains a `.` or `:`, e.g. host.tld or host:port). A single-label
  // word like 'nope' is not a host guess we should make; leave it to fail below.
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw)
  const looksAddressLike = /[.:]/.test(raw)
  const withScheme = hasScheme || !looksAddressLike ? raw : `http://${raw}`
  const trimmed = withScheme.replace(/\/+$/, '')
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  // Accept a pasted `.../v1` base; the transport appends `/v1/...` itself.
  return trimmed.replace(/\/v1$/, '')
}

export function originPattern(endpoint: string): string {
  return `${new URL(endpoint).origin}/*`
}

export function needsPermission(endpoint: string): boolean {
  return new URL(endpoint).origin !== new URL(DEFAULT_ENDPOINT).origin
}
