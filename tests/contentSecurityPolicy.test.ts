import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const netlifyToml = readFileSync(join(repoRoot, 'netlify.toml'), 'utf8')
const indexHtml = readFileSync(join(repoRoot, 'index.html'), 'utf8')

/**
 * netlify.toml delivers the Content-Security-Policy for every response of
 * the production frontend. The policy is the app's script gate: an injected
 * script must not execute. These tests pin the header against index.html,
 * so a change to what the policy allows — or to the inline boot script,
 * whose hash the policy names — fails here instead of silently weakening or
 * breaking production (the header cannot be tried against the real backend
 * from the unit tests).
 */

// the exact header netlify.toml sends on /* — each directive is justified in
// the comment above it in netlify.toml
const expectedCsp = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' 'sha256-yQF6oJOKnZy9J0zo+vwNbciK22I1ao6s0TtmhpSroJY='",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdn.puck.run",
  'img-src https: data: blob:',
  'connect-src https:',
  "font-src 'self' https://cdn.puck.run",
  'media-src https: blob:',
  // not 'none': PDFs are previewed as a native <object>
  // (src/formsAndLists/filePreview/index.tsx), online from the Uploadcare
  // delivery hosts, offline from an object URL of the downloaded file
  'object-src blob: https://ucarecdn.com https://*.ucarecd.net',
  'frame-src https://view.officeapps.live.com https://social.uploadcare.com',
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

const readCspFromNetlifyToml = () => {
  // the /* block's [headers.values] table: the value after
  // Content-Security-Policy =
  const values = netlifyToml.match(
    /\[\[headers\]\]\s*\n\s*for = "\/\*"\s*\n\s*\[headers\.values\]\s*\n([^[]*)/,
  )?.[1]
  expect(values, 'the /* headers block exists').toBeTruthy()
  const csp = values?.match(/Content-Security-Policy = "([^"]+)"/)?.[1]
  expect(csp, 'the /* block sets a Content-Security-Policy').toBeTruthy()
  return csp!
}

const directiveOf = (csp: string, name: string) => {
  const directive = csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name} `))
  expect(directive, `${name} is set`).toBeTruthy()
  return directive!.split(/\s+/).slice(1)
}

describe('contentSecurityPolicy', () => {
  it('netlify.toml sends exactly the pinned policy on /*', () => {
    expect(readCspFromNetlifyToml()).toBe(expectedCsp)
  })

  it('script-src allows no inline scripts, no eval', () => {
    const scriptSrc = directiveOf(readCspFromNetlifyToml(), 'script-src')
    expect(scriptSrc).not.toContain("'unsafe-inline'")
    expect(scriptSrc).not.toContain("'unsafe-eval'")
    // WebAssembly needs 'wasm-unsafe-eval' (PGlite, the wasm file engines)
    expect(scriptSrc).toContain("'wasm-unsafe-eval'")
  })

  it('object-src, base-uri and frame-ancestors are locked down', () => {
    const csp = readCspFromNetlifyToml()
    // the two Uploadcare delivery hosts and blob: are the PDF preview's
    // sources; everything else stays out (see expectedCsp above)
    expect(directiveOf(csp, 'object-src')).not.toContain('https:')
    expect(directiveOf(csp, 'base-uri')).toEqual(["'none'"])
    expect(directiveOf(csp, 'frame-ancestors')).toEqual(["'none'"])
  })

  it("the inline boot script's hash is in script-src", () => {
    // hash the exact bytes of index.html's inline script, as a browser does
    // (between <script> and </script>, base64 sha256). The built
    // dist/index.html carries it unchanged — the tests of the built form
    // would need a build, so this pins the source the build copies.
    const start = indexHtml.indexOf('<script>')
    expect(start, 'index.html has an inline script').toBeGreaterThanOrEqual(0)
    const end = indexHtml.indexOf('</script>', start)
    const content = indexHtml.slice(start + '<script>'.length, end)
    const hash = createHash('sha256').update(content, 'utf8').digest('base64')
    expect(directiveOf(readCspFromNetlifyToml(), 'script-src')).toContain(
      `'sha256-${hash}'`,
    )
  })

  it('index.html carries no inline script beyond the hashed boot script', () => {
    const scripts = [...indexHtml.matchAll(/<script\b([^>]*)>/g)].map(
      (match) => match[1],
    )
    expect(scripts.length).toBe(2)
    // the module entry and the service-worker registration are external
    // files: 'self' covers them
    for (const attributes of scripts) {
      expect(
        attributes.trim(),
        'every script is the unhashed inline one or has a src',
      ).satisfies((value: string) => value === '' || /\bsrc=/.test(value))
    }
  })
})
