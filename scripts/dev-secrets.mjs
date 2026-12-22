// Gives the dev stack secrets of its own: rewrites PGRST_JWT_SECRET (signs
// the JWTs the auth server issues; PostgREST and electric verify them) and
// BETTER_AUTH_SECRET (signs better-auth's session cookies) in the dev env
// file with fresh random values.
//
// Why: the dev stack's env file usually starts as a copy of production's —
// same JWT secret, same cookie secret. A dev value that leaks (a shared
// screen, a pushed file, the LAN) then forges tokens for production. Dev
// secrets of its own make every dev token worthless elsewhere.
//
// Not changed, deliberately:
// - the OAuth client secrets (GITHUB_/GOOGLE_/MICROSOFT_) and the Mailgun
//   key are the owner's accounts — separate dev apps and a separate dev key
//   have to be created in the providers' consoles first
// - the database password (POSTGRES_PASSWORD, DATABASE_URL): rotating it
//   needs an ALTER ROLE in the running database and restarts of every
//   container that holds the old URI — done by hand, not by this script
//
// Never prints a value. --dry-run reports what would change and writes
// nothing.
//
// Dev stack only. Production keeps its secrets in .deploy-backend.env and
// the server's .env, which this script never touches.

import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

// PostgREST refuses a secret shorter than 32 characters: 36 random bytes,
// base64url-encoded, are 48 characters with no padding and no character
// that needs quoting in an env file
const newSecret = () => randomBytes(36).toString('base64url')

const timestamp = () => {
  const pad = (value) => String(value).padStart(2, '0')
  const now = new Date()
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  )
}

/**
 * The value side of a `NAME=…` line, split into value and whatever follows
 * it, so the line's own quoting style and a trailing comment survive.
 */
const splitValue = (rest) => {
  const quote = rest[0] === '"' || rest[0] === "'" ? rest[0] : ''
  if (quote) {
    const end = rest.indexOf(quote, 1)
    if (end !== -1) {
      return { quote, tail: rest.slice(end + 1) }
    }
    // unterminated quote: rewrite the whole value side, keep the key
    return { quote: '', tail: '' }
  }
  const token = /^\S+/.exec(rest)?.[0] ?? ''
  return { quote: '', tail: rest.slice(token.length) }
}

/**
 * The rewritten lines plus, per rotated variable, how it was changed. Every
 * line that carries no rotated variable comes back as it came in.
 */
const rotate = (lines, names) => {
  const changed = new Map()
  const replaced = lines.map((line) => {
    for (const name of names) {
      if (changed.has(name)) continue
      const match = new RegExp(`^(\\s*)${name}=(.*)$`).exec(line)
      if (!match) continue
      const [, indent, rest] = match
      const { quote, tail } = splitValue(rest)
      const newLine = `${indent}${name}=${quote}${newSecret()}${quote}${tail}`
      changed.set(name, { name, kind: 'replaced', line: newLine })
      return newLine
    }
    return line
  })
  // a commented-out or absent variable is not edited into a comment: it is
  // appended after the last existing variable instead
  const appended = names.filter((name) => !changed.has(name))
  const lastVariable = replaced.reduce(
    (last, line, index) => (/^\s*[A-Z_][A-Z0-9_]*=/.test(line) ? index : last),
    -1,
  )
  const insertAt = lastVariable === -1 ? replaced.length : lastVariable + 1
  const addedLines = appended.map((name) => {
    const line = `${name}=${newSecret()}`
    changed.set(name, { name, kind: 'added', line })
    return line
  })
  replaced.splice(insertAt, 0, ...addedLines)
  return { changed: [...changed.values()], rewritten: replaced }
}

const usage = () =>
  'Usage: node scripts/dev-secrets.mjs [--dry-run] [envFile]\n' +
  '       (default envFile: backend-dev/.env in the repository)'

const main = () => {
  const dryRun = process.argv.includes('--dry-run')
  const positional = process.argv
    .slice(2)
    .filter((argument) => !argument.startsWith('--'))[0]
  const file =
    positional ? resolve(positional) : join(projectRoot, 'backend-dev', '.env')
  if (!existsSync(file)) {
    console.error(`No such file: ${file}\n${usage()}`)
    process.exit(1)
  }

  const names = ['PGRST_JWT_SECRET', 'BETTER_AUTH_SECRET']
  const { changed, rewritten } = rotate(
    readFileSync(file, 'utf8').split('\n'),
    names,
  )
  if (!changed.length) {
    console.error(
      `None of ${names.join(', ')} found in ${file} — nothing to rotate`,
    )
    process.exit(1)
  }

  const backupFile = `${file}.backup-${timestamp()}`
  console.log(
    `${dryRun ? 'Dry run — nothing written. Would rotate' : 'Rotated'}` +
      ` ${changed.length} secrets in ${file}:`,
  )
  for (const { name, kind } of changed) {
    console.log(`- ${name} (${kind})`)
  }
  if (dryRun) {
    console.log(`Backup would be: ${backupFile} (mode 0600)`)
  } else {
    copyFileSync(file, backupFile)
    chmodSync(backupFile, 0o600)
    // atomic: the new file is renamed over the old one, so a crash never
    // leaves a half-written env behind
    const tempFile = `${file}.tmp`
    writeFileSync(tempFile, rewritten.join('\n'), { mode: 0o600 })
    chmodSync(tempFile, 0o600)
    renameSync(tempFile, file)
    console.log(`Backup: ${backupFile} (mode 0600)`)
  }
  console.log(
    'Not changed, deliberately:\n' +
      '- the OAuth client secrets (GITHUB_/GOOGLE_/MICROSOFT_) and the\n' +
      '  Mailgun key: the owner creates separate dev apps and a separate\n' +
      "  dev key in the providers' consoles\n" +
      '- the database password (POSTGRES_PASSWORD, DATABASE_URL): rotating\n' +
      '  it needs an ALTER ROLE in the running database and restarts of\n' +
      '  every container that holds the old URI — do it by hand',
  )
  // the recreate command takes docker compose's service names (auth,
  // postgrest), not the container names ps_auth and ps_postgrest
  console.log(
    dryRun ?
      'To rotate for real: node scripts/dev-secrets.mjs, then\n' +
        '  cd backend-dev && docker compose up -d --force-recreate auth postgrest'
    : 'Apply the new secrets:\n' +
        '  cd backend-dev && docker compose up -d --force-recreate auth postgrest',
  )
}

main()
