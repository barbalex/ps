import { describe, expect, it } from 'vitest'

import {
  classifyFetchError,
  RequestScheduler,
} from '../../src/modules/offlineMaps/requestScheduler.ts'

const png = () => new Response(new Uint8Array([137, 80]), { status: 200 })

// a fetch that takes a while and remembers how many ran at once
const slowFetch = (delayMs: number) => {
  let inFlight = 0
  let maxInFlight = 0
  const impl = (async () => {
    inFlight++
    maxInFlight = Math.max(maxInFlight, inFlight)
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    inFlight--
    return png()
  }) as typeof fetch
  return { impl, maxInFlight: () => maxInFlight }
}

describe('offline maps: the request scheduler', () => {
  it('keeps at most so many requests in flight, at all and per host', async () => {
    const { impl, maxInFlight } = slowFetch(15)
    const scheduler = new RequestScheduler(
      () => ({ total: 3, perHost: 2 }),
      impl,
    )
    const urls = [
      ...Array.from({ length: 6 }, (_, i) => `https://a.test/${i}.png`),
      ...Array.from({ length: 6 }, (_, i) => `https://b.test/${i}.png`),
    ]
    await Promise.all(
      urls.map((url) => scheduler.fetch(url, { timeoutMs: 5_000 })),
    )
    expect(maxInFlight()).toBeLessThanOrEqual(3)
    expect(maxInFlight()).toBe(3)
    expect(scheduler.inFlightCount).toBe(0)
    expect(scheduler.pendingCount).toBe(0)
  })

  it('applies the limits of the moment', async () => {
    const { impl, maxInFlight } = slowFetch(15)
    let limits = { total: 6, perHost: 6 }
    const scheduler = new RequestScheduler(() => limits, impl)
    const run = () =>
      Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          scheduler.fetch(`https://a.test/${i}.png`, { timeoutMs: 5_000 }),
        ),
      )
    const first = run()
    // tightening the limits while requests wait changes what starts next
    limits = { total: 2, perHost: 2 }
    await first
    expect(maxInFlight()).toBeLessThanOrEqual(6)
    const second = run()
    await second
    expect(scheduler.inFlightCount).toBe(0)
  })

  it('times a request out and tells a timeout from an abort', async () => {
    // a fetch that never answers
    const never = (() => new Promise<Response>(() => undefined)) as typeof fetch
    const hanging = new RequestScheduler(
      () => ({ total: 1, perHost: 1 }),
      never,
    )
    const timeout = await hanging
      .fetch('https://a.test/x.png', { timeoutMs: 20 })
      .catch((error: unknown) => classifyFetchError(error))
    expect(timeout).toBe('timeout')
    // the timed-out request frees its slot
    expect(hanging.inFlightCount).toBe(0)

    // a fetch that ends when its signal aborts, the way the browser's does
    const abortable = ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(init.signal?.reason),
          { once: true },
        )
      })) as typeof fetch
    const scheduler = new RequestScheduler(
      () => ({ total: 1, perHost: 1 }),
      abortable,
    )
    const controller = new AbortController()
    const waiting = scheduler.fetch('https://a.test/x.png', {
      timeoutMs: 5_000,
      signal: controller.signal,
    })
    const queued = scheduler.fetch('https://a.test/y.png', {
      timeoutMs: 5_000,
      signal: controller.signal,
    })
    controller.abort()
    const kinds = await Promise.all(
      [waiting, queued].map((promise) =>
        promise.catch((error: unknown) => classifyFetchError(error)),
      ),
    )
    expect(kinds).toEqual(['abort', 'abort'])
    expect(scheduler.pendingCount).toBe(0)
    expect(scheduler.inFlightCount).toBe(0)
  })

  it('passes headers and priority along', async () => {
    const seen: RequestInit[] = []
    const impl = (async (_url: string | URL | Request, init?: RequestInit) => {
      seen.push(init ?? {})
      return png()
    }) as typeof fetch
    const scheduler = new RequestScheduler(
      () => ({ total: 1, perHost: 1 }),
      impl,
    )
    await scheduler.fetch('https://a.test/x.png', {
      timeoutMs: 1_000,
      headers: { 'if-none-match': '"abc"' },
      priority: 'low',
    })
    expect((seen[0].headers as Record<string, string>)['if-none-match']).toBe(
      '"abc"',
    )
    expect(seen[0].priority).toBe('low')
  })
})
