import { defineConfig } from '@playwright/test'

// The check of the shell as built (test/desktop): the real Electron app
// against the development stack, one at a time — two would want the same
// window and desktop, and each needs the stack to itself.
export default defineConfig({
  testDir: './test/desktop',
  workers: 1,
  fullyParallel: false,
  timeout: 300_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: { trace: 'retain-on-failure' },
})
