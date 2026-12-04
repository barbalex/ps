import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createStore, Provider } from 'jotai'
import { SSRProvider } from '@fluentui/react-components'
import { IntlProvider } from 'react-intl'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/data' }),
  useCanGoBack: () => false,
  useRouter: () => ({ history: { go: vi.fn() } }),
}))

vi.mock('../src/store.ts', async () => {
  const { atom } = await import('jotai')
  return {
    onlineAtom: atom(true),
    operationsQueueAtom: atom<{ id: string }[]>([]),
  }
})

import { Online } from '../src/components/LayoutProtected/Header/Online.tsx'
import { onlineAtom, operationsQueueAtom } from '../src/store.ts'

describe('online status badge', () => {
  it.each([true, false])(
    'shows the count only when operations are queued (online: %s)',
    (online) => {
      const store = createStore()
      store.set(onlineAtom, online)
      const render = () =>
        renderToStaticMarkup(
          createElement(
            Provider,
            { store },
            createElement(
              SSRProvider,
              null,
              createElement(
                IntlProvider,
                { locale: 'de', defaultLocale: 'de' },
                createElement(Online),
              ),
            ),
          ),
        )

      expect(render()).not.toContain('fui-CounterBadge')

      store.set(operationsQueueAtom, [
        { id: '1', time: '', table: 'places', operation: 'update' },
        { id: '2', time: '', table: 'places', operation: 'update' },
      ])
      const html = render()
      expect(html).toContain('fui-CounterBadge')
      expect(html).toMatch(/fui-CounterBadge[^>]*>2<\/div>/)
    },
  )
})
