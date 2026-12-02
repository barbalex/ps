// Fetches tile requests through a queue: at most so many in flight at all and
// so many per host, each with a timeout. One pan starts 20–60 tile requests;
// over HTTP/2 they all leave at once and can starve the sync on a weak link —
// here they wait instead, and a tile whose element left the map is aborted.

export type FetchLimits = { total: number; perHost: number }

export type ScheduledFetchOptions = {
  timeoutMs: number
  signal?: AbortSignal
  priority?: 'low' | 'high'
  headers?: HeadersInit
  // the browser's cache: a download leaves it alone
  cache?: RequestCache
}

export type FetchErrorKind = 'timeout' | 'abort' | 'network-error'

// why a scheduled fetch rejected
export const classifyFetchError = (error: unknown): FetchErrorKind => {
  if (error instanceof DOMException) {
    if (error.name === 'TimeoutError') return 'timeout'
    if (error.name === 'AbortError') return 'abort'
  }
  return 'network-error'
}

type Waiter = {
  host: string
  resolve: () => void
  reject: (error: unknown) => void
  onAbort?: () => void
}

export class RequestScheduler {
  private inFlightTotal = 0
  private inFlightByHost = new Map<string, number>()
  private waiters: Waiter[] = []

  constructor(
    private limits: () => FetchLimits,
    private fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args),
  ) {}

  get pendingCount() {
    return this.waiters.length
  }

  get inFlightCount() {
    return this.inFlightTotal
  }

  private canStart(host: string) {
    const { total, perHost } = this.limits()
    return (
      this.inFlightTotal < total &&
      (this.inFlightByHost.get(host) ?? 0) < perHost
    )
  }

  private take(host: string) {
    this.inFlightTotal++
    this.inFlightByHost.set(host, (this.inFlightByHost.get(host) ?? 0) + 1)
  }

  // gives a slot back and wakes the first waiter that fits
  private release(host: string) {
    this.inFlightTotal--
    const left = (this.inFlightByHost.get(host) ?? 1) - 1
    if (left > 0) this.inFlightByHost.set(host, left)
    else this.inFlightByHost.delete(host)
    const index = this.waiters.findIndex((waiter) => this.canStart(waiter.host))
    if (index < 0) return
    const [waiter] = this.waiters.splice(index, 1)
    this.take(waiter.host)
    waiter.resolve()
  }

  private acquire(host: string, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    if (this.canStart(host)) {
      this.take(host)
      return Promise.resolve()
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = { host, resolve, reject }
      waiter.onAbort = () => {
        const index = this.waiters.indexOf(waiter)
        if (index >= 0) this.waiters.splice(index, 1)
        reject(signal?.reason)
      }
      this.waiters.push(waiter)
      signal?.addEventListener('abort', waiter.onAbort, { once: true })
    })
  }

  async fetch(url: string, options: ScheduledFetchOptions): Promise<Response> {
    const host = new URL(url).host
    const controller = new AbortController()
    const forward = () => controller.abort(options.signal?.reason)
    if (options.signal?.aborted) forward()
    else options.signal?.addEventListener('abort', forward, { once: true })
    const timer = setTimeout(
      () => controller.abort(new DOMException('Timeout', 'TimeoutError')),
      options.timeoutMs,
    )
    let granted = false
    try {
      await this.acquire(host, options.signal)
      granted = true
      const init: RequestInit = {
        signal: controller.signal,
        headers: options.headers,
      }
      if (options.priority) init.priority = options.priority
      if (options.cache) init.cache = options.cache
      if (controller.signal.aborted) throw controller.signal.reason
      // the fetch is raced against its abort, so a timeout holds even where
      // the request itself ignores the signal
      const aborted = new Promise<never>((_, reject) => {
        controller.signal.addEventListener(
          'abort',
          () => reject(controller.signal.reason),
          { once: true },
        )
      })
      return await Promise.race([this.fetchImpl(url, init), aborted])
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', forward)
      if (granted) this.release(host)
    }
  }
}
