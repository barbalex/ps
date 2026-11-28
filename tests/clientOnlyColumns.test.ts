import { describe, expect, it } from 'vitest'

import { withoutClientOnlyColumns } from '../src/modules/clientOnlyColumns.ts'

/**
 * search_text exists in the browser's database only. The server rejects a
 * payload that names it, so the senders strip it from every draft.
 */

describe('withoutClientOnlyColumns', () => {
  it('removes the browser-only column and keeps the rest', () => {
    expect(
      withoutClientOnlyColumns({ name: 'Aesch', search_text: 'aesch' }),
    ).toEqual({ name: 'Aesch' })
  })

  it('leaves a draft alone that has none, and does not change the original', () => {
    const draft = { name: 'Aesch', year: 2015 }
    const copy = withoutClientOnlyColumns(draft)
    expect(copy).toEqual(draft)
    expect(copy).not.toBe(draft)
    expect(draft).toEqual({ name: 'Aesch', year: 2015 })
  })

  it('strips every row of a *Many draft', () => {
    expect(
      withoutClientOnlyColumns([
        { name: 'Aesch', search_text: 'aesch' },
        { name: 'Biel', search_text: 'biel' },
      ]),
    ).toEqual([{ name: 'Aesch' }, { name: 'Biel' }])
  })

  it('passes values through that are not objects', () => {
    expect(withoutClientOnlyColumns('aesch')).toBe('aesch')
    expect(withoutClientOnlyColumns(null)).toBe(null)
    expect(withoutClientOnlyColumns(2015)).toBe(2015)
  })

  it('nests: a value under another key is left as it is', () => {
    const draft = { data: { search_text: 'a user typed this' } }
    expect(withoutClientOnlyColumns(draft)).toEqual(draft)
  })
})
