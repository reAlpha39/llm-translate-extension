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
