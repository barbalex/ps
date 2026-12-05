import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * The development stack's Electric proxy is HTTPS with Caddy's local
 * certificate. Node reads extra authorities at start only, so a process that
 * needs it gets it in its environment before it starts: the agent as a
 * script starts itself again with it (main.ts), and the Electron main
 * process sets it for the agent it starts (src/main/supervisor.ts). A server
 * with a public certificate needs none of this.
 */
export const caddyRootCert = (shapeUrl: string): string | null => {
  const root = join(
    homedir(),
    '.local/share/caddy/pki/authorities/local/root.crt',
  )
  return new URL(shapeUrl).hostname === 'localhost' && existsSync(root) ?
      root
    : null
}
