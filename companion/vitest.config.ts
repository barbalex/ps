import { defineConfig } from 'vitest/config'

export default defineConfig({
  // the window's files are React (tsconfig.web.json: jsx react-jsx); here
  // they are transformed as they are there
  esbuild: { jsx: 'automatic' },
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    environment: 'node',
    // PGlite boots a real Postgres (wasm) per suite
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
})
