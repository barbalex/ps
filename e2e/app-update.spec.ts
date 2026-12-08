import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { expect, test } from '@playwright/test'

// Vite dev mode doesn't install a worker. Serve revisions on an isolated
// origin so Chromium exercises real install, activation and offline navigation.
test('updating loads the new page during worker installation and preserves offline data', async ({
  page,
  context,
}) => {
  const helper = stripTypeScriptTypes(
    readFileSync('src/components/VersionCheck/prepareAppUpdate.ts', 'utf8'),
  )
  let version = 1
  // the network does not hold the new page (yet)
  let unreachable = false
  let releaseInstall: (() => void) | undefined
  let installRequestSeen: (() => void) | undefined
  const installRequested = new Promise<void>((resolve) => {
    installRequestSeen = resolve
  })
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (req.url === '/install-block') {
      releaseInstall = () => res.end('ready')
      installRequestSeen?.()
      return
    }
    if (req.url === '/update.js') {
      res.setHeader('Content-Type', 'text/javascript')
      return res.end(helper)
    }
    if (req.url === '/sw.js') {
      res.setHeader('Content-Type', 'text/javascript')
      return res.end(`
        const build = ${version}
        self.addEventListener('install', e => e.waitUntil((async () => {
          const cache = await caches.open('shell-' + build)
          await cache.addAll(['/', '/update.js'])
          ${version === 2 ? "await fetch('/install-block')" : ''}
        })()))
        self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))
        self.addEventListener('message', e => {
          if (e.data?.type === 'SKIP_WAITING') e.waitUntil(self.skipWaiting())
          else e.ports[0]?.postMessage(build)
        })
        self.addEventListener('fetch', e => {
          const shell = caches.open('shell-' + build)
          if (e.request.mode === 'navigate' && !new URL(e.request.url).searchParams.has('__ps_update')) e.respondWith(shell.then(c => c.match('/')))
          else if (e.request.url.endsWith('/update.js')) e.respondWith(shell.then(c => c.match('/update.js')))
        })
      `)
    }
    if (unreachable && req.url?.startsWith('/index.html?update=')) {
      res.statusCode = 503
      return res.end()
    }
    res.setHeader('Content-Type', 'text/html')
    res.end(`<h1>Version ${version}</h1>
      <button onclick="update()">Update</button>
      <script type="module">
        import {prepareAppUpdate, updateOfflineShell} from '/update.js'
        navigator.serviceWorker.register('/sw.js')
        if (new URL(location.href).searchParams.has('__ps_update')) {
          updateOfflineShell()
        }
        window.update = async () => {
          try { await prepareAppUpdate() }
          catch { document.querySelector('button').textContent = 'Retry' }
        }
      </script>`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (!address || typeof address === 'string')
      throw new Error('Missing fixture port')
    await page.goto(`http://127.0.0.1:${address.port}/project?tab=map#places`)
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await page.evaluate(async () =>
      (await caches.open('offline-files')).put(
        '/saved',
        new Response('attachment'),
      ),
    )

    // Hold the new worker in its install event. The old worker remains in
    // control, but the update must boot a fresh JS realm and preserve the route.
    version = 2
    await page.evaluate(() => Reflect.set(window, 'oldAppSingleton', true))
    await page.getByRole('button', { name: 'Update' }).click()
    await expect(page.getByRole('heading')).toHaveText('Version 2')
    expect(await page.evaluate(() => 'oldAppSingleton' in window)).toBe(false)
    const url = new URL(page.url())
    expect([url.pathname, url.searchParams.get('tab'), url.hash]).toEqual([
      '/project',
      'map',
      '#places',
    ])
    await installRequested
    expect(
      await page.evaluate(
        async () =>
          (await navigator.serviceWorker.getRegistration())?.installing?.state,
      ),
    ).toBe('installing')
    expect(
      await page.evaluate(async () => (await caches.match('/saved'))?.text()),
    ).toBe('attachment')

    // The replacement can finish and take control after the new page is
    // already running, and the existing offline cache remains available.
    releaseInstall?.()
    await expect(page.getByRole('heading')).toHaveText('Version 2')
    await page.waitForFunction(
      async () =>
        (await navigator.serviceWorker.getRegistration())?.installing === null,
      undefined,
      { timeout: 10_000 },
    )
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            new Promise((resolve) => {
              const channel = new MessageChannel()
              const timeout = setTimeout(() => resolve(null), 1000)
              channel.port1.onmessage = (event) => {
                clearTimeout(timeout)
                resolve(event.data)
              }
              navigator.serviceWorker.controller?.postMessage('get-version', [
                channel.port2,
              ])
            }),
        ),
      )
      .toBe(2)
    expect(await page.evaluate(() => caches.has('shell-2'))).toBe(true)

    // the new page is not reachable: nothing is let go, the old version stays
    version = 3
    unreachable = true
    await page.getByRole('button', { name: 'Update' }).click()
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
    expect(
      await page.evaluate(() => !!navigator.serviceWorker.controller),
    ).toBe(true)

    // so the old version still opens offline, with its offline files
    await page.evaluate(() => {
      const current = new URL(location.href)
      current.searchParams.delete('__ps_update')
      history.replaceState(null, '', current)
    })
    await context.setOffline(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('heading')).toHaveText('Version 2')
    expect(
      await page.evaluate(async () => (await caches.match('/saved'))?.text()),
    ).toBe('attachment')

    // reachable again: the update goes through
    await context.setOffline(false)
    unreachable = false
    await page.getByRole('button', { name: 'Update' }).click()
    await expect(page.getByRole('heading')).toHaveText('Version 3')
  } finally {
    await context.setOffline(false)
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    )
  }
})
