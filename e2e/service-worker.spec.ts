import { execFileSync } from 'node:child_process'
import { createReadStream, readdirSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { expect, test } from '@playwright/test'

/**
 * The service worker of the production build, run by Chromium on an
 * isolated origin. (app-update.spec.ts drives a synthetic worker through the
 * update flow; these tests run the real one.) The dev server installs no
 * worker, so the app is built and served here instead — the way Netlify
 * serves it, but with `Cache-Control: no-store`: nothing is ever in the
 * browser's HTTP cache, so whatever an offline request returns came from the
 * service worker.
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

// builds the app the worker under test belongs to
const build = () => {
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
}

test.describe('the built service worker', () => {
  let server: Server | undefined
  let origin: string

  test.beforeAll(async () => {
    // the build takes a while
    test.setTimeout(420_000)
    build()
    const started: Server = createServer((request, response) => {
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
      // an app route gets the shell, as on Netlify; offline the worker's
      // navigation fallback answers instead
      const requested = resolve(join(DIST, decodeURIComponent(url.pathname)))
      const path =
        (
          !extname(url.pathname) &&
          !statSync(requested, { throwIfNoEntry: false })
        ) ?
          join(DIST, 'index.html')
        : requested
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
    await new Promise<void>((resolve) =>
      started.listen(0, '127.0.0.1', resolve),
    )
    const address = started.address()
    if (!address || typeof address === 'string')
      throw new Error('Missing fixture port')
    server = started
    origin = `http://127.0.0.1:${address.port}`
  })

  test.afterAll(async () => {
    if (!server) return
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    )
  })

  test('the PostGIS bundle is cached on first use, served offline, and replaced, not accumulated', async ({
    page,
    context,
  }) => {
    test.setTimeout(420_000)
    /**
     * The browser database's PostGIS bundle (20 MB) is not precached; the
     * service worker caches it on first use, in a cache that holds exactly
     * one copy (src/sw.ts). So an offline start no longer depends on the
     * browser's HTTP cache still having the bundle.
     *
     * The bundle is fetched the way PGlite fetches it, with a plain
     * same-origin request from a dedicated web worker.
     */
    const bundleName = readdirSync(join(DIST, 'assets')).find((name) =>
      /^postgis\.tar-.*\.gz$/.test(name),
    )
    if (!bundleName) throw new Error('no PostGIS bundle in the build')
    const bundleBytes = statSync(join(DIST, 'assets', bundleName)).size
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

      const updatingTab = await context.newPage()
      await updatingTab.goto(`${origin}/sw-test?tab=map&__ps_update=1`)
      await expect(updatingTab).toHaveTitle('service worker test')
      await updatingTab.close()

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
      expect(await request(previousUrl)).toMatchObject({
        ok: true,
        status: 200,
      })
      expect(await request(bundleUrl)).toMatchObject({
        error: expect.stringContaining('Failed to fetch'),
      })
    } finally {
      await context.setOffline(false)
    }
  })

  test('a freshly installed app opens offline', async ({ page, context }) => {
    /**
     * The worker is registered while the first page load is already under
     * way, so it does not control that page: whatever the page needs is
     * fetched from the network and is afterwards in the browser's HTTP cache
     * only — never in the worker's. Nothing the app needs to start may be in
     * that position. The icon chunk was: excluded from the precache as a
     * rarely used feature, but the login layout imports it, so a freshly
     * installed app that was reopened offline stopped at "Failed to fetch
     * dynamically imported module". The build now refuses such a chunk
     * (check-precache-closure in vite.config.ts); this is the same thing as
     * the user sees it.
     */
    try {
      // first visit: the page loads, then the worker precaches and claims it
      await page.goto(`${origin}/auth`)
      await expect(page.locator('#email')).toBeVisible()
      await page.waitForFunction(() => !!navigator.serviceWorker.controller)

      // reopened offline — only the worker can answer
      await context.setOffline(true)
      await page.goto(`${origin}/auth`, { waitUntil: 'load' })
      await expect(page.locator('#email')).toBeVisible()

      // A lazy screen not visited online, then the router's root fallback.
      await page.goto(`${origin}/docs/not-a-document`)
      await expect(page.getByText('Sorry. Doc with ID')).toBeVisible()
      await page.goto(`${origin}/missing-route-probe`)
      await expect(
        page.getByText('Sorry. This page does not exist'),
      ).toBeVisible()
    } finally {
      await context.setOffline(false)
    }
  })

  test('a file in the offline-files cache is served offline, as a fetch or an image', async ({
    page,
    context,
  }) => {
    /**
     * OfflineFilesManager fills the 'offline-files' cache with the marked
     * files (src/modules/offlineFiles.ts); the route in src/sw.ts is what
     * makes them open without a network. It answers from that cache only
     * and never stores what it fetches, so unmarking frees the space.
     *
     * A navigation of another origin — an iframe, or <object data={url}> as
     * the browser loads a PDF — is outside the worker. That is why the file
     * view fetches a PDF that is on the device and shows it as an object
     * url when offline (useOfflineObjectUrl).
     */
    const file =
      'https://test.ucarecd.net/0e000000-0000-7000-8000-000000000001/'
    const preview = `${file}-/preview/1600x1600/-/format/auto/-/quality/smart/`
    const uncached =
      'https://ucarecdn.com/0e000000-0000-7000-8000-000000000002/'
    await page.goto(`${origin}/sw-test`)
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    // what the manager stores: the response of a CORS fetch, both domains
    await page.evaluate(
      async ({ file, preview, png }) => {
        const headers = { 'Access-Control-Allow-Origin': '*' }
        const cache = await caches.open('offline-files')
        await cache.put(
          file,
          new Response('%PDF-1.4', {
            headers: { 'Content-Type': 'application/pdf', ...headers },
          }),
        )
        await cache.put(
          preview,
          new Response(png, {
            headers: { 'Content-Type': 'image/png', ...headers },
          }),
        )
      },
      {
        file,
        preview,
        png: new Uint8Array(readFileSync('public/icon_192.png')),
      },
    )

    try {
      // nothing in the browser's HTTP cache, no network: only the worker
      await context.setOffline(true)

      // the way the file view fetches a PDF that is on the device, and the
      // document viewer its file
      expect(
        await page.evaluate(async (file) => {
          const response = await fetch(file)
          return { ok: response.ok, body: await response.text() }
        }, file),
      ).toEqual({ ok: true, body: '%PDF-1.4' })

      // the list thumbnail and the preview of a marked image
      expect(
        await page.evaluate(
          (preview) =>
            new Promise<boolean>((resolve) => {
              const image = new Image()
              image.onload = () => resolve(image.naturalWidth > 0)
              image.onerror = () => resolve(false)
              image.src = preview
            }),
          preview,
        ),
      ).toBe(true)

      // a navigation of another origin is not answered by the worker
      const navigation = page.waitForEvent(
        'requestfailed',
        (request) => request.url() === file,
      )
      await page.evaluate((file) => {
        const frame = document.createElement('iframe')
        frame.src = file
        document.body.appendChild(frame)
      }, file)
      await navigation

      // a file that was never marked has nothing to answer offline
      expect(
        await page.evaluate(async (uncached) => {
          try {
            return (await fetch(uncached)).ok
          } catch {
            return 'failed'
          }
        }, uncached),
      ).toBe('failed')

      // and nothing was stored on the way
      expect(
        await page.evaluate(async () =>
          (await (await caches.open('offline-files')).keys()).map(
            (key) => key.url,
          ),
        ),
      ).toEqual([file, preview])
    } finally {
      await context.setOffline(false)
    }
  })
})
