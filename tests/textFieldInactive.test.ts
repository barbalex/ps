import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { IntlProvider } from 'react-intl'
import { expect, it, vi } from 'vitest'

import { TextFieldInactive } from '../src/components/shared/TextFieldInactive.tsx'

it('renders field validation without passing field props to the input', () => {
  const consoleError = vi.spyOn(console, 'error')
  try {
    const html = renderToStaticMarkup(
      createElement(
        IntlProvider,
        { locale: 'en' },
        createElement(TextFieldInactive, {
          label: 'Coordinate system',
          name: 'crs',
          value: 'EPSG:4326',
          validationMessage: 'Choose a coordinate system',
          validationState: 'error',
        }),
      ),
    )

    expect(html).toContain('Choose a coordinate system')
    expect(html).toContain('name="crs"')
    expect(html).toContain('value="EPSG:4326"')
    expect(html).not.toContain('validationMessage=')
    expect(html).not.toContain('validationState=')
    expect(consoleError).not.toHaveBeenCalled()
  } finally {
    consoleError.mockRestore()
  }
})
