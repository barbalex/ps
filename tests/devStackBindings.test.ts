import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * The docker compose files' published ports. A binding without the
 * `127.0.0.1:` prefix listens on every interface — on a laptop that means
 * the café, the train and the office network. This test pins the bindings
 * so an edit cannot quietly reopen one (tests/devSecrets.test.ts is the
 * companion piece for the dev stack's secrets).
 */

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const read = (...parts: string[]) =>
  readFileSync(join(repoRoot, ...parts), 'utf8')

type PublishedPorts = Record<string, string[]>

/**
 * The port entries of every service that publishes ports, read from the
 * compose file's text (no yaml dependency): services sit at two spaces,
 * `ports:` at four, its list entries at six.
 */
const publishedPortsOf = (source: string): PublishedPorts => {
  const ports: PublishedPorts = {}
  let service: string | undefined
  let inPorts = false
  for (const line of source.split('\n')) {
    if (/^\s*#/.test(line)) continue // a commented-out service publishes nothing
    const serviceMatch = /^ {2}([a-z_-]+):/.exec(line)
    if (serviceMatch) {
      service = serviceMatch[1]
      inPorts = false
      continue
    }
    if (/^ {4}ports:/.test(line)) {
      ports[service!] ??= []
      inPorts = true
      continue
    }
    if (inPorts) {
      if (/^ {4}[a-z_-]+:/.test(line)) {
        inPorts = false
        continue
      }
      const entryMatch = /^ {6}- (.+)$/.exec(line)
      if (entryMatch) {
        ports[service!].push(
          entryMatch[1].replaceAll("'", '').replaceAll('"', ''),
        )
      }
    }
  }
  return ports
}

describe('dev stack bindings (backend-dev/docker-compose.yml)', () => {
  const ports = publishedPortsOf(read('backend-dev', 'docker-compose.yml'))

  it('publishes electric on loopback only — it runs with ELECTRIC_INSECURE=true', () => {
    expect(ports.electric).toEqual(['127.0.0.1:3004:3000'])
  })

  it('publishes the db on loopback only', () => {
    expect(ports.db).toEqual(['127.0.0.1:54321:5432'])
  })

  it('publishes postgrest and auth on all interfaces, on purpose', () => {
    // A phone on the LAN loads the app from this machine (npm run dev-host)
    // and then addresses both at window.location.hostname: postgrest for
    // reads, writes and error reports (src/modules/constants.ts,
    // getPostgrestUri) and auth for sign-in and the PostgREST token
    // (src/modules/authClient.ts, getAuthBaseUrl). Caddy proxies electric
    // alone (port 3001), so nothing routes the phone around these two —
    // changing their bindings is a deliberate decision: take it here and in
    // the CORS_ORIGINS note of backend-dev/.env.example together.
    expect(ports.postgrest).toEqual(['3002:3002'])
    expect(ports.auth).toEqual(['3003:3003'])
  })

  it('publishes no ports of any other service', () => {
    expect(Object.keys(ports).sort()).toEqual([
      'auth',
      'db',
      'electric',
      'postgrest',
    ])
  })
})

describe('production bindings (backend/docker-compose.yml)', () => {
  const ports = publishedPortsOf(read('backend', 'docker-compose.yml'))

  it('publishes everything except 80 and 443 on loopback only', () => {
    const open = Object.entries(ports)
      .flatMap(([service, entries]) =>
        entries
          .filter((entry) => !entry.startsWith('127.0.0.1:'))
          .map((entry) => `${service}: ${entry}`),
      )
      .sort()
    // caddy is the public entry point; everything else must sit on loopback
    expect(open).toEqual(['caddy: 443:443', 'caddy: 80:80'])
  })
})
