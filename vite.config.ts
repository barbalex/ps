import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import svgr from 'vite-plugin-svgr'
import formatjs from '@formatjs/vite-plugin'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import babel from '@rolldown/plugin-babel'
import {
  markerAssetDir,
  markerSymbolAssets,
} from './scripts/marker-symbol-assets.mjs'

const pkg = JSON.parse(readFileSync('./package.json', 'utf8'))

// Files kept out of the precache on purpose (globIgnores of the workbox
// options below). Apart from version.json they are assets of lazily loaded
// features. Such a chunk must only ever be reached lazily — through a
// dynamic import or a URL fetched at run time. A precached chunk that
// STATICALLY imports one cannot run until the network delivers it, which is
// exactly what is missing offline. The build refuses to produce that
// (check-precache-closure below).
//
// Not in the list, deliberately: the document viewer of the file preview
// (chunk Viewer-*.js, 60 KB). Nothing precached imports it any more, so it
// could be a cold chunk — but a text file marked offline is previewed on a
// freshly installed app too, before any preview was ever opened online. The
// viewer stays in the precache for it.
//
// The PDF engine of the same library is a chunk of its own, and in the
// list: the app shows no PDF through the viewer (PDFs are a native
// <object>), so nothing precached reaches it. Its two decoders go with it.
const precacheIgnores = [
  'version.json',
  `${markerAssetDir}/**`,
  // the spreadsheet library of the imports and exports (src/modules/spreadsheet.ts)
  'assets/hucre-*.js',
  // CodeMirror, see src/components/shared/SqlEditorField.tsx
  'assets/SqlEditorFieldEditor-*.js',
  'assets/gdal3WebAssembly-*',
  'assets/vectorUpload.worker-*.js',
  'assets/PDFRendererBody-*.js',
  'assets/jbig2-*.wasm',
  'assets/openjpeg-*.wasm',
]

// What each chunk of the bundle imports statically, its entry chunks, and
// where the bundle is written — collected once the bundle is final, judged
// once the service worker is written (check-precache-closure below)
const staticImports = new Map<string, readonly string[]>()
const entryChunks = new Set<string>()
const oversizedMdChunks = new Set<string>()
let outDir = ''

// https://vitejs.dev/config/
export default defineConfig({
  // bundle-time version for the (opt-in) error telemetry payload;
  // declared in src/vite-env.d.ts
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    port: 5176,
    // Fail loudly instead of drifting to 5177+: the auth server's CORS
    // allowlist only trusts localhost:5176, so a drifted port breaks login.
    strictPort: true,
    // host: '0.0.0.0',
  },
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [
    markerSymbolAssets(),
    // Please make sure that '@tanstack/router-plugin' is passed before '@vitejs/plugin-react'
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
      codeSplittingOptions: {
        // Keep screens lazy without precaching a separate fallback wrapper per route.
        defaultBehavior: [
          ['component', 'notFoundComponent'],
          ['errorComponent'],
        ],
      },
      routeFileIgnorePrefix: '-',
    }),
    react(),
    // React Compiler only for builds: the babel pass is the heaviest
    // per-module transform and saturates the dev pipeline on full-graph
    // reloads (module requests then hang forever).
    ...(process.env.NODE_ENV === 'production' ?
      [babel({ presets: [reactCompilerPreset()] })]
    : []),
    formatjs({
      idInterpolationPattern: '[sha512:contenthash:base64:6]',
      ast: true,
    }),
    svgr(),
    // the version-check banner (src/components/VersionCheck) fetches
    // /version.json to compare the deployed version against the running
    // bundle. The file must never be cached — neither by the service
    // worker (globIgnores in the workbox options below) nor by Netlify
    // (headers in netlify.toml).
    {
      name: 'emit-version-json',
      apply: 'build',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'version.json',
          source: JSON.stringify({
            version: pkg.version,
            versionDate: pkg.versionDate,
          }),
        })
      },
    },
    // The precache must be closed under static imports: see precacheIgnores.
    // The bundle is gone by the time vite-plugin-pwa writes the worker, so
    // this remembers each chunk's static imports once the bundle is final
    // (chunk.imports, from the bundler — in writeBundle, because later build
    // steps still delete chunks) and judges afterwards, against the manifest
    // Workbox actually produced — not a second reading of the glob patterns.
    // It fails the build — here and on Netlify — instead of shipping an app
    // that cannot start offline.
    {
      name: 'check-precache-closure',
      apply: 'build',
      configResolved(config) {
        outDir = config.build.outDir
      },
      writeBundle(_options, bundle) {
        for (const file of Object.values(bundle ?? {})) {
          if (file.type === 'chunk') {
            staticImports.set(file.fileName, file.imports)
            if (file.isEntry) entryChunks.add(file.fileName)
            // Named imports of UI icons are fine. A namespace lookup retained
            // the entire ~1.9 MB module; guard its contribution, not the
            // chunk's filename (or unrelated modules that share the chunk).
            for (const [id, module] of Object.entries(file.modules)) {
              if (
                /\/react-icons\/md\/index\.[mc]?js$/.test(id) &&
                module.renderedLength > 512_000
              ) {
                oversizedMdChunks.add(file.fileName)
              }
            }
          }
        }
      },
      closeBundle: {
        // after vite-plugin-pwa's own closeBundle, which writes the worker
        order: 'post',
        handler() {
          const worker = readFileSync(join(outDir, 'sw.js'), 'utf8')
          const precached = new Set(
            [...worker.matchAll(/"url":"([^"]+)"/g)].map((match) => match[1]),
          )
          for (const url of precached) {
            if (
              url.startsWith(`${markerAssetDir}/`) ||
              oversizedMdChunks.has(url)
            ) {
              throw new Error(
                `Marker symbol catalog, shards and full icon namespace must not be precached: ${url}`,
              )
            }
          }
          // A misread manifest would leave nothing precached, and this check
          // passes silently: the app's entry chunk is always precached, so
          // its absence means the check itself is broken.
          if ([...entryChunks].some((fileName) => !precached.has(fileName))) {
            throw new Error(
              `check-precache-closure: the entry chunk ${[...entryChunks].join(', ')} is not in the precache manifest of ${join(outDir, 'sw.js')} — either the app shell is not precached, or the manifest is no longer written as "url":"…"`,
            )
          }
          // every chunk a chunk needs before it can run, transitively
          const needs = (fileName: string, seen: Set<string> = new Set()) => {
            if (!seen.has(fileName)) {
              seen.add(fileName)
              for (const dependency of staticImports.get(fileName) ?? []) {
                needs(dependency, seen)
              }
            }
            return seen
          }
          const offenders = [...staticImports.keys()]
            .filter((fileName) => precached.has(fileName))
            .flatMap((fileName) => {
              const missing = [...needs(fileName)].filter(
                (chunk) => !precached.has(chunk),
              )
              return missing.length ?
                  `  ${fileName} needs ${missing.join(', ')}`
                : []
            })
          if (offenders.length) {
            throw new Error(
              `${offenders.length} precached chunk(s) statically import a chunk that is not precached, so they cannot load offline. Precache the missing chunk (precacheIgnores) or load it lazily:\n` +
                offenders.slice(0, 20).join('\n'),
            )
          }
        },
      },
    },
    VitePWA({
      // custom service worker (src/sw.ts) instead of GenerateSW: the
      // offline-files route must serve the marked files from the
      // 'offline-files' cache WITHOUT opportunistically caching every CDN
      // response the app fetches — GenerateSW's declarative CacheFirst would
      // cache everything, and unmarking a file could then never free its
      // space. Precache manifest, navigation fallback and the cold-chunk
      // route replicate what GenerateSW produced before.
      strategies: 'injectManifest',
      // the custom service worker source (filename is the output name)
      srcDir: 'src',
      filename: 'sw.ts',
      injectManifest: {
        sourcemap: true,
        // avif included: the hero images are the LCP element and must come
        // from the precache on repeat visits, not from a revalidating fetch
        globPatterns: [
          '**/*.{js,jsx,ts,tsx,css,html,ico,png,jpg,svg,webp,avif,json,woff2,woff,wasm}',
          // the two small extension bundles of the browser database
          // (src/sql/searchText.sql, 30 KB together; vite puts the hash
          // before the .gz). Like the wasm they are needed at every
          // database start, and an app that updated in the background must
          // open offline before ever having fetched them. postgis's 20 MB
          // bundle is too large to download on every visit: the service
          // worker caches it on first use instead (src/sw.ts).
          '**/{unaccent,pg_trgm}.tar-*.gz',
        ],
        // version.json must always come from the network (see
        // emit-version-json above)
        // cold chunks are excluded too (precacheIgnores above): they belong
        // to lazily loaded features (spreadsheet import and export, sql
        // editor, vector upload) that most
        // visits never open — and would add megabytes to the first-visit
        // precache (gdal's wasm and data alone are 40 MB). They are
        // runtime-cached (CacheFirst) on first use instead, so offline still
        // works after they have been loaded once. That only holds for chunks
        // that nothing precached imports statically — the build verifies it
        // (check-precache-closure).
        // Marker symbols are on-demand JSON; ordinary named UI icon imports
        // remain part of the precached app.
        globIgnores: precacheIgnores,
        // wasm IS precached although the app fetches it at boot anyway:
        // the precache is the only copy the service worker controls — the
        // browser's HTTP cache may evict its copy, and without the wasm
        // there is no offline app at all. Before, offline robustness
        // depended on HTTP-cache luck.
        maximumFileSizeToCacheInBytes: 1000000000,
      },
      registerType: 'autoUpdate',
      includeAssets: ['robots.txt'],
      manifest: {
        scope: '.',
        name: 'Arten fördern App',
        short_name: 'Arten fördern',
        start_url: '/data',
        // https://web.dev/add-manifest/:
        // Your start_url should direct the user straight into your app,
        // rather than a product landing page.
        // Think about what the user will want to do once they open your app,
        // and place them there
        display: 'standalone',
        background_color: '#265225e6',
        theme_color: '#265225e6',
        icons: [
          {
            src: '/icon_072.png',
            sizes: '72x72',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/icon_144.png',
            sizes: '144x144',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/icon_192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/icon_512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/icon_1024.png',
            sizes: '1024x1024',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        orientation: 'portrait',
        description:
          'Naturschutzfachleute fördern bedrohte Arten und Lebensräume',
      },
    }),
  ],
  // VITE_ only: ELECTRIC_* in the root .env are the electric database's
  // secrets, and nothing in the app reads them from import.meta.env — the
  // sync service's address comes from src/modules/constants.ts. With the
  // prefix listed, any page code that reads one of them would have put it
  // into the bundle (a production build of 22 December 2026 held none).
  envPrefix: ['VITE_'],
  optimizeDeps: {
    include: ['sql.js'],
    exclude: ['@electric-sql/pglite', '@electric-sql/pglite-tools'],
  },
  build: {
    outDir: 'frontend/dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // advancedChunks (rolldown's native mechanism) instead of
        // manualChunks: manualChunks cannot capture vite's virtual
        // `\0vite/preload-helper.js` module, so __vitePreload landed inside
        // vendor-pglite and the entry statically imported the whole ~800KB
        // PGlite chunk — every page (home included) downloaded it before
        // mounting. The explicit helper group keeps it in its own tiny chunk.
        advancedChunks: {
          groups: [
            { name: 'vite-preload-helper', test: /vite\/preload-helper/ },
            // es-toolkit pinned in its own tiny chunk. it must be claimed
            // before groups whose packages depend on it: advancedChunks
            // groups capture matched modules' dependencies recursively,
            // which otherwise drags shared deps into big vendor chunks
            { name: 'vendor-es-toolkit', test: /node_modules\/es-toolkit\// },
            // vendor-react claims react/react-dom before the lazy vendor
            // groups below: groups capture dependencies recursively, so a
            // later react group loses react-dom modules to earlier groups
            // (react-leaflet's dependency dragged react-dom into vendor-maps)
            {
              name: 'vendor-react',
              test: /node_modules\/(react|react-dom|react-is|react-error-boundary|react-transition-group|use-sync-external-store)\//,
            },
            // no react-icons group: a single chunk holding every icon in the
            // app loads eagerly as soon as the app shell needs one icon.
            // without the group, icons bundle with the components using them
            {
              name: 'vendor-intl',
              test: /react-intl|@formatjs\//,
            },
            // vendor-fluent-core claims the fluent infrastructure the eager
            // shell uses (provider, button, theme, tokens, tabster, griffel,
            // motion, ...) BEFORE the heavy vendor-fluent group: groups
            // capture dependencies recursively, so without this group the
            // vendor-fluent group below would claim the shared core — and
            // since the entry needs the core, the whole fluent suite would
            // become eager. Keeping core and heavy packages acyclic across
            // chunks (heavy → core, never core → heavy) also avoids the
            // cross-chunk initialization-order crashes that splitting
            // fluent packages naively produced (module-level token reads
            // like tokens.durationFast evaluated against not-yet-initialized
            // bindings).
            {
              name: 'vendor-fluent-core',
              test: /node_modules\/(@fluentui\/(jsx-runtime|react-provider|react-utilities|react-shared-contexts|react-tabster|react-theme|tokens|react-icons|react-motion|react-motion-components-preview|react-aria|react-overflow|priority-overflow|keyboard-keys|react-button|react-spinner|react-link|react-text|react-divider|react-field|react-badge)|@griffel\/|node_modules\/(tabster|keyborg)|@emotion\/hash|rtl-css-js|stylis)\//,
            },
            // vendor-fluent claims every other fluent package (table, tree,
            // carousel, combobox, dialog, ...). Without a group these were
            // hoisted into the eager entry chunk as shared modules of the
            // route chunks: ~500 KB gzipped of fluent code loaded before
            // first paint. The group stays lazy as long as no eager code
            // imports from it — the eager files (App, NotFoundRoot,
            // RouterErrorBoundary, theme.ts) import from the individual
            // core packages, never from the @fluentui/react-components
            // barrel: any barrel import keeps re-export bindings to every
            // fluent package alive.
            {
              name: 'vendor-fluent',
              test: /node_modules\/@fluentui\//,
            },
            {
              name: 'vendor-maps',
              test: /leaflet|react-leaflet|@react-leaflet|proj4|@turf\/|reproject/,
            },
            // no vendor-charts group: capturing recharts captures its
            // dependencies recursively (es-toolkit, redux), and es-toolkit is
            // imported app-wide — that made the whole recharts chunk a static
            // dependency of the app shell. without the group, recharts lands
            // in shared chunks that load with the chart pages
            { name: 'vendor-motion', test: /framer-motion/ },
            // the spreadsheet library, loaded on demand by
            // src/modules/spreadsheet.ts: one chunk, under the name the
            // precache ignores (precacheIgnores)
            { name: 'hucre', test: /node_modules\/hucre\// },
            { name: 'vendor-pglite', test: /@electric-sql\// },
            {
              name: 'vendor-tanstack',
              test: /node_modules\/@tanstack\//,
            },
          ],
        },
      },
    },
  },
  css: {
    modules: {
      // enable using named exports for css classes
      // https://vite.dev/guide/features.html#css-modules
      localsConvention: 'camelCaseOnly',
    },
  },
})
