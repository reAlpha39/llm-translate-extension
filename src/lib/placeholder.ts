/**
 * Placeholder codec: inline elements inside a block are serialized as
 * numbered tokens [[n]]…[[/n]] so the LLM sees one coherent sentence and we can
 * rebuild the original inline nodes around the translated text.
 *
 * Delimiters are plain ASCII. The earlier ⟦ ⟧ (U+27E6/U+27E7) were visually
 * near-identical and rare enough that 7B translation models rendered the closing
 * ⟧ as ⟦ — corrupting tokens so validateTokens failed and every formatted block
 * was skipped. [[…]] round-trips reliably across models.
 */

const TOKEN_RE = /\[\[(\/?)(\d+)\]\]/gu

const openToken = (n: number): string => `[[${n}]]`
const closeToken = (n: number): string => `[[/${n}]]`

export interface EncodedBlock {
  text: string
  slots: Element[]
}

export function encodeBlock(block: Element): EncodedBlock {
  const slots: Element[] = []
  const encode = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return (node as Text).data
    if (node.nodeType !== Node.ELEMENT_NODE) return ''
    const el = node as Element
    slots.push(el)
    const n = slots.length
    const inner = Array.from(el.childNodes).map(encode).join('')
    return `${openToken(n)}${inner}${closeToken(n)}`
  }
  const text = Array.from(block.childNodes).map(encode).join('')
  return { text, slots }
}

export function extractTokens(text: string): string[] {
  return [...text.matchAll(TOKEN_RE)].map((m) => m[0])
}

// Some models (hy-mt2-1.8b) transliterate source brackets like 【…】 into [[…]], e.g.
// 誠也の部屋【…攻略】 -> "Seiya's Room [[After School Guide]]". A digit-less [[…]] renders as
// ugly literal brackets; a spurious NUMBERED [[2]] would make the token set differ from the
// original and drop the whole segment in validateTokens. Collapse any [[/]] run that is NOT a
// token present in the original down to single brackets, leaving genuine tokens untouched.
const MASK_OPEN = ''
const MASK_CLOSE = ''

export function sanitizeForeignBrackets(original: string, translated: string): string {
  if (!translated.includes('[[') && !translated.includes(']]')) return translated
  const valid = new Set(extractTokens(original))
  const masks: string[] = []
  // Protect real tokens (present in the original); foreign numbered tokens fall through to collapse.
  const masked = translated.replace(TOKEN_RE, (tok) => {
    if (!valid.has(tok)) return tok
    masks.push(tok)
    return `${MASK_OPEN}${masks.length - 1}${MASK_CLOSE}`
  })
  const collapsed = masked.replace(/\[{2,}/gu, '[').replace(/\]{2,}/gu, ']')
  return collapsed.replace(
    new RegExp(`${MASK_OPEN}(\\d+)${MASK_CLOSE}`, 'gu'),
    (_, i) => masks[Number(i)],
  )
}

export function validateTokens(original: string, translated: string): boolean {
  const canonical = (tokens: string[]) => [...tokens].sort().join('|')
  if (canonical(extractTokens(original)) !== canonical(extractTokens(translated))) return false
  // Well-formed nesting: every close must match the most recent open.
  const stack: number[] = []
  for (const m of translated.matchAll(TOKEN_RE)) {
    const n = Number(m[2])
    if (m[1] === '') stack.push(n)
    else if (stack.pop() !== n) return false
  }
  return stack.length === 0
}

export function decodeToNodes(translated: string, slots: Element[]): Node[] {
  const doc = slots[0]?.ownerDocument ?? document
  const rootChildren: Node[] = []
  const stack: { children: Node[]; el: Element | null; n: number }[] = [
    { children: rootChildren, el: null, n: 0 },
  ]
  const top = () => stack[stack.length - 1]
  const pushText = (s: string) => {
    if (s) top().children.push(doc.createTextNode(s))
  }
  // Crossing close (validator rejects this upstream): degrade the top frame's
  // element back to a literal open token so misnested slots never nest.
  const unwrapTop = () => {
    const frame = stack.pop()!
    const parent = top()
    parent.children.pop() // frame.el, pushed at open time, is always last
    parent.children.push(doc.createTextNode(openToken(frame.n)), ...frame.children)
  }

  let last = 0
  for (const m of translated.matchAll(TOKEN_RE)) {
    pushText(translated.slice(last, m.index))
    last = m.index + m[0].length
    const isClose = m[1] === '/'
    const n = Number(m[2])
    const slot = slots[n - 1]

    if (!isClose && slot) {
      const el = slot.cloneNode(false) as Element
      top().children.push(el)
      stack.push({ children: [], el, n })
    } else if (isClose && stack.findIndex((f) => f.n === n) > 0) {
      while (top().n !== n) unwrapTop()
      const frame = stack.pop()!
      frame.el!.append(...frame.children)
    } else {
      // Out-of-range or unmatched token: validated input never reaches here,
      // but if it does, keep it as visible literal text rather than dropping it.
      pushText(m[0])
    }
  }
  pushText(translated.slice(last))

  // Unclosed opens (validator prevents this): flush children into their element.
  while (stack.length > 1) {
    const frame = stack.pop()!
    frame.el!.append(...frame.children)
  }
  return rootChildren
}
