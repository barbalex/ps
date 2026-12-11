// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { IntlProvider } from 'react-intl'
import { expect, it, vi } from 'vitest'

vi.mock('@electric-sql/pglite-react', () => ({ usePGlite: () => ({}) }))
vi.mock(
  '../src/formsAndLists/vectorLayer/Form/FetchWfsCapabilities.tsx',
  () => ({
    FetchWfsCapabilities: ({ url }: { url: string }) =>
      createElement('button', { 'data-current-url': url }, 'Fetch WFS'),
  }),
)
vi.mock(
  '../src/formsAndLists/wmsLayer/Form/CreateWmsService/FetchWmsCapabilities.tsx',
  () => ({
    FetchWmsCapabilities: ({ url }: { url: string }) =>
      createElement('button', { 'data-current-url': url }, 'Fetch WMS'),
  }),
)

import { UploadButton } from '../src/components/shared/UploadButton.tsx'
import { CreateWfsService } from '../src/formsAndLists/vectorLayer/Form/CreateWfsService.tsx'
import { CreateWmsService } from '../src/formsAndLists/wmsLayer/Form/CreateWmsService/index.tsx'

const renderInDom = async (component: React.ReactNode) => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(IntlProvider, { locale: 'de' }, component))
  })
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount())
      container.remove()
    },
  }
}

it('does not forward a label attribute to the hidden upload input', () => {
  const html = renderToStaticMarkup(
    createElement(
      IntlProvider,
      { locale: 'de' },
      createElement(UploadButton, { processData: vi.fn() }),
    ),
  )

  expect(html).toContain('type="file"')
  expect(html).not.toMatch(/<input\b[^>]*\blabel=/)
})

it.each([
  [
    'WMS',
    () =>
      createElement(CreateWmsService, {
        wmsLayer: { wms_service_id: null } as never,
      }),
    'Fetch WMS',
  ],
  [
    'WFS',
    () =>
      createElement(CreateWfsService, {
        vectorLayer: { wfs_service_id: null } as never,
      }),
    'Fetch WFS',
  ],
] as const)(
  'keeps the %s URL input controlled and passes edits to capability fetching',
  async (_name, createService, fetchButton) => {
    const mounted = await renderInDom(createService())
    try {
      const input = mounted.container.querySelector('input')!
      const fetch = mounted.container.querySelector('button')!
      const valueSetter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!

      expect(input.value).toBe('')
      expect(fetch.textContent).toBe(fetchButton)
      expect(fetch.getAttribute('data-current-url')).toBe('')
      expect(
        mounted.container.querySelector('div.fui-Field')?.getAttribute('value'),
      ).toBeNull()

      await act(async () => {
        valueSetter.call(input, 'https://example.test/service')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })

      expect(input.value).toBe('https://example.test/service')
      expect(fetch.getAttribute('data-current-url')).toBe(
        'https://example.test/service',
      )
    } finally {
      await mounted.unmount()
    }
  },
)
