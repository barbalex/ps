import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

import { TextArea } from '../src/components/shared/TextArea.tsx'

it('renders field validation and the edit button without forwarding them to the textarea', () => {
  const consoleError = vi.spyOn(console, 'error')
  try {
    const html = renderToStaticMarkup(
      createElement(TextArea, {
        label: 'Notes',
        placeholder: 'Enter notes',
        validationState: 'error',
        validationMessage: 'Notes are required',
        button: createElement('button', null, 'Edit'),
      }),
    )

    expect(html).toContain('Notes are required')
    expect(html).toContain('<button>Edit</button>')
    expect(html).toContain('aria-invalid="true"')
    expect(html).toContain('placeholder="Enter notes"')
    expect(html).not.toMatch(
      /<textarea\b[^>]*\s(?:validationState|validationMessage|label|button)=/i,
    )
    expect(consoleError).not.toHaveBeenCalled()
  } finally {
    consoleError.mockRestore()
  }
})
