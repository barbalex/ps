// @vitest-environment happy-dom
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

import { CheckboxField } from '../src/components/shared/CheckboxField.tsx'
import { ComboboxFilteringForTable } from '../src/components/shared/ComboboxFilteringForTable/index.tsx'
import { TimeFields } from '../src/components/shared/TimeFields.tsx'

vi.mock('@electric-sql/pglite-react', () => ({
  useLiveQuery: () => ({ rows: [] }),
}))

const error = {
  validationState: 'error',
  validationMessage: 'Could not save',
} as const
const render = (field: ReactElement) =>
  new DOMParser().parseFromString(renderToStaticMarkup(field), 'text/html')

const descriptions = (input: HTMLInputElement) =>
  input
    .getAttribute('aria-describedby')
    ?.split(' ')
    .map((id) => input.ownerDocument.getElementById(id)?.textContent)

it.each([
  ['checkbox', createElement(CheckboxField, { label: 'Present', ...error })],
  [
    'taxon combobox',
    createElement(ComboboxFilteringForTable, {
      name: 'taxon_id',
      table: 'taxa',
      onChange: vi.fn(),
      ...error,
    }),
  ],
] as const)('shows and associates the save error with the %s', (_, field) => {
  const doc = render(field)
  expect(doc.querySelector('[role="alert"]')?.textContent).toBe(
    error.validationMessage,
  )
  const input = doc.querySelector('input')!
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(descriptions(input)).toContain(error.validationMessage)
  expect(doc.querySelector('[validationstate], [validationmessage]')).toBeNull()
})

it('links one save error to both time inputs and the missing-minute warning only to minutes', () => {
  const doc = render(
    createElement(TimeFields, {
      name: 'time',
      value: '12:',
      onChange: vi.fn(),
      ...error,
    }),
  )
  const alerts = Array.from(
    doc.querySelectorAll('[role="alert"]'),
    (el) => el.textContent,
  )
  expect(alerts.sort()).toEqual([error.validationMessage, 'must be set'].sort())
  const [hours, minutes] = doc.querySelectorAll('input')
  expect(hours.getAttribute('aria-invalid')).toBe('true')
  expect(minutes.getAttribute('aria-invalid')).toBe('true')
  expect(descriptions(hours)).toEqual([error.validationMessage])
  expect(descriptions(minutes)?.sort()).toEqual(alerts)
})
