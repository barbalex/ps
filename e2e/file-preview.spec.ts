import { rmSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  expect,
  test as base,
  chromium,
  type BrowserContext,
  type Page,
} from '@playwright/test'
import {
  psql,
  ensureUser,
  grantRoles,
  ensureProjectFixture,
  login,
} from './helpers.ts'

/**
 * The file preview's document viewer (dev-documentation.md, chapter 25).
 *
 * The viewer's renderer list is the whole list — the library adds none of
 * its own to it — so a format that is not on it shows "No renderer", which
 * is how CSV, HTML and video were lost once. Each format is asserted by what
 * it renders. The file never leaves the browser: page.route answers its URL.
 *
 * Office files go through Microsoft's online viewer: an iframe whose src
 * carries the file's public url, which Microsoft then fetches. The second
 * test asserts what leaves for Microsoft and answers its page with a
 * stand-in, so it needs no network. A note above the preview tells the
 * user; the tests assert it is there for an Office file and not for a
 * text file.
 *
 * The last test needs the service worker, which the dev server does not
 * install. Run it against the production build, as marker-symbols.spec.ts
 * does; in that mode all three run against the build:
 *
 *   npm run build && PS_E2E_BUILT_APP=1 npx playwright test e2e/file-preview.spec.ts
 */

const builtApp = !!process.env.PS_E2E_BUILT_APP
const projectOrigin = 'http://localhost:5176'
const dist = resolve('frontend/dist')

const test = base.extend<{ context: BrowserContext }>({
  // Against the production build, the browser gets the build from a preview
  // server on a free port: this Chromium maps localhost:5176 — which dev auth
  // trusts — to it. Auth, PostgREST and Electric keep their ports, and no
  // other host is reachable: a file's own url only ever comes from the
  // worker's offline-files cache. Without the switch, the dev server serves.
  context: async ({ context }, runTest, testInfo) => {
    if (!builtApp) return runTest(context)
    const { preview } = await import('vite')
    const server = await preview({
      configFile: false,
      root: 'frontend',
      build: { outDir: dist },
      logLevel: 'silent',
      preview: {
        host: '127.0.0.1',
        port: 0,
        headers: { 'Cache-Control': 'no-store' },
      },
    })
    const address = server.httpServer.address()
    if (!address || typeof address === 'string')
      throw new Error('The preview server has no port')
    const profile = testInfo.outputPath('chromium-profile')
    const built = await chromium.launchPersistentContext(profile, {
      baseURL: projectOrigin,
      ignoreHTTPSErrors: true,
      args: [
        '--no-proxy-server',
        `--host-resolver-rules=MAP localhost:5176 127.0.0.1:${address.port}, MAP localhost 127.0.0.1, MAP * ~NOTFOUND`,
      ],
    })
    try {
      await runTest(built)
    } finally {
      await built.close()
      await server.close()
      rmSync(profile, { recursive: true, force: true })
    }
  },
})

const E2E_EMAIL =
  process.env.E2E_EMAIL ?? `e2e-file-preview-${Date.now()}@test.ch`
const E2E_PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-test-password-123'
// the account of this run's own goes with the run; one passed in (E2E_EMAIL)
// is the caller's and stays
const ownAccount = !process.env.E2E_EMAIL
let userId = ''

const E2E_PROJECT_ID = '67000000-0000-7000-8000-000000000001'
const E2E_PLACE_LEVEL_ID = '67000000-0000-7000-8000-000000000002'
const E2E_SUBPROJECT_ID = '67000000-0000-7000-8000-000000000003'
const E2E_PLACE_ID = '67000000-0000-7000-8000-000000000004'

// same-origin: the page can fetch it. Nothing serves it — page.route does.
const fileUrl = (name: string) =>
  `http://localhost:5176/e2e-attachments/${name}`

const viewer = (page: Page) => page.locator('#react-doc-viewer')
const previewUrl = (id: string) =>
  `/data/projects/${E2E_PROJECT_ID}/files/${id}/preview?panes=data`
// the note above an Office file's preview, in the language of the browser —
// English in these runs
const microsoftNote = (page: Page) =>
  page.getByText(/Microsoft.s online service shows this document/)

async function ensureE2eData() {
  userId = await ensureUser({
    email: E2E_EMAIL,
    password: E2E_PASSWORD,
    name: 'E2E File Preview',
  })

  await ensureProjectFixture({
    projectId: E2E_PROJECT_ID,
    projectName: 'e2e_file_preview_project',
    placeLevelId: E2E_PLACE_LEVEL_ID,
    subprojectId: E2E_SUBPROJECT_ID,
    subprojectName: 'e2e_file_preview_subproject',
    placeId: E2E_PLACE_ID,
    placeName: 'e2e file preview population',
  })

  await grantRoles({
    email: E2E_EMAIL,
    userId,
    projectId: E2E_PROJECT_ID,
    role: 'write-all',
    subprojectIds: [E2E_SUBPROJECT_ID],
    placeIds: [E2E_PLACE_ID],
  })
}

// The fixture stays for the next run — project, place and files, as the other
// specs' do. The account of this run does not, nor the offline marks: the
// build-only test sets them when it runs, and a dev run finds none set.
test.afterAll(() => {
  if (!ownAccount || !userId) return
  psql(`BEGIN;
    SET LOCAL electric.syncing = true;

    DELETE FROM project_users
      WHERE auth_user_id = '${userId}' AND email = '${E2E_EMAIL}';
    DELETE FROM users
      WHERE user_id = '${userId}' AND email = '${E2E_EMAIL}';
    UPDATE files SET offline = FALSE
      WHERE file_id IN (${Object.values(offlineFiles)
        .map((file) => `'${file.id}'`)
        .join(', ')});
    UPDATE projects SET files_offline = FALSE
      WHERE project_id = '${E2E_PROJECT_ID}';
    COMMIT;`)
})

type PreviewFile = {
  id: string
  name: string
  mimetype: string
  body: string
  url?: string
}

/**
 * A file row for the test user. It is written under electric.syncing, so the
 * sync delivers it, and upserted, so a leftover of an earlier run cannot
 * differ from what this run expects.
 */
const insertFile = (file: PreviewFile) =>
  psql(`
    SET electric.syncing TO 'true';

    INSERT INTO files (file_id, project_id, name, url, uuid, mimetype, size)
    VALUES (
      '${file.id}', '${E2E_PROJECT_ID}', '${file.name}',
      '${file.url ?? fileUrl(file.name)}', '${file.id}', '${file.mimetype}',
      ${Buffer.byteLength(file.body)}
    )
    ON CONFLICT (file_id) DO UPDATE
      SET name = EXCLUDED.name, url = EXCLUDED.url, mimetype = EXCLUDED.mimetype;
  `)

/** The file's row, its URL answered with the body, and the preview open. */
async function previewFile(page: Page, file: PreviewFile) {
  const url = fileUrl(file.name)
  insertFile(file)
  await page.route(url, (route) =>
    route.fulfill({ contentType: file.mimetype, body: file.body }),
  )
  await page.goto(previewUrl(file.id))
}

const files = {
  text: {
    id: '67000000-0000-7000-8000-000000000005',
    name: 'text.txt',
    mimetype: 'text/plain',
    body: 'e2e plain text',
  },
  markdown: {
    id: '67000000-0000-7000-8000-000000000006',
    name: 'notes.md',
    mimetype: 'text/markdown',
    body: '# e2e heading\n\nsome **bold** text',
  },
  csv: {
    id: '67000000-0000-7000-8000-000000000007',
    name: 'table.csv',
    mimetype: 'text/csv',
    body: 'col a,col b\n1,2\n',
  },
  html: {
    id: '67000000-0000-7000-8000-000000000008',
    name: 'page.html',
    mimetype: 'text/html',
    body: '<p>e2e html body</p>',
  },
  video: {
    id: '67000000-0000-7000-8000-000000000009',
    name: 'clip.mp4',
    mimetype: 'video/mp4',
    body: 'not a real video: only the element is asserted',
  },
  audio: {
    id: '67000000-0000-7000-8000-000000000013',
    name: 'sound.mp3',
    mimetype: 'audio/mpeg',
    body: 'not a real audio file: only the element is asserted',
  },
  // the first bytes of a DOCX container: nothing in the browser parses the
  // file, only its url goes out
  docx: {
    id: '67000000-0000-7000-8000-000000000010',
    name: 'report.docx',
    mimetype:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    body: 'PK\u0003\u0004',
  },
} satisfies Record<string, PreviewFile>

// Uploadcare urls: the worker's offline-files route is what answers them
const offlineFiles = {
  csv: {
    id: '67000000-0000-7000-8000-000000000011',
    name: 'offline.csv',
    mimetype: 'text/csv',
    body: 'a,b\n7,8\n',
    url: 'https://ucarecdn.com/67000000-0000-7000-8000-000000000011/offline.csv',
  },
  html: {
    id: '67000000-0000-7000-8000-000000000012',
    name: 'offline.html',
    mimetype: 'text/html',
    body: '<p>e2e offline html</p>',
    url: 'https://ucarecdn.com/67000000-0000-7000-8000-000000000012/offline.html',
  },
} satisfies Record<string, PreviewFile>

test.describe('file preview', () => {
  test('every format on the renderer list renders', async ({ page }) => {
    await ensureE2eData()
    await login(page, E2E_EMAIL, E2E_PASSWORD)

    // the first visit triggers the initial sync into the local database:
    // the preview shows once it is done
    await test.step('text', async () => {
      await previewFile(page, files.text)
      await expect(viewer(page)).toContainText('e2e plain text', {
        timeout: 120_000,
      })
      // a file the viewer renders itself has no note
      await expect(microsoftNote(page)).toHaveCount(0)
    })

    await test.step('Markdown', async () => {
      await previewFile(page, files.markdown)
      await expect(viewer(page).locator('h1')).toHaveText('e2e heading')
    })

    await test.step('CSV', async () => {
      await previewFile(page, files.csv)
      const table = viewer(page).locator('table')
      await expect(table).toBeVisible()
      await expect(table).toContainText('col a')
      await expect(table).toContainText('2')
    })

    await test.step('HTML', async () => {
      await previewFile(page, files.html)
      const frame = viewer(page).locator('iframe')
      // fully sandboxed: no scripts, no access to the app's origin
      await expect(frame).toHaveAttribute('sandbox', '')
      const content = page.frameLocator('#react-doc-viewer iframe')
      await expect(content.getByText('e2e html body')).toBeVisible()
    })

    await test.step('video', async () => {
      await previewFile(page, files.video)
      // streamed from the url, not downloaded first
      await expect(viewer(page).locator('video')).toHaveAttribute(
        'src',
        fileUrl(files.video.name),
      )
    })

    await test.step('audio', async () => {
      await previewFile(page, files.audio)
      const audio = viewer(page).locator('audio')
      await expect(audio).toHaveAttribute('controls', '')
      // the control is centred in the viewer's area: the renderer stretches
      // to it, embedded in the page too
      const [control, area] = await Promise.all([
        audio.boundingBox(),
        viewer(page).boundingBox(),
      ])
      if (!control || !area) throw new Error('the audio control has no box')
      expect(
        Math.abs(control.y + control.height / 2 - (area.y + area.height / 2)),
      ).toBeLessThan(2)
    })
  })

  // An Office file is shown by Microsoft's online viewer: the library puts
  // the file's url into the src of an iframe, and Microsoft fetches the file
  // — the browser does not send it. Microsoft's page is answered with a
  // stand-in: what leaves for Microsoft is asserted, and no network is
  // needed. Against the build the worker controls the page by then, and
  // lets the foreign iframe through.
  test("an Office file opens in Microsoft's viewer, which receives the file's url", async ({
    page,
  }) => {
    await ensureE2eData()
    const microsoft: string[] = []
    await page.route('https://view.officeapps.live.com/**', (route) => {
      microsoft.push(route.request().url())
      return route.fulfill({
        contentType: 'text/html',
        body: "<p>e2e stand-in for Microsoft's viewer</p>",
      })
    })
    const fetched: string[] = []
    page.on('request', (request) => fetched.push(request.url()))
    await login(page, E2E_EMAIL, E2E_PASSWORD)
    if (builtApp)
      await page.waitForFunction(() => !!navigator.serviceWorker.controller)

    await previewFile(page, files.docx)

    // said above the document: Microsoft's service shows it and fetches it
    await expect(microsoftNote(page)).toBeVisible()
    // and the document fills the area below the note — sized by its
    // content, an iframe is 150px, which is what it was
    const [note, iframe] = await Promise.all([
      microsoftNote(page).boundingBox(),
      viewer(page).locator('#msdoc-iframe').boundingBox(),
    ])
    if (!note || !iframe) throw new Error('the note or the iframe has no box')
    expect(iframe.height).toBeGreaterThan(300)
    expect(iframe.y).toBeGreaterThanOrEqual(note.y + note.height)
    const src =
      'https://view.officeapps.live.com/op/embed.aspx?src=http%3A%2F%2Flocalhost%3A5176%2Fe2e-attachments%2Freport.docx'
    // as above: the first visit waits for the initial sync
    await expect(viewer(page).locator('#msdoc-iframe')).toHaveAttribute(
      'src',
      src,
      { timeout: 120_000 },
    )
    await expect(
      page
        .frameLocator('#msdoc-iframe')
        .getByText("e2e stand-in for Microsoft's viewer"),
    ).toBeVisible()
    expect(microsoft).toContain(src)
    // no request of this browser fetched the file
    expect(fetched).not.toContain(fileUrl(files.docx.name))
  })

  // Offline files (offline-files-proposal.md): the worker's route answers
  // what a controlled page fetches from the 'offline-files' cache. The
  // viewer's fetches are such requests — a file marked offline previews
  // with no network. Against the build only: the dev server has no worker.
  test('files marked offline render from the device', async ({ page }) => {
    test.skip(!builtApp, 'Needs the service worker of the production build')
    await ensureE2eData()
    for (const file of Object.values(offlineFiles)) insertFile(file)
    // the project's switch and the files' marks, as a writer sets them
    psql(`
      SET electric.syncing TO 'true';

      UPDATE projects SET files_offline = TRUE
      WHERE project_id = '${E2E_PROJECT_ID}';

      UPDATE files SET offline = TRUE
      WHERE file_id IN (${Object.values(offlineFiles)
        .map((file) => `'${file.id}'`)
        .join(', ')});
    `)

    await page.goto('/auth')
    await page.waitForFunction(
      () => !!navigator.serviceWorker.controller,
      null,
      { timeout: 120_000 },
    )
    // what the marking does: the files' copies in the device's cache. Put
    // there by hand and before the first load of the signed-in app — the
    // OfflineFilesManager drops cache entries of files that are not marked.
    await page.evaluate(async (copies) => {
      const cache = await caches.open('offline-files')
      for (const copy of copies)
        await cache.put(
          copy.url,
          new Response(copy.body, {
            headers: { 'content-type': copy.mimetype },
          }),
        )
    }, Object.values(offlineFiles))
    await login(page, E2E_EMAIL, E2E_PASSWORD)

    await page.goto(previewUrl(offlineFiles.csv.id))
    await expect(viewer(page).locator('table')).toContainText('7', {
      timeout: 120_000,
    })

    await page.goto(previewUrl(offlineFiles.html.id))
    await expect(
      page
        .frameLocator('#react-doc-viewer iframe')
        .getByText('e2e offline html'),
    ).toBeVisible({ timeout: 120_000 })
  })
})
