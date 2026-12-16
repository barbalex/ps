import { afterEach, expect, it, vi } from 'vitest'

import { isOnline } from '../src/modules/isOnline.ts'

// isOnline takes the api's address from constants, which reads window for the host
vi.mock('../src/modules/constants.ts', () => ({
  constants: { getPostgrestUri: () => 'http://api.test' },
}))

const answerWith = (status: number) => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

afterEach(() => {
  vi.unstubAllGlobals()
})

it('asks the api what it allows on a table, without credentials', async () => {
  const fetch = answerWith(200)
  await isOnline()
  const [url, init] = fetch.mock.calls[0]
  expect(url).toBe('http://api.test/projects')
  expect(init.method).toBe('OPTIONS')
  expect(init.headers).toBeUndefined()
  expect(init.signal).toBeInstanceOf(AbortSignal)
})

it('is online on any answer below 500', async () => {
  answerWith(200)
  expect(await isOnline()).toBe(true)
  answerWith(204)
  expect(await isOnline()).toBe(true)
  answerWith(404)
  expect(await isOnline()).toBe(true)
})

it('is offline when nothing answers', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
  )
  expect(await isOnline()).toBe(false)
})

it('is offline when the api cannot serve', async () => {
  answerWith(500)
  expect(await isOnline()).toBe(false)
  answerWith(502)
  expect(await isOnline()).toBe(false)
  answerWith(504)
  expect(await isOnline()).toBe(false)
})
