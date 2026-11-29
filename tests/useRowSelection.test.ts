import { describe, it, expect } from 'vitest'

import { nextRowSelection } from '../src/modules/useRowSelection.ts'

// ids in list order
const ids = ['a', 'b', 'c', 'd', 'e']

describe('nextRowSelection', () => {
  it('toggles a single row', () => {
    expect([...nextRowSelection(new Set(), ids, 'b', 'a', false)]).toEqual([
      'b',
    ])
    expect([
      ...nextRowSelection(new Set(['a', 'b']), ids, 'a', 'b', false),
    ]).toEqual(['b'])
  })

  it('shift-click toggles the range from the last clicked row, both ways', () => {
    expect(
      [...nextRowSelection(new Set(['b']), ids, 'd', 'b', true)].sort(),
    ).toEqual(['b', 'c', 'd'])
    expect(
      [...nextRowSelection(new Set(['d']), ids, 'b', 'd', true)].sort(),
    ).toEqual(['b', 'c', 'd'])
  })

  it('shift-click on a selected row unselects the range', () => {
    expect([
      ...nextRowSelection(new Set(['b', 'c', 'd', 'e']), ids, 'd', 'b', true),
    ]).toEqual(['e'])
  })

  it('falls back to a plain toggle without a usable last clicked row', () => {
    // no previous click
    expect([...nextRowSelection(new Set(), ids, 'c', null, true)]).toEqual([
      'c',
    ])
    // the last clicked row left the list
    expect([...nextRowSelection(new Set(), ids, 'c', 'gone', true)]).toEqual([
      'c',
    ])
    // the same row again
    expect([...nextRowSelection(new Set(['c']), ids, 'c', 'c', true)]).toEqual(
      [],
    )
  })
})
