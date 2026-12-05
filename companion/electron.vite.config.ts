import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

// The Electron side of the companion (local-postgis-sync-proposal.md, §6 and
// §13): src/main/ is the Electron main process — the tray, the window, and
// the supervisor that starts the agent in a process of its own; the agent
// (src/agent/) alone opens the database and listens on loopback; src/renderer/
// is the window, a client of the agent through the main process.
//
// Only these three are bundled. The agent is not: it runs from its own files
// as the script does (TypeScript, stripped by the Node Electron brings), with
// the packages it needs around it.

const here = dirname(fileURLToPath(import.meta.url))
// already ignored by git, ESLint and Prettier — electron-vite's `out` is not
const out = (part: 'main' | 'preload' | 'renderer') =>
  resolve(here, 'dist', part)

/**
 * Fills the two gaps in the window's content security policy
 * (src/renderer/index.html). As built there are none: the window loads its
 * own files and talks to nobody. In development the Vite server may: it
 * serves the window, styles it inline and reloads it over a socket.
 */
const csp = (): Plugin[] => {
  const fill = (html: string, style: string, connect: string) =>
    html.replace('__STYLE__', style).replace('__CONNECT__', connect)
  return [
    {
      name: 'companion:csp',
      apply: 'serve',
      transformIndexHtml: (html) =>
        fill(
          html,
          " 'unsafe-inline'",
          'http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*',
        ),
    },
    {
      name: 'companion:csp',
      apply: 'build',
      transformIndexHtml: (html) => fill(html, '', "'none'"),
    },
  ]
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: out('main'),
      rollupOptions: { input: resolve(here, 'src/main/index.ts') },
    },
  },
  // the window's one bridge to the main process. CommonJS on purpose: the
  // window runs sandboxed (src/main/window.ts), and a sandboxed window takes
  // no ESM preload — Electron's docs, "Process Model: Preload Scripts".
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: out('preload'),
      rollupOptions: {
        input: resolve(here, 'src/main/preload.ts'),
        output: { format: 'cjs', entryFileNames: 'index.cjs' },
      },
    },
  },
  renderer: {
    root: resolve(here, 'src/renderer'),
    plugins: csp(),
    build: { outDir: out('renderer') },
  },
})
