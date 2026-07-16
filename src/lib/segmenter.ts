export const SKIP_SELECTOR =
  'script,style,code,pre,noscript,svg,textarea,input,[contenteditable]:not([contenteditable="false"]),[translate="no"],.notranslate'

// <br> is intentionally NOT inline: it marks a line break, so it splits a block into
// one segment per line (see isInlineNode / findBlocks). Encoding <br> as an empty
// [[n]][[/n]] token pair was fragile — models drop a token wrapping nothing (esp. a
// trailing one), failing validation and skipping the whole block. Splitting on it
// yields token-free line segments instead.
const INLINE_TAGS = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'del', 'em', 'font', 'i', 'ins', 'kbd',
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

// A computed font-size of 0 means the text is a hidden image-replacement placeholder:
// the visible glyphs come from a background-image, the text node itself never paints.
// Translating it wastes LLM calls and produces text that shows in the DOM but not on
// screen. Unknown/NaN (detached node, no defaultView) → treated as renderable, so we
// never drop content on doubt. Deliberately NOT extended to display:none / visibility /
// opacity: those toggle, and the scheduler does not re-collect on style change.
function cannotRenderText(el: Element): boolean {
  const view = el.ownerDocument.defaultView
  if (!view) return false
  return parseFloat(view.getComputedStyle(el).fontSize) === 0
}

// An element the segmenter must not fold into a translatable inline run:
// statically skipped (SKIP_SELECTOR) or non-rendering (font-size:0). Used only
// at the run-membership gates (isInlineOnly / isInlineNode) — callers treat it
// as a run boundary, not as a signal to skip the element's subtree.
function isSkippedElement(el: Element): boolean {
  return el.matches(SKIP_SELECTOR) || cannotRenderText(el)
}

function isInlineOnly(el: Element): boolean {
  return Array.from(el.childNodes).every((n) => {
    if (n.nodeType === Node.TEXT_NODE || n.nodeType === Node.COMMENT_NODE) return true
    if (n.nodeType !== Node.ELEMENT_NODE) return false
    const child = n as Element
    if (isSkippedElement(child)) return false
    return INLINE_TAGS.has(child.tagName.toLowerCase()) && isInlineOnly(child)
  })
}

function isInlineNode(node: Node): boolean {
  if (node.nodeType === Node.TEXT_NODE) return true
  if (node.nodeType !== Node.ELEMENT_NODE) return false
  const el = node as Element
  const tag = el.tagName.toLowerCase()
  if (tag === 'br') return false // a line break: separates loose segments
  if (isSkippedElement(el)) return false
  return INLINE_TAGS.has(tag) && isInlineOnly(el)
}

// Turn a run of consecutive inline-level siblings into a translatable block.
// A single inline-only element is used as-is; loose text (or a mix) is wrapped
// in a synthetic <span data-llmt-wrap> spliced into the DOM so the applier has an
// element to replaceChildren on. Whitespace/symbol-only runs are left untouched.
function materializeRun(run: Node[], parent: Element): Element | null {
  if (run.length === 0) return null
  const text = run.map((n) => n.textContent ?? '').join('')
  if (isSkippableText(text)) return null
  if (run.length === 1 && run[0].nodeType === Node.ELEMENT_NODE) {
    const only = run[0] as Element
    if (isInlineOnly(only)) return only // real inline element or an existing wrapper
  }
  const doc = parent.ownerDocument
  const span = doc.createElement('span')
  span.setAttribute('data-llmt-wrap', '')
  parent.insertBefore(span, run[0])
  span.append(...run)
  return span
}

export function findBlocks(root: Element): Element[] {
  const blocks: Element[] = []
  const visit = (el: Element): void => {
    if (el.matches(SKIP_SELECTOR)) return
    if (isInlineOnly(el)) {
      if (!isSkippableText(el.textContent ?? '') && !cannotRenderText(el)) blocks.push(el)
      return // never descend into an accepted block
    }
    // Mixed content: gather runs of loose inline siblings (split on <br> and on
    // block-level / skipped children), and recurse into real block children.
    let run: Node[] = []
    const flush = (): void => {
      const block = materializeRun(run, el)
      if (block) blocks.push(block)
      run = []
    }
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === Node.COMMENT_NODE) continue
      if (isInlineNode(node)) {
        run.push(node)
        continue
      }
      flush() // boundary: <br>, a skipped element, or a block child
      if (node.nodeType === Node.ELEMENT_NODE && !(node as Element).matches(SKIP_SELECTOR)) {
        visit(node as Element)
      }
    }
    flush()
  }
  visit(root)
  return blocks
}
