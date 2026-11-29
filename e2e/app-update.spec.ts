import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { expect, test } from '@playwright/test'

// Vite dev mode doesn't install a worker. Serve revisions on an isolated
// origin so Chromium exercises real install, activation and offline navigation.
test('updating reloads straight into the new page, and keeps the old worker offline and when the new page is not reachable', async ({
  page,
  context,
}) => {
  const helper = stripTypeScriptTypes(
    readFileSync('src/components/VersionCheck/prepareAppUpdate.ts', 'utf8'),
  )
  let version = 1
  // the network does not hold the new page (yet)
  let unreachable = false
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (req.url === '/update.js') {
      res.setHeader('Content-Type', 'text/javascript')
      return res.end(helper)
    }
    if (req.url === '/sw.js') {
      res.setHeader('Content-Type', 'text/javascript')
      return res.end(`
        self.addEventListener('install', e => e.waitUntil(
          caches.open('shell-${version}').then(c => c.addAll(['/', '/update.js']))
        ))
        self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))
        self.addEventListener('fetch', e => {
          const shell = caches.open('shell-${version}')
          if (e.request.mode === 'navigate') e.respondWith(shell.then(c => c.match('/')))
          else if (e.request.url.endsWith('/update.js')) e.respondWith(shell.then(c => c.match('/update.js')))
        })
      `)
    }
    if (unreachable) {
      res.statusCode = 503
      return res.end()
    }
    res.setHeader('Content-Type', 'text/html')
    res.end(`<h1>Version ${version}</h1>
      <button onclick="update()">Update</button>
      <script type="module">
        import {prepareAppUpdate} from '/update.js'
        navigator.serviceWorker.register('/sw.js')
        window.update = async () => {
          try { await prepareAppUpdate(navigator.serviceWorker); location.reload() }
          catch { document.querySelector('button').textContent = 'Retry' }
        }
      </script>`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (!address || typeof address === 'string')
      throw new Error('Missing fixture port')
    await page.goto(`http://127.0.0.1:${address.port}`)
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await page.evaluate(async () =>
      (await caches.open('offline-files')).put(
        '/saved',
        new Response('attachment'),
      ),
    )

    // the new page is reachable: the old worker goes, the reload takes the
    // new page from the network, and the page's own registration brings a
    // worker for the new version back
    version = 2
    await page.getByRole('button', { name: 'Update' }).click()
    await expect(page.getByRole('heading')).toHaveText('Version 2')
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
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
