import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

/**
 * scripts/dev-secrets.mjs gives the dev stack JWT and cookie secrets of its
 * own. These tests run it against a throwaway env file with made-up values
 * (never the real backend-dev/.env) and hold it to its rules: keep every
 * other line byte for byte, back up first, write 0600, never print a value.
 */

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const script = join(repoRoot, 'scripts', 'dev-secrets.mjs')

const PGRST_OLD = 'pgrst-old-secret-made-up'
const AUTH_OLD = 'auth-old-secret-made-up'

const envOf = (body: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'ps-dev-secrets-'))
  const file = join(dir, '.env')
  writeFileSync(file, body)
  return { dir, file }
}

const run = (file: string, ...args: string[]) =>
  spawnSync(process.execPath, [script, ...args, file], { encoding: 'utf8' })

const modeOf = (file: string) => statSync(file).mode & 0o777

describe('dev-secrets.mjs', () => {
  const cleanups: string[] = []
  afterEach(() => {
    for (const dir of cleanups.splice(0))
      rmSync(dir, { recursive: true, force: true })
  })

  it('replaces both secrets and keeps every other line byte for byte', () => {
    const original = [
      '# a dev env file',
      'PGRST_JWT_SECRET=' + PGRST_OLD,
      'DATABASE_URL=postgresql://postgres:db-password-made-up@db:5432/ps',
      'BETTER_AUTH_SECRET=' + AUTH_OLD,
      '# trailing comment',
      '',
    ].join('\n')
    const { dir, file } = envOf(original)
    cleanups.push(dir)

    const result = run(file)
    expect(result.status).toBe(0)

    const lines = readFileSync(file, 'utf8').split('\n')
    expect(lines).toHaveLength(original.split('\n').length)
    // untouched lines, comment included, exactly as they were
    expect(lines[0]).toBe('# a dev env file')
    expect(lines[2]).toBe(
      'DATABASE_URL=postgresql://postgres:db-password-made-up@db:5432/ps',
    )
    expect(lines[4]).toBe('# trailing comment')
    // the two secrets: fresh values, 48 base64url characters, not the old ones
    expect(lines[1]).toMatch(new RegExp(`^PGRST_JWT_SECRET=[A-Za-z0-9_-]{48}$`))
    expect(lines[3]).toMatch(
      new RegExp(`^BETTER_AUTH_SECRET=[A-Za-z0-9_-]{48}$`),
    )
    expect(lines[1]).not.toContain(PGRST_OLD)
    expect(lines[3]).not.toContain(AUTH_OLD)
    // the two new values differ from each other
    expect(lines[1]).not.toBe(lines[3])
  })

  it('keeps the quoting style and a trailing comment of the line', () => {
    const { dir, file } = envOf(
      [
        'PGRST_JWT_SECRET="' + PGRST_OLD + '" # signs the JWTs',
        'BETTER_AUTH_SECRET=' + AUTH_OLD,
      ].join('\n'),
    )
    cleanups.push(dir)

    expect(run(file).status).toBe(0)
    const lines = readFileSync(file, 'utf8').split('\n')
    expect(lines[0]).toMatch(
      new RegExp(`^PGRST_JWT_SECRET="[A-Za-z0-9_-]{48}" # signs the JWTs$`),
    )
  })

  it('leaves a commented-out line commented and appends after the last variable', () => {
    const { dir, file } = envOf(
      [
        '#PGRST_JWT_SECRET=commented-old-value',
        '# just a comment',
        'BETTER_AUTH_SECRET=' + AUTH_OLD,
        'LAST_VARIABLE=1',
      ].join('\n'),
    )
    cleanups.push(dir)

    expect(run(file).status).toBe(0)
    const lines = readFileSync(file, 'utf8').split('\n')
    // the comment is untouched — the variable is added, not uncommented there
    expect(lines[0]).toBe('#PGRST_JWT_SECRET=commented-old-value')
    expect(lines[1]).toBe('# just a comment')
    expect(lines[2]).toMatch(
      new RegExp(`^BETTER_AUTH_SECRET=[A-Za-z0-9_-]{48}$`),
    )
    // appended after the last existing variable, not at the end of a comment
    expect(lines[4]).toMatch(new RegExp(`^PGRST_JWT_SECRET=[A-Za-z0-9_-]{48}$`))
  })

  it('backs up the original next to the file, mode 0600', () => {
    const original = `PGRST_JWT_SECRET=${PGRST_OLD}\nBETTER_AUTH_SECRET=${AUTH_OLD}\n`
    const { dir, file } = envOf(original)
    cleanups.push(dir)

    expect(run(file).status).toBe(0)
    const backups = readdirSync(dir).filter((name) =>
      name.startsWith('.env.backup-'),
    )
    expect(backups).toHaveLength(1)
    const backup = join(dir, backups[0]!)
    expect(readFileSync(backup, 'utf8')).toBe(original)
    expect(modeOf(backup)).toBe(0o600)
  })

  it('writes the rotated file with mode 0600', () => {
    const { dir, file } = envOf(
      `PGRST_JWT_SECRET=${PGRST_OLD}\nBETTER_AUTH_SECRET=${AUTH_OLD}\n`,
    )
    cleanups.push(dir)

    expect(run(file).status).toBe(0)
    expect(modeOf(file)).toBe(0o600)
  })

  it('prints variable names and the backup path, but never a value', () => {
    const { dir, file } = envOf(
      `PGRST_JWT_SECRET=${PGRST_OLD}\nBETTER_AUTH_SECRET=${AUTH_OLD}\n`,
    )
    cleanups.push(dir)

    const result = run(file)
    const output = result.stdout + result.stderr
    expect(result.status).toBe(0)
    expect(output).toContain('PGRST_JWT_SECRET')
    expect(output).toContain('BETTER_AUTH_SECRET')
    expect(output).toMatch(/\.env\.backup-\d{8}-\d{6}/)
    expect(output).toContain(
      'docker compose up -d --force-recreate auth postgrest',
    )
    // neither the old made-up values nor the fresh ones are in the output
    expect(output).not.toContain(PGRST_OLD)
    expect(output).not.toContain(AUTH_OLD)
    const lines = readFileSync(file, 'utf8').split('\n')
    for (const line of lines) {
      const value = line.split('=')[1]
      if (value) expect(output).not.toContain(value)
    }
  })

  it('with --dry-run writes nothing and still names what would change', () => {
    const original = `PGRST_JWT_SECRET=${PGRST_OLD}\nBETTER_AUTH_SECRET=${AUTH_OLD}\n`
    const { dir, file } = envOf(original)
    cleanups.push(dir)

    const result = run(file, '--dry-run')
    expect(result.status).toBe(0)
    expect(readFileSync(file, 'utf8')).toBe(original)
    expect(readdirSync(dir)).toEqual(['.env'])
    expect(result.stdout).toContain('PGRST_JWT_SECRET')
    expect(result.stdout).toContain('BETTER_AUTH_SECRET')
    expect(result.stdout).not.toContain(PGRST_OLD)
  })

  it('fails with the usage on a missing file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ps-dev-secrets-'))
    cleanups.push(dir)
    const result = run(join(dir, 'no-such.env'))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Usage:')
  })
})
