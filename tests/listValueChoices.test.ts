import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { IntlProvider } from 'react-intl'
import { describe, expect, it, vi } from 'vitest'

const query = vi.hoisted(() => vi.fn())
vi.mock('@electric-sql/pglite-react', () => ({ useLiveQuery: query }))

import { RadioGroupFromList } from '../src/components/shared/RadioGroupFromList.tsx'
import { MultiSelectFromList } from '../src/components/shared/MultiSelectFromList.tsx'

describe('list choices', () => {
  it('keeps only the selected obsolete radio option visible', () => {
    query.mockReturnValue({
      rows: [
        {
          list_value_id: '1',
          label: 'Active',
          value_text: 'active',
          value_type: 'text',
          obsolete: false,
        },
        {
          list_value_id: '2',
          label: 'Selected old',
          value_text: 'old',
          value_type: 'text',
          obsolete: true,
        },
        {
          list_value_id: '3',
          label: 'Other old',
          value_text: 'other',
          value_type: 'text',
          obsolete: true,
        },
      ],
    })
    const render = (value: string) =>
      renderToStaticMarkup(
        createElement(RadioGroupFromList, {
          name: 'choice',
          list_id: 'list',
          value,
          onChange: vi.fn(),
        }),
      )
    expect(render('old')).toContain('Selected old')
    expect(render('old')).not.toContain('Other old')
    expect(render('active')).not.toContain('Selected old')
    expect(query.mock.calls.at(-1)?.[0]).toContain(
      'ORDER BY lv.sort NULLS LAST',
    )
  })

  it('keeps selected obsolete multiselect values removable without offering others', () => {
    query.mockReturnValue({
      rows: [
        { code: 'active', label: 'Active', obsolete: false },
        { code: 'old', label: 'Selected old', obsolete: true },
        { code: 'other', label: 'Other old', obsolete: true },
      ],
    })
    const html = renderToStaticMarkup(
      createElement(
        IntlProvider,
        { locale: 'en' },
        createElement(MultiSelectFromList, {
          label: 'Choices',
          listId: 'list',
          fieldType: 'text',
          searchable: false,
          value: ['old'],
          onChange: vi.fn(),
        }),
      ),
    )
    expect(html).toContain('Active')
    expect(html).toContain('Selected old')
    expect(html).not.toContain('Other old')
  })
})
