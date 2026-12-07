import { defineConfig } from '@playwright/test'

// The check of the shell as built (test/desktop): the real Electron app
// against the development stack, one at a time — two would want the same
// window and desktop, and each needs the stack to itself. Before anything
// starts, the stack is asked whether it answers, the sync proxy included
// (test/desktop/setup.ts): the check does not start where it does not.
export default defineConfig({
  testDir: './test/desktop',
  globalSetup: './test/desktop/setup.ts',
  workers: 1,
  fullyParallel: false,
  timeout: 300_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: { trace: 'retain-on-failure' },
})
