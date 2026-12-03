import { afterEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'

vi.mock('virtual:marker-symbol-assets', () => ({
  catalogUrl: '/catalog.json',
  markerShardUrls: ['/shard.json'],
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('retries a failed shard, coalesces concurrent loads, and restores the symbol from Cache Storage after a restart', async () => {
  const entries = new Map<string, Response>()
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async (url: string) => entries.get(url)?.clone(),
      put: async (url: string, response: Response) =>
        entries.set(url, response),
    }),
  })
  const tree = {
    tag: 'svg',
    attr: { viewBox: '0 0 24 24' },
    child: [{ tag: 'path', attr: { d: 'M1 1L2 2' }, child: [] }],
  }
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ MdPlace: tree }))
  vi.stubGlobal('fetch', fetch)
  const registry = await import('../src/modules/markerSymbols.ts')
  await expect(registry.loadMarkerSymbols(['MdPlace'])).rejects.toThrow('503')
  expect(registry.markerSymbol('MdPlace')).toBeUndefined()
  await Promise.all([
    registry.loadMarkerSymbols(['MdPlace']),
    registry.loadMarkerSymbols(['MdUnknown']),
  ])
  expect(registry.markerSymbol('MdUnknown')).toBeUndefined()
  vi.resetModules()
  const restarted = await import('../src/modules/markerSymbols.ts')
  await restarted.loadMarkerSymbols(['MdPlace'])
  const icon = restarted.markerSymbol('MdPlace')!
  expect(
    renderToStaticMarkup(createElement(icon, { className: 'field-marker' })),
  ).toContain('<path d="M1 1L2 2"')
  expect(fetch.mock.calls).toEqual([['/shard.json'], ['/shard.json']])
})
