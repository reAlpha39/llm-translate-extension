export const SKIP_SELECTOR =
  'script,style,code,pre,noscript,svg,textarea,input,[contenteditable]:not([contenteditable="false"]),[translate="no"],.notranslate'

// Attributes carrying user-visible copy: tooltips (title), input hints (placeholder),
// image fallbacks (alt). Fixed order so a multi-attribute element yields a stable
// record sequence regardless of DOM attribute order.
const TRANSLATABLE_ATTRS = ['title', 'placeholder', 'alt'] as const
const ATTR_SELECTOR = TRANSLATABLE_ATTRS.map((a) => `[${a}]`).join(',')

// Deliberately NOT SKIP_SELECTOR: that list carries input/textarea because their *value*
// is user data, and [contenteditable] for the same reason — but `placeholder` on those
// elements is static UI copy that must still be translated. Only genuinely non-prose
// subtrees and explicit opt-outs are excluded here.
const ATTR_SKIP_SELECTOR = 'script,style,code,pre,noscript,[translate="no"],.notranslate'

export interface AttrTarget {
  el: Element
  attr: string
  value: string
}

/**
 * Attribute-borne text under `root` (root itself included). Unlike blocks, these values
 * are plain strings with no inline structure, so they carry no placeholder tokens.
 */
export function findAttrs(root: Element): AttrTarget[] {
  const targets: AttrTarget[] = []
  const candidates = root.matches(ATTR_SELECTOR)
    ? [root, ...root.querySelectorAll(ATTR_SELECTOR)]
    : Array.from(root.querySelectorAll(ATTR_SELECTOR))
  for (const el of candidates) {
    if (el.closest(ATTR_SKIP_SELECTOR)) continue
    for (const attr of TRANSLATABLE_ATTRS) {
      const value = el.getAttribute(attr)
      if (value === null || isSkippableText(value)) continue
      targets.push({ el, attr, value })
    }
  }
  return targets
}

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

// Renderability is decided per text node by the computed font-size of the element that
// DIRECTLY contains it. A computed font-size of 0 is the CSS image-replacement idiom:
// glyphs come from a background-image and the text node itself never paints, so it is not
// worth translating (wasted LLM calls; text that shows in the DOM but not on screen).
// Computed style already folds in inheritance AND descendant overrides, so a font-size:0
// container with a re-sized child is handled correctly at the text-node level. Deliberately
// NOT extended to display:none / visibility / opacity: those toggle, and the scheduler does
// not re-collect on style change, so skipping them would strand revealed content.
function elementRenders(el: Element): boolean {
  const view = el.ownerDocument.defaultView
  if (!view) return true // no computed style available → assume renderable (never drop on doubt)
  return parseFloat(view.getComputedStyle(el).fontSize) !== 0
}

// An element that must not join or anchor a translatable run: statically skipped
// (SKIP_SELECTOR) or non-rendering (font-size:0). Used ONLY at the run-membership gates
// (isInlineOnly's child check and isInlineNode) so a font-size:0 inline element splits a
// run — never at the subtree-recursion gates in visit(), where excluding a font-size:0
// container would wrongly drop descendants that override the size.
function isSkippedElement(el: Element): boolean {
  return el.matches(SKIP_SELECTOR) || !elementRenders(el)
}

// A block is worth emitting only if it holds at least one non-blank text node whose own
// immediate parent renders. Stops at the first renderable text node.
// Known limitation: this is an existence check, not a per-fragment filter. When a
// non-rendering fragment and a renderable one share one run with no boundary between them
// (e.g. `<p style="font-size:0">hidden <b style="font-size:14px">shown</b></p>`), the whole
// block ships and the hidden fragment is translated too. It stays font-size:0 after, so it
// never paints — the cost is a wasted call on that fragment, not stranded visible text.
function hasRenderableText(el: Element): boolean {
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent?.trim()) continue
    const parent = n.parentElement
    if (parent && elementRenders(parent)) return true
  }
  return false
}

// A loose run (built during mixed-content handling) renders if any member does: a bare
// text node renders when its owning `parent` element renders; a nested inline element is
// judged by its own text descendants.
function runHasRenderableText(run: Node[], parent: Element): boolean {
  return run.some((n) => {
    if (n.nodeType === Node.TEXT_NODE) return !!n.textContent?.trim() && elementRenders(parent)
    if (n.nodeType === Node.ELEMENT_NODE) return hasRenderableText(n as Element)
    return false
  })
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
// element to replaceChildren on. Whitespace/symbol-only runs, and runs with no
// renderable text (font-size:0 image-replacement), are left untouched.
function materializeRun(run: Node[], parent: Element): Element | null {
  if (run.length === 0) return null
  const text = run.map((n) => n.textContent ?? '').join('')
  if (isSkippableText(text)) return null
  if (!runHasRenderableText(run, parent)) return null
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
      if (!isSkippableText(el.textContent ?? '') && hasRenderableText(el)) blocks.push(el)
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
