import { describe, expect, it } from 'vitest'
import { findAttrs, findBlocks, isSkippableText } from '../src/lib/segmenter'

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

  it('treats <font> as inline so an all-font cell is one block', () => {
    const blocks = findBlocks(body('<td><font>Hello</font> <font>World</font></td>'))
    expect(blocks).toHaveLength(1)
    expect(blocks[0].textContent).toBe('Hello World')
  })

  it('captures loose text beside skipped <input> (walkthrough choice rows)', () => {
    const blocks = findBlocks(
      body('<td><input type="checkbox">Choice A<br><input type="checkbox">Choice B<br></td>'),
    )
    expect(blocks.map((b) => b.textContent)).toEqual(['Choice A', 'Choice B'])
  })

  it('wraps a loose text run in a synthetic span left in the DOM', () => {
    const root = body('<div><input type="checkbox">Loose choice<br></div>')
    const blocks = findBlocks(root)
    expect(blocks).toHaveLength(1)
    const seg = blocks[0]
    expect(seg.tagName).toBe('SPAN')
    expect(seg.hasAttribute('data-llmt-wrap')).toBe(true)
    // the span is spliced in place between the input and the <br>
    expect(seg.parentElement?.tagName).toBe('DIV')
    expect(seg.textContent).toBe('Loose choice')
  })

  it('splits a mixed container into one block per <br>-delimited line', () => {
    const blocks = findBlocks(body('<div>one<img src="x">two<br>three<input></div>'))
    // <img>/<input> are boundaries, <br> splits: runs are "one", "two", "three"
    expect(blocks.map((b) => b.textContent)).toEqual(['one', 'two', 'three'])
  })

  it('is idempotent: re-scanning does not re-wrap already-wrapped runs', () => {
    const root = body('<td><input type="checkbox">Choice<br></td>')
    const first = findBlocks(root)
    const second = findBlocks(root)
    expect(second).toHaveLength(1)
    expect(second[0]).toBe(first[0]) // same span, not a nested re-wrap
    expect(root.querySelectorAll('span[data-llmt-wrap]')).toHaveLength(1)
  })

  it('splits a block on <br> into one token-free segment per line', () => {
    // <br> is a line break, not an inline token: encoding it as an empty [[n]][[/n]]
    // pair was fragile (models drop a token wrapping nothing). Split instead.
    const blocks = findBlocks(body('<p>line one<br>line two</p>'))
    expect(blocks.map((b) => b.textContent)).toEqual(['line one', 'line two'])
  })

  it('keeps an inline block with real inline markup whole (no <br>)', () => {
    const blocks = findBlocks(body('<p>click <a href="/x">here</a> now</p>'))
    expect(blocks).toHaveLength(1)
    expect(blocks[0].tagName).toBe('P')
  })
})

describe('findBlocks — non-rendering text', () => {
  it('skips text hidden by font-size:0 (CSS image-replacement), keeps visible sibling', () => {
    const blocks = findBlocks(body('<p style="font-size:0">Hidden synopsis</p><p>Visible</p>'))
    expect(blocks.map((b) => b.textContent)).toEqual(['Visible'])
  })

  it('emits no block when every text run is font-size:0 (the target-site story case)', () => {
    const blocks = findBlocks(
      body('<div><span style="font-size:0">a</span><span style="font-size:0">b</span></div>'),
    )
    expect(blocks).toEqual([])
  })

  it('drops font-size:0 children from a mixed run and keeps the rest', () => {
    const blocks = findBlocks(
      body('<div><span style="font-size:0">img-text</span><span>real text</span></div>'),
    )
    expect(blocks.map((b) => b.textContent)).toEqual(['real text'])
  })

  it('keeps opacity:0 text (scroll-reveal start state, animates to visible)', () => {
    const blocks = findBlocks(body('<p style="opacity:0">Fades in on scroll</p>'))
    expect(blocks.map((b) => b.textContent)).toEqual(['Fades in on scroll'])
  })

  it('keeps display:none text (tabs/accordions toggle; not re-collected on reveal)', () => {
    const blocks = findBlocks(body('<p style="display:none">Tab panel two</p>'))
    expect(blocks.map((b) => b.textContent)).toEqual(['Tab panel two'])
  })

  it('keeps descendants that override a font-size:0 container (ul{font-size:0} li{font-size:14px})', () => {
    const blocks = findBlocks(
      body('<ul style="font-size:0"><li style="font-size:14px">Item one</li><li style="font-size:14px">Item two</li></ul>'),
    )
    expect(blocks.map((b) => b.textContent)).toEqual(['Item one', 'Item two'])
  })

  it('keeps a font-size:0 wrapper whose only child overrides the size', () => {
    const blocks = findBlocks(
      body('<div style="font-size:0"><span style="font-size:14px">Visible child</span></div>'),
    )
    expect(blocks.map((b) => b.textContent)).toEqual(['Visible child'])
  })

  it('keeps an overriding inline descendant inside a font-size:0 block', () => {
    const blocks = findBlocks(
      body('<p style="font-size:0"><a href="/x" style="font-size:14px">Click here</a></p>'),
    )
    expect(blocks.map((b) => b.textContent)).toEqual(['Click here'])
  })

  it('drops loose text owned by a font-size:0 container but keeps a resized block sibling', () => {
    const blocks = findBlocks(
      body('<div style="font-size:0">Loose hidden text<p style="font-size:14px">Real content</p></div>'),
    )
    expect(blocks.map((b) => b.textContent)).toEqual(['Real content'])
  })
})

describe('findAttrs', () => {
  const pairs = (root: Element) => findAttrs(root).map((a) => [a.attr, a.value])

  it('finds title, placeholder and alt', () => {
    expect(
      pairs(
        body(
          '<button title="Save changes">S</button>' +
            '<input placeholder="Search the docs">' +
            '<img src="x.png" alt="A red bicycle">',
        ),
      ),
    ).toEqual([
      ['title', 'Save changes'],
      ['placeholder', 'Search the docs'],
      ['alt', 'A red bicycle'],
    ])
  })

  it('collects every attribute on one element, in a stable order', () => {
    // an <img> can legitimately carry both; order must not depend on DOM attribute order
    expect(pairs(body('<img src="x.png" alt="Red bicycle" title="Click to enlarge">'))).toEqual([
      ['title', 'Click to enlarge'],
      ['alt', 'Red bicycle'],
    ])
  })

  it('keeps placeholder on input/textarea even though they are skipped for text', () => {
    // SKIP_SELECTOR lists input/textarea because their *value* is user data — but the
    // placeholder attribute is static UI copy and must still be translated.
    expect(pairs(body('<textarea placeholder="Write a reply"></textarea>'))).toEqual([
      ['placeholder', 'Write a reply'],
    ])
  })

  it('skips attributes inside script, style, code, pre, noscript', () => {
    expect(
      pairs(
        body(
          '<pre><span title="raw markup">x</span></pre>' +
            '<code><span title="api name">y</span></code>' +
            '<button title="Keep me">z</button>',
        ),
      ),
    ).toEqual([['title', 'Keep me']])
  })

  it('skips [translate=no] and .notranslate subtrees', () => {
    expect(
      pairs(
        body(
          '<div translate="no"><button title="Brand name">a</button></div>' +
            '<div class="notranslate"><button title="Ticker">b</button></div>' +
            '<button title="Keep me">c</button>',
        ),
      ),
    ).toEqual([['title', 'Keep me']])
  })

  it('skips blank, numeric and bare-URL values', () => {
    expect(
      pairs(
        body(
          '<button title="">a</button><button title="   ">b</button>' +
            '<button title="42">c</button><button title="https://a.io">d</button>' +
            '<button title="Real tooltip">e</button>',
        ),
      ),
    ).toEqual([['title', 'Real tooltip']])
  })

  it('accepts a bare element passed as root (mutation pipeline case)', () => {
    const btn = document.createElement('button')
    btn.setAttribute('title', 'Directly added')
    expect(findAttrs(btn)).toEqual([{ el: btn, attr: 'title', value: 'Directly added' }])
  })

  it('skips a root that is itself inside a skipped subtree', () => {
    const root = body('<pre><button title="raw">x</button></pre>')
    expect(findAttrs(root.querySelector('button')!)).toEqual([])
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
