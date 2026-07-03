/**
 * Placeholder codec: inline elements inside a block are serialized as
 * numbered tokens ⟦n⟧…⟦/n⟧ so the LLM sees one coherent sentence and we can
 * rebuild the original inline nodes around the translated text.
 */

const TOKEN_RE = /⟦(\/?)(\d+)⟧/gu

export interface EncodedBlock {
  text: string
  slots: Element[]
}

export function encodeBlock(block: Element): EncodedBlock {
  const slots: Element[] = []
  const encode = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
    if (node.nodeType !== Node.ELEMENT_NODE) return ''
    const el = node as Element
    slots.push(el)
    const n = slots.length
    const inner = Array.from(el.childNodes).map(encode).join('')
    return `⟦${n}⟧${inner}⟦/${n}⟧`
  }
  const text = Array.from(block.childNodes).map(encode).join('')
  return { text, slots }
}

export function extractTokens(text: string): string[] {
  return [...text.matchAll(TOKEN_RE)].map((m) => m[0])
}

export function validateTokens(original: string, translated: string): boolean {
  const canonical = (tokens: string[]) => [...tokens].sort().join('|')
  return canonical(extractTokens(original)) === canonical(extractTokens(translated))
}

export function decodeToNodes(translated: string, slots: Element[]): Node[] {
  const doc = slots[0]?.ownerDocument ?? document
  const rootChildren: Node[] = []
  const stack: { children: Node[]; el: Element | null }[] = [{ children: rootChildren, el: null }]
  const top = () => stack[stack.length - 1]
  const pushText = (s: string) => {
    if (s) top().children.push(doc.createTextNode(s))
  }

  let last = 0
  for (const m of translated.matchAll(TOKEN_RE)) {
    pushText(translated.slice(last, m.index))
    last = m.index + m[0].length
    const isClose = m[1] === '/'
    const slot = slots[Number(m[2]) - 1]

    if (!isClose && slot) {
      const el = slot.cloneNode(false) as Element
      top().children.push(el)
      stack.push({ children: [], el })
    } else if (isClose && slot && stack.length > 1 && top().el?.tagName === slot.tagName) {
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
