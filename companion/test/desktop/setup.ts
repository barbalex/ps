import { request as askHttp } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { request as askHttps } from 'node:https'

import { STACK } from './stack.ts'

/**
 * What the shell's check needs of the development stack, asked for before
 * anything starts (playwright.config.ts): the auth server, where the tests
 * sign in; PostgREST, where the edits go; and the sync proxy — which nothing
 * starts for this check (`npm run caddy:proxy`). Without the proxy every
 * agent stays at "Syncing — 0 of 7 stages": eight of ten runs timed out so
 * on 7 December 2026, three minutes each.
 */

/** whether an address answers — with a status of its own, not a gateway's "no upstream" */
const answers = (address: string) =>
  new Promise<boolean>((resolve) => {
    const answered = (response: IncomingMessage) => {
      // 401 is the sync service asking for a sign-in
      resolve(response.statusCode !== undefined && response.statusCode < 500)
      // the answer's head is all that is asked for
      response.destroy()
    }
    // the proxy's certificate is caddy's own: the agent takes it as an extra
    // authority (src/agent/caddy.ts), and it is not read here
    const options = { rejectUnauthorized: false, timeout: 5_000 }
    const req =
      new URL(address).protocol === 'https:' ?
        askHttps(address, options, answered)
      : askHttp(address, options, answered)
    // after the answer, a closed connection is no failure
    req.once('error', () => resolve(false))
    req.once('timeout', () => {
      resolve(false)
      req.destroy()
    })
    req.end()
  })

export default async function askTheStack(): Promise<void> {
  const missing: string[] = []
  for (const [what, where, how] of [
    ['the auth server', STACK.auth, 'cd backend-dev && docker compose up -d'],
    ['PostgREST', STACK.postgrest, 'cd backend-dev && docker compose up -d'],
    [
      'the sync proxy',
      STACK.shape,
      'npm run caddy:proxy — nothing starts it for this check',
    ],
  ] as const) {
    if (!(await answers(where))) {
      missing.push(`  ${what}  ${where}\n    ${how}`)
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `the development stack does not answer — the shell's check needs it whole (CLAUDE.md, Development Backend):\n${missing.join('\n')}`,
    )
  }
}
