export const SKIP_SELECTOR =
  'script,style,code,pre,noscript,svg,textarea,input,[contenteditable]:not([contenteditable="false"]),[translate="no"],.notranslate'

const INLINE_TAGS = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'del', 'em', 'i', 'ins', 'kbd',
  'mark', 'q', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'wbr',
])

const NUMBERS_SYMBOLS_ONLY_RE = /^[\d\s\p{P}\p{S}]+$/u
const BARE_URL_RE = /^(https?:\/\/|www\.)\S+$/iu

export function isSkippableText(text: string): boolean {
  const t = text.trim()
  if (!t) return true
  if (NUMBERS_SYMBOLS_ONLY_RE.test(t)) return true
  if (BARE_URL_RE.test(t)) return true
  return false
}

function isInlineOnly(el: Element): boolean {
  return Array.from(el.childNodes).every((n) => {
    if (n.nodeType === Node.TEXT_NODE || n.nodeType === Node.COMMENT_NODE) return true
    if (n.nodeType !== Node.ELEMENT_NODE) return false
    const child = n as Element
    if (child.matches(SKIP_SELECTOR)) return false
    return INLINE_TAGS.has(child.tagName.toLowerCase()) && isInlineOnly(child)
  })
}

export function findBlocks(root: Element): Element[] {
  const blocks: Element[] = []
  const visit = (el: Element): void => {
    if (el.matches(SKIP_SELECTOR)) return
    if (isInlineOnly(el) && el !== root) {
      if (!isSkippableText(el.textContent ?? '')) blocks.push(el)
      return // never descend into an accepted block
    }
    for (const child of el.children) visit(child)
  }
  visit(root)
  return blocks
}
