import { execFileSync } from 'node:child_process'
import { createReadStream, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { expect, test } from '@playwright/test'

/**
 * The browser database's PostGIS bundle (20 MB) is not precached; the
 * service worker caches it on first use, in a cache that holds exactly one
 * copy (src/sw.ts). So an offline start no longer depends on the browser's
 * HTTP cache still having the bundle.
 *
 * The dev server installs no worker. This builds the app, serves the
 * production build on an isolated origin and lets Chromium run the real
 * service worker — the way app-update.spec.ts tests the update. Everything
 * is served with `Cache-Control: no-store`, so nothing is ever in the
 * browser's HTTP cache: whatever an offline request returns came from the
 * service worker. The bundle is fetched the way PGlite fetches it, with a
 * plain same-origin request from a dedicated web worker.
 *
 * Needs no dev stack, only the build.
 */

const DIST = resolve('frontend/dist')
const types: Record<string, string> = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

// a stand-in for the bundle of an earlier app version: the route goes by
// the name, not the size
const PREVIOUS_BUNDLE = '/assets/postgis.tar-0000000000000000_previous.gz'

// asks for a url the way PGlite does, and reports status and byte count
const WORKER_SOURCE = `self.onmessage = async (event) => {
  try {
    const response = await fetch(event.data, { credentials: 'same-origin' })
    const blob = await response.blob()
    self.postMessage({ ok: response.ok, status: response.status, size: blob.size })
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}`

// the first navigation is not controlled yet, so the service worker's
// index.html fallback does not apply and this page is what loads
const PAGE = `<!doctype html><title>service worker test</title>
<script>
  window.ready = navigator.serviceWorker
    .register('/sw.js', { scope: '/' })
    .then(() => navigator.serviceWorker.ready)
    .then(() => true)
  // one worker for the whole test: its script is fetched with the first
  // request, while still online
  let worker
  window.request = (url) =>
    new Promise((resolve) => {
      worker ??= new Worker('/sw-test-worker.js')
      worker.onmessage = (event) => resolve(event.data)
      worker.onerror = (event) =>
        resolve({ error: event.message ?? 'the worker did not start' })
      worker.postMessage(url)
    })
</script>`

test('the PostGIS bundle is cached on first use, served offline, and replaced, not accumulated', async ({
  page,
  context,
}) => {
  test.setTimeout(420_000)
  // the worker under test is the one the build produces
  try {
    execFileSync('npm', ['run', 'build'], {
      encoding: 'utf8',
      timeout: 240_000,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    const output = error as { stdout?: string; stderr?: string }
    throw new Error(
      `npm run build failed:\n${output.stderr ?? ''}${output.stdout ?? ''}`,
      { cause: error },
    )
  }

  const bundleName = readdirSync(join(DIST, 'assets')).find((name) =>
    /^postgis\.tar-.*\.gz$/.test(name),
  )
  if (!bundleName) throw new Error('no PostGIS bundle in the build')
  const bundleBytes = statSync(join(DIST, 'assets', bundleName)).size

  const server: Server = createServer((request, response) => {
    // nothing in the browser's HTTP cache: offline means the service worker
    response.setHeader('Cache-Control', 'no-store')
    const url = new URL(request.url ?? '/', 'http://localhost')
    const send = (type: string, body: string | Buffer) => {
      response.setHeader('Content-Type', type)
      response.end(body)
    }
    if (url.pathname === '/sw-test') return send('text/html', PAGE)
    if (url.pathname === '/sw-test-worker.js')
      return send('text/javascript', WORKER_SOURCE)
    if (url.pathname === PREVIOUS_BUNDLE)
      return send('application/gzip', 'the bundle of an earlier version')
    if (url.pathname === '/not-cached.txt')
      return send('text/plain', 'neither precached nor routed')
    const path = resolve(join(DIST, decodeURIComponent(url.pathname)))
    if (
      !path.startsWith(DIST + sep) ||
      !statSync(path, { throwIfNoEntry: false })?.isFile()
    ) {
      response.statusCode = 404
      return send('text/plain', 'not found')
    }
    response.setHeader(
      'Content-Type',
      types[extname(path)] ?? 'application/octet-stream',
    )
    createReadStream(path).pipe(response)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string')
    throw new Error('Missing fixture port')
  const origin = `http://127.0.0.1:${address.port}`
  const bundleUrl = `${origin}/assets/${bundleName}`
  const previousUrl = `${origin}${PREVIOUS_BUNDLE}`

  // what the service worker holds for the PostGIS bundle, and where
  const cachedBundles = async () =>
    page.evaluate(async () => {
      const names = (await caches.keys()).filter((name) =>
        /postgis/i.test(name),
      )
      const postgis = await caches.open('pglite-postgis')
      const coldChunks = await caches.open('assets-on-first-use')
      return {
        names,
        postgis: (await postgis.keys()).map((key) => key.url),
        // the route must not have ended up in the cold-chunk cache
        coldChunks: (await coldChunks.keys())
          .map((key) => key.url)
          .filter((url) => /postgis/i.test(url)),
      }
    })
  const request = (url: string) =>
    page.evaluate(
      (url) =>
        (
          window as unknown as { request: (url: string) => Promise<unknown> }
        ).request(url),
      url,
    )

  try {
    await page.goto(`${origin}/sw-test`)
    // install, precache, and take control of the page
    await page.evaluate(
      () => (window as unknown as { ready: Promise<boolean> }).ready,
    )
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)

    // first use: from the network, and into the service worker's cache
    expect(await request(bundleUrl)).toEqual({
      ok: true,
      status: 200,
      size: bundleBytes,
    })
    await expect
      .poll(() => cachedBundles(), { timeout: 60_000 })
      .toEqual({
        names: ['pglite-postgis'],
        postgis: [bundleUrl],
        coldChunks: [],
      })

    // offline: nothing is in the HTTP cache, so this is the service worker
    await context.setOffline(true)
    expect(await request(bundleUrl)).toEqual({
      ok: true,
      status: 200,
      size: bundleBytes,
    })
    // and the emulation does bite where the service worker has nothing
    expect(await request(`${origin}/not-cached.txt`)).toMatchObject({
      error: expect.stringContaining('Failed to fetch'),
    })
    await context.setOffline(false)

    // a new bundle (a dependency upgrade) takes the old one's place
    expect(await request(previousUrl)).toEqual({
      ok: true,
      status: 200,
      size: 'the bundle of an earlier version'.length,
    })
    await expect
      .poll(() => cachedBundles(), { timeout: 60_000 })
      .toEqual({
        names: ['pglite-postgis'],
        postgis: [previousUrl],
        coldChunks: [],
      })
    await context.setOffline(true)
    expect(await request(previousUrl)).toMatchObject({ ok: true, status: 200 })
    expect(await request(bundleUrl)).toMatchObject({
      error: expect.stringContaining('Failed to fetch'),
    })
  } finally {
    await context.setOffline(false)
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    )
  }
})
