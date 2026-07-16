import { describe, expect, it } from 'vitest'
import {
  decodeToNodes,
  encodeBlock,
  extractTokens,
  sanitizeForeignBrackets,
  validateTokens,
} from '../src/lib/placeholder'

function block(html: string): Element {
  const p = document.createElement('p')
  p.innerHTML = html
  return p
}

describe('encodeBlock', () => {
  it('returns plain text unchanged with no slots', () => {
    const { text, slots } = encodeBlock(block('hello world'))
    expect(text).toBe('hello world')
    expect(slots).toHaveLength(0)
  })

  it('encodes a single inline tag as [[1]]…[[/1]]', () => {
    const { text, slots } = encodeBlock(block('click <a href="/x">here</a> now'))
    expect(text).toBe('click [[1]]here[[/1]] now')
    expect(slots[0].tagName).toBe('A')
  })

  it('numbers nested inline tags depth-first', () => {
    const { text, slots } = encodeBlock(block('<b>bold <i>both</i></b> tail'))
    expect(text).toBe('[[1]]bold [[2]]both[[/2]][[/1]] tail')
    expect(slots.map((s) => s.tagName)).toEqual(['B', 'I'])
  })

  it('uses ASCII [[n]] delimiters, never the ambiguous ⟦ ⟧ that 7B models corrupt', () => {
    const { text } = encodeBlock(block('a<br>b'))
    expect(text).not.toMatch(/[⟦⟧]/)
    expect(text).toBe('a[[1]][[/1]]b')
  })

  it('ignores comment nodes', () => {
    const p = document.createElement('p')
    p.append('a', document.createComment('c'), 'b')
    const { text, slots } = encodeBlock(p)
    expect(text).toBe('ab')
    expect(slots).toHaveLength(0)
  })
})

describe('validateTokens', () => {
  const orig = 'click [[1]]here[[/1]] now'
  it('passes when tokens preserved in any order', () => {
    expect(validateTokens(orig, '[[1]]aquí[[/1]] haz clic')).toBe(true)
  })
  it('fails on missing token', () => {
    expect(validateTokens(orig, 'haz clic aquí [[1]]')).toBe(false)
  })
  it('fails on duplicated token', () => {
    expect(validateTokens(orig, '[[1]]a[[/1]] b [[1]]c[[/1]]')).toBe(false)
  })
  it('fails on invented token', () => {
    expect(validateTokens(orig, '[[1]]a[[/1]] [[2]]b[[/2]]')).toBe(false)
  })
  it('passes for token-free text', () => {
    expect(validateTokens('plain', 'llano')).toBe(true)
  })
  it('rejects crossing token order', () => {
    expect(validateTokens('[[1]]a[[/1]] [[2]]b[[/2]]', '[[1]]x[[2]]y[[/1]]z[[/2]]')).toBe(false)
  })
  it('accepts reordered but well-nested tokens', () => {
    expect(validateTokens('[[1]]a[[/1]] [[2]]b[[/2]]', '[[2]]b[[/2]] [[1]]a[[/1]]')).toBe(true)
  })
})

describe('decodeToNodes', () => {
  it('round-trips: encode → decode reproduces structure and attributes', () => {
    const src = block('click <a href="/x" class="y">here</a> now')
    const { text, slots } = encodeBlock(src)
    const out = document.createElement('p')
    out.append(...decodeToNodes(text, slots))
    expect(out.innerHTML).toBe('click <a href="/x" class="y">here</a> now')
  })

  it('places translated text inside rebuilt tags, reordered', () => {
    const { slots } = encodeBlock(block('click <a href="/x">here</a> now'))
    const out = document.createElement('p')
    out.append(...decodeToNodes('[[1]]aquí[[/1]] haz clic', slots))
    expect(out.innerHTML).toBe('<a href="/x">aquí</a> haz clic')
  })

  it('rebuilds nested structure', () => {
    const { slots } = encodeBlock(block('<b>bold <i>both</i></b> tail'))
    const out = document.createElement('p')
    out.append(...decodeToNodes('[[1]]negrita [[2]]ambos[[/2]][[/1]] cola', slots))
    expect(out.innerHTML).toBe('<b>negrita <i>ambos</i></b> cola')
  })

  it('treats out-of-range or unmatched tokens as literal text (defense in depth)', () => {
    const out = document.createElement('p')
    out.append(...decodeToNodes('a [[9]]b[[/9]] [[/1]]c', []))
    expect(out.textContent).toBe('a [[9]]b[[/9]] [[/1]]c')
  })

  it('never uses innerHTML: markup in translated text stays inert', () => {
    const out = document.createElement('p')
    out.append(...decodeToNodes('<img src=x onerror=alert(1)>', []))
    expect(out.querySelector('img')).toBeNull()
    expect(out.textContent).toContain('<img')
  })

  it('flushes unclosed opens into their element (defense in depth)', () => {
    const { slots } = encodeBlock(block('<b>x</b>'))
    const out = document.createElement('p')
    out.append(...decodeToNodes('[[1]]abc', slots))
    expect(out.innerHTML).toBe('<b>abc</b>')
  })

  it('never nests same-tag slots on crossing input (defense in depth)', () => {
    const { slots } = encodeBlock(block('click <a href="/one">one</a> and <a href="/two">two</a>'))
    const out = document.createElement('p')
    out.append(...decodeToNodes('[[1]]uno[[2]] y [[/1]]dos[[/2]]', slots))
    expect(out.querySelector('a a')).toBeNull()
  })
})

describe('extractTokens', () => {
  it('extracts tokens in order', () => {
    expect(extractTokens('[[1]]a[[2]]b[[/2]][[/1]]')).toEqual(['[[1]]', '[[2]]', '[[/2]]', '[[/1]]'])
  })
})

describe('sanitizeForeignBrackets', () => {
  it('returns text unchanged when it has no doubled brackets', () => {
    expect(sanitizeForeignBrackets('click [[1]]here[[/1]]', 'haz clic aquí')).toBe('haz clic aquí')
  })

  it('collapses a digit-less [[…]] artifact (【】→[[ ]]) to single brackets', () => {
    // Observed: 誠也の部屋【…攻略】 -> "Seiya's Room [[After School Guide]]"
    expect(sanitizeForeignBrackets("Seiya's Room", "Seiya's Room [[After School Guide]]")).toBe(
      "Seiya's Room [After School Guide]",
    )
  })

  it('collapses a spurious numbered token absent from the original', () => {
    expect(sanitizeForeignBrackets('plain source', 'text [[2]]x[[/2]]')).toBe('text [2]x[/2]')
  })

  it('preserves valid tokens that appear in the original', () => {
    expect(sanitizeForeignBrackets('click [[1]]here[[/1]]', '[[1]]aquí[[/1]] haz clic')).toBe(
      '[[1]]aquí[[/1]] haz clic',
    )
  })

  it('preserves valid tokens while collapsing foreign ones in the same string', () => {
    expect(sanitizeForeignBrackets('x [[1]]a[[/1]]', '[[1]]b[[/1]] [[2]]c[[/2]]')).toBe(
      '[[1]]b[[/1]] [2]c[/2]',
    )
  })

  it('lets a segment with a spurious token pass validation after sanitizing (was dropped before)', () => {
    const orig = 'x [[1]]a[[/1]]'
    const raw = '[[1]]b[[/1]] [[2]]c[[/2]]'
    expect(validateTokens(orig, raw)).toBe(false) // spurious [[2]] would drop the segment
    expect(validateTokens(orig, sanitizeForeignBrackets(orig, raw))).toBe(true)
  })

  it('still fails validation when a real token is genuinely lost (does not mask corruption)', () => {
    const orig = 'x [[1]]a[[/1]]'
    // model renumbered the real open to [[9]]: foreign, collapsed away -> open missing
    const cleaned = sanitizeForeignBrackets(orig, '[[9]]b[[/1]]')
    expect(validateTokens(orig, cleaned)).toBe(false)
  })
})
