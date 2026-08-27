import { beforeEach, describe, expect, it } from 'vitest'
import { SegmentRegistry } from '../src/lib/applier'

const PAGE = '<h1>Title</h1><p>click <a href="/x">here</a> now</p><p>Second</p>'

let registry: SegmentRegistry

beforeEach(() => {
  document.body.innerHTML = PAGE
  registry = new SegmentRegistry()
})

describe('collect', () => {
  it('collects blocks with encoded text and incrementing ids', () => {
    const records = registry.collect(document.body)
    expect(records.map((r) => r.text)).toEqual(['Title', 'click [[1]]here[[/1]] now', 'Second'])
    expect(records.map((r) => r.id)).toEqual([1, 2, 3])
  })

  it('does not re-collect known blocks, but picks up new ones', () => {
    registry.collect(document.body)
    document.body.insertAdjacentHTML('beforeend', '<p>Appended</p>')
    const fresh = registry.collect(document.body)
    expect(fresh).toHaveLength(1)
    expect(fresh[0].text).toBe('Appended')
    expect(fresh[0].id).toBe(4)
  })
})

describe('apply', () => {
  it('replaces block content, preserving inline structure and attributes', () => {
    const [, linkRec] = registry.collect(document.body)
    expect(registry.apply(linkRec.id, '[[1]]aquí[[/1]] haz clic')).toBe(true)
    const p = document.querySelectorAll('p')[0]
    expect(p.innerHTML).toBe('<a href="/x">aquí</a> haz clic')
    expect(p.getAttribute('data-llmt')).toBe('done')
  })

  it('marks skipped on null and keeps original text', () => {
    const [title] = registry.collect(document.body)
    expect(registry.apply(title.id, null)).toBe(false)
    expect(document.querySelector('h1')?.textContent).toBe('Title')
    expect(registry.counts().skipped).toBe(1)
  })

  it('marks skipped on token-mangled translation (revalidation)', () => {
    const [, linkRec] = registry.collect(document.body)
    expect(registry.apply(linkRec.id, 'aquí haz clic')).toBe(false) // tokens dropped
    expect(document.querySelectorAll('p')[0].textContent).toBe('click here now')
  })

  it('collapses a digit-less [[…]] artifact to single brackets instead of skipping', () => {
    const [title] = registry.collect(document.body)
    expect(registry.apply(title.id, 'Título [[Sección]]')).toBe(true)
    expect(document.querySelector('h1')?.textContent).toBe('Título [Sección]')
  })

  it('recovers a segment carrying a spurious numbered token (was dropped before the guard)', () => {
    const [, linkRec] = registry.collect(document.body)
    // real [[1]] kept, foreign [[2]] (transliterated 【2】) collapsed to [2]
    expect(registry.apply(linkRec.id, '[[1]]aquí[[/1]] [[2]]extra[[/2]]')).toBe(true)
    expect(document.querySelectorAll('p')[0].innerHTML).toBe('<a href="/x">aquí</a> [2]extra[/2]')
  })

  it('ignores unknown or already-applied ids', () => {
    const [title] = registry.collect(document.body)
    registry.apply(title.id, 'Título')
    expect(registry.apply(title.id, 'Otra vez')).toBe(false)
    expect(registry.apply(999, 'x')).toBe(false)
  })
})

describe('revertAll', () => {
  it('restores the exact original DOM', () => {
    const before = document.body.innerHTML
    const records = registry.collect(document.body)
    registry.apply(records[0].id, 'Título')
    registry.apply(records[1].id, '[[1]]aquí[[/1]] haz clic')
    registry.revertAll()
    expect(document.body.innerHTML).toBe(before)
    expect(registry.counts()).toEqual({ translated: 0, skipped: 0, pending: 0 })
  })

  it('after revert, blocks can be collected again', () => {
    registry.collect(document.body)
    registry.revertAll()
    expect(registry.collect(document.body)).toHaveLength(3)
  })

  it('does not reuse ids across revert so a stale in-flight result cannot hit a new record', () => {
    const first = registry.collect(document.body)
    registry.apply(first[0].id, 'Título')
    registry.revertAll()
    const second = registry.collect(document.body)
    // New generation must not reuse the previous ids…
    const firstIds = new Set(first.map((r) => r.id))
    expect(second.some((r) => firstIds.has(r.id))).toBe(false)
    // …so a stale result addressed to an old id is a harmless no-op, not corruption.
    expect(registry.apply(first[0].id, 'STALE')).toBe(false)
    expect(document.querySelector('h1')?.textContent).toBe('Title')
  })
})

describe('counts', () => {
  it('tracks translated / skipped / pending', () => {
    const records = registry.collect(document.body)
    registry.apply(records[0].id, 'Título')
    registry.apply(records[1].id, null)
    expect(registry.counts()).toEqual({ translated: 1, skipped: 1, pending: 1 })
  })
})

describe('loose-text wrappers (mixed content)', () => {
  it('translates loose text beside <input> then reverts to the exact original DOM', () => {
    document.body.innerHTML = '<div id="c"><input type="checkbox">Choice A<br></div>'
    const before = document.body.innerHTML // wrapper is inserted only during collect
    const reg = new SegmentRegistry()
    const [rec] = reg.collect(document.body)
    expect(rec.text).toBe('Choice A')
    expect(document.querySelector('span[data-llmt-wrap]')).not.toBeNull()

    expect(reg.apply(rec.id, 'Elección A')).toBe(true)
    const cell = document.querySelector('#c')!
    expect(cell.textContent).toContain('Elección A')
    expect(cell.querySelector('input')).not.toBeNull() // checkbox preserved

    reg.revertAll()
    expect(document.body.innerHTML).toBe(before) // synthetic span fully removed
  })
})

describe('attribute segments (tooltips, placeholders, alt text)', () => {
  // icon-only button: '+' is symbol-only, so the button yields no text block —
  // its tooltip is the ONLY translatable thing on it. This is the reported bug's shape.
  const ATTR_PAGE = '<p>Body</p><button title="Save changes">+</button><input placeholder="Search">'

  beforeEach(() => {
    document.body.innerHTML = ATTR_PAGE
    registry = new SegmentRegistry()
  })

  it('collects attribute values as records carrying the attribute name', () => {
    const records = registry.collect(document.body)
    expect(records.map((r) => [r.attr, r.text])).toEqual([
      [undefined, 'Body'],
      ['title', 'Save changes'],
      ['placeholder', 'Search'],
    ])
  })

  it('applies a translation by setting the attribute, not replacing children', () => {
    const [, title] = registry.collect(document.body)
    expect(registry.apply(title.id, 'Guardar cambios')).toBe(true)
    const btn = document.querySelector('button')!
    expect(btn.getAttribute('title')).toBe('Guardar cambios')
    expect(btn.textContent).toBe('+') // children untouched
  })

  it('never stamps data-llmt on an attribute host (would poison the text-block path)', () => {
    const [, title] = registry.collect(document.body)
    registry.apply(title.id, 'Guardar cambios')
    expect(document.querySelector('button')!.hasAttribute('data-llmt')).toBe(false)
  })

  it('keeps the original attribute on a null translation and counts it skipped', () => {
    const [, title] = registry.collect(document.body)
    expect(registry.apply(title.id, null)).toBe(false)
    expect(document.querySelector('button')!.getAttribute('title')).toBe('Save changes')
    expect(registry.counts().skipped).toBe(1)
  })

  it('does not re-collect an already-known attribute, but picks up a new one', () => {
    registry.collect(document.body)
    document.querySelector('button')!.setAttribute('aria-x', 'noise')
    expect(registry.collect(document.body)).toHaveLength(0)
    document.body.insertAdjacentHTML('beforeend', '<img src="x.png" alt="A red bicycle">')
    const fresh = registry.collect(document.body)
    expect(fresh.map((r) => [r.attr, r.text])).toEqual([['alt', 'A red bicycle']])
  })

  it('tracks text and attributes on the same element independently', () => {
    document.body.innerHTML = '<button title="Save changes">Save</button>'
    const reg = new SegmentRegistry()
    const records = reg.collect(document.body)
    expect(records.map((r) => [r.attr, r.text])).toEqual([
      [undefined, 'Save'],
      ['title', 'Save changes'],
    ])
    reg.apply(records[0].id, 'Guardar')
    reg.apply(records[1].id, 'Guardar cambios')
    const btn = document.querySelector('button')!
    expect(btn.textContent).toBe('Guardar')
    expect(btn.getAttribute('title')).toBe('Guardar cambios')
  })

  it('revertAll restores the original attribute values', () => {
    const before = document.body.innerHTML
    const records = registry.collect(document.body)
    for (const r of records) registry.apply(r.id, `X-${r.text}`)
    registry.revertAll()
    expect(document.body.innerHTML).toBe(before)
  })

  it('reconcile ignores attribute records (they have no children to re-stamp)', () => {
    const [, title] = registry.collect(document.body)
    registry.apply(title.id, 'Guardar cambios')
    expect(registry.reconcile(document.querySelector('button')!)).toBe('stable')
  })
})

describe('discard', () => {
  it('removes a pending record from counts', () => {
    const [title] = registry.collect(document.body)
    expect(registry.discard(title.id)).toBe(true)
    expect(registry.counts()).toEqual({ translated: 0, skipped: 0, pending: 2 })
  })

  it('leaves done and skipped records untouched', () => {
    const [title, , second] = registry.collect(document.body)
    registry.apply(title.id, 'Título') // done
    registry.apply(second.id, null) // skipped
    expect(registry.discard(title.id)).toBe(false)
    expect(registry.discard(second.id)).toBe(false)
    expect(registry.counts()).toEqual({ translated: 1, skipped: 1, pending: 1 })
  })

  it('returns false for unknown ids', () => {
    expect(registry.discard(999)).toBe(false)
  })
})

describe('reconcile (reapply-only)', () => {
  it("returns 'stable' when the block still holds our translation", () => {
    const [title] = registry.collect(document.body)
    registry.apply(title.id, 'Título')
    expect(registry.reconcile(document.querySelector('h1')!)).toBe('stable')
    expect(document.querySelector('h1')?.textContent).toBe('Título')
  })

  it("re-applies the stored translation when the source is re-stamped in place (replace)", () => {
    const [title] = registry.collect(document.body)
    registry.apply(title.id, 'Título')
    const h1 = document.querySelector('h1')!
    h1.replaceChildren(document.createTextNode('Title')) // framework re-stamped the source
    expect(registry.reconcile(h1)).toBe('reapplied')
    expect(h1.textContent).toBe('Título')
    expect(h1.getAttribute('data-llmt')).toBe('done')
  })

  it("re-applies when the framework APPENDS its source after our translation (real Polymer behavior)", () => {
    const [title] = registry.collect(document.body)
    registry.apply(title.id, 'Título')
    const h1 = document.querySelector('h1')!
    // YouTube's yt-formatted-string keeps our text node and appends its own source node.
    h1.append(document.createTextNode('Title'))
    expect(h1.textContent).toBe('TítuloTitle')
    expect(registry.reconcile(h1)).toBe('reapplied')
    expect(h1.textContent).toBe('Título') // restored, NOT re-translated
  })

  it("converges: a second reconcile after reapply is 'stable' (never loops, never re-translates)", () => {
    const [title] = registry.collect(document.body)
    registry.apply(title.id, 'Título')
    const h1 = document.querySelector('h1')!
    h1.append(document.createTextNode('Title'))
    expect(registry.reconcile(h1)).toBe('reapplied')
    expect(registry.reconcile(h1)).toBe('stable')
  })

  it("leaves genuinely new / expanded text alone — never clobbers, never re-translates", () => {
    const [title] = registry.collect(document.body)
    registry.apply(title.id, 'Título')
    const h1 = document.querySelector('h1')!
    h1.replaceChildren(document.createTextNode('An entirely different expanded heading'))
    expect(registry.reconcile(h1)).toBe('left')
    expect(h1.textContent).toBe('An entirely different expanded heading') // untouched
  })

  it('re-applies through inline structure on an append re-stamp', () => {
    const [, link] = registry.collect(document.body) // 'click [[1]]here[[/1]] now'
    registry.apply(link.id, '[[1]]aquí[[/1]] haz clic')
    const p = document.querySelectorAll('p')[0]
    p.append(document.createTextNode('click here now')) // appended plain source
    expect(registry.reconcile(p)).toBe('reapplied')
    expect(p.innerHTML).toBe('<a href="/x">aquí</a> haz clic')
  })

  it("ignores blocks it never translated (state is not 'done')", () => {
    registry.collect(document.body) // title stays pending
    expect(registry.reconcile(document.querySelector('h1')!)).toBe('stable')
  })

  it("returns 'stable' for a block the registry never collected", () => {
    expect(registry.reconcile(document.createElement('div'))).toBe('stable')
  })

  it('stops reapplying (circuit breaker) if a surface re-stamps in a tight loop', () => {
    const [title] = registry.collect(document.body)
    registry.apply(title.id, 'Título')
    const h1 = document.querySelector('h1')!
    const outcomes: string[] = []
    for (let i = 0; i < 12; i++) {
      // simulate a hostile surface that re-stamps translation+source every tick
      h1.replaceChildren(document.createTextNode('Título'), document.createTextNode('Title'))
      outcomes.push(registry.reconcile(h1) as string)
    }
    // reapplies for a bounded burst, then gives up instead of spinning forever
    expect(outcomes.slice(0, 10).every((o) => o === 'reapplied')).toBe(true)
    expect(outcomes[10]).toBe('left')
  })
})

describe('apply / reconcile clear the pending shimmer marker', () => {
  it('apply() removes data-llmt-pending when it marks a block done', () => {
    const [title] = registry.collect(document.body)
    const h1 = document.querySelector('h1')!
    h1.setAttribute('data-llmt-pending', '') // block was shimmering while queued
    expect(registry.apply(title.id, 'Título')).toBe(true)
    expect(h1.getAttribute('data-llmt')).toBe('done')
    expect(h1.hasAttribute('data-llmt-pending')).toBe(false)
  })

  it('reconcile() reapply removes a data-llmt-pending re-added after done', () => {
    const [title] = registry.collect(document.body)
    registry.apply(title.id, 'Título')
    const h1 = document.querySelector('h1')!
    h1.append(document.createTextNode('Title')) // framework re-stamped the source
    h1.setAttribute('data-llmt-pending', '') // and a stray marker got re-added
    expect(registry.reconcile(h1)).toBe('reapplied')
    expect(h1.hasAttribute('data-llmt-pending')).toBe(false)
  })
})
