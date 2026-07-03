import { describe, expect, it } from 'vitest'
import { findBlocks, isSkippableText } from '../src/lib/segmenter'

function body(html: string): Element {
  document.body.innerHTML = html
  return document.body
}

describe('findBlocks', () => {
  it('finds paragraphs and headings in document order', () => {
    const blocks = findBlocks(body('<h1>Title</h1><p>One</p><p>Two</p>'))
    expect(blocks.map((b) => b.textContent)).toEqual(['Title', 'One', 'Two'])
  })

  it('treats a block with only inline children as one unit', () => {
    const blocks = findBlocks(body('<p>click <a href="/x">here</a> to go</p>'))
    expect(blocks).toHaveLength(1)
    expect(blocks[0].tagName).toBe('P')
  })

  it('descends into containers: li > p yields the p, not the li', () => {
    const blocks = findBlocks(body('<ul><li><p>Inner</p></li></ul>'))
    expect(blocks).toHaveLength(1)
    expect(blocks[0].tagName).toBe('P')
  })

  it('accepts plain li as a block', () => {
    const blocks = findBlocks(body('<ul><li>Item one</li><li>Item two</li></ul>'))
    expect(blocks.map((b) => b.textContent)).toEqual(['Item one', 'Item two'])
  })

  it('uses fallback rule: div with only text is a block', () => {
    const blocks = findBlocks(body('<div>Standalone text</div>'))
    expect(blocks).toHaveLength(1)
  })

  it('skips script, style, code, pre, noscript, textarea', () => {
    const blocks = findBlocks(
      body('<p>Keep</p><script>x()</script><pre>raw</pre><code>c</code><textarea>t</textarea>'),
    )
    expect(blocks).toHaveLength(1)
    expect(blocks[0].textContent).toBe('Keep')
  })

  it('skips [contenteditable], [translate=no], .notranslate subtrees', () => {
    const blocks = findBlocks(
      body(
        '<div contenteditable="true"><p>Edit</p></div>' +
          '<div translate="no"><p>Brand</p></div>' +
          '<p class="notranslate">Term</p><p>Keep</p>',
      ),
    )
    expect(blocks.map((b) => b.textContent)).toEqual(['Keep'])
  })

  it('skips contenteditable variants but not contenteditable="false"', () => {
    const blocks = findBlocks(
      body(
        '<div contenteditable="plaintext-only"><p>Draft</p></div>' +
          '<div contenteditable><p>Bare</p></div>' +
          '<div contenteditable="false"><p>Static text</p></div>',
      ),
    )
    expect(blocks.map((b) => b.textContent)).toEqual(['Static text'])
  })

  it('skips empty and non-translatable (regex-gated) blocks', () => {
    const blocks = findBlocks(body('<p>   </p><p>42</p><p>https://a.io</p><p>Real text</p>'))
    expect(blocks.map((b) => b.textContent)).toEqual(['Real text'])
  })

  it('accepts a bare block element passed as root (mutation pipeline case)', () => {
    const p = document.createElement('p')
    p.textContent = 'directly added paragraph'
    const blocks = findBlocks(p)
    expect(blocks).toEqual([p])
  })
})

describe('isSkippableText', () => {
  it.each(['', '   ', '42', '3.14', '1 234,56', '→ ★ —', '$99.99', '(2)'])(
    'skips %j',
    (t) => expect(isSkippableText(t)).toBe(true),
  )
  it.each(['https://example.com/path?q=1', 'www.example.com'])('skips URL %j', (t) =>
    expect(isSkippableText(t)).toBe(true),
  )
  it.each(['Hello', 'a', '第42章', 'Version 2 is out'])('keeps %j', (t) =>
    expect(isSkippableText(t)).toBe(false),
  )
})
