/**
 * The development stack as the shell's check speaks to it (CLAUDE.md,
 * Development Backend): the auth server, where the tests sign in; and, by
 * the agent's own rule (src/agent/main.ts), PostgREST and the sync service's
 * shape endpoint — each as its variable says. A packaged companion speaks to
 * the app itself by default, so it is handed the stack's own two addresses
 * whatever the variables say (shell.spec.ts). What the check asks of the
 * stack before it starts is read from here too (setup.ts).
 */
const DEVELOPMENT = {
  auth: 'http://localhost:3003',
  postgrest: 'http://localhost:3002',
  shape: 'https://localhost:3001/v1/shape',
} as const

/** a packaged companion, where one is named: its executable, not the checkout's Electron */
export const packaged = process.env.PS_DESKTOP_EXECUTABLE?.trim() || null

export const STACK = {
  auth: process.env.PS_AUTH_URL ?? DEVELOPMENT.auth,
  postgrest:
    packaged === null ?
      (process.env.PS_POSTGREST_URL ?? DEVELOPMENT.postgrest)
    : DEVELOPMENT.postgrest,
  shape:
    packaged === null ?
      (process.env.PS_ELECTRIC_URL ?? DEVELOPMENT.shape)
    : DEVELOPMENT.shape,
}
