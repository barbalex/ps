// fetches the newest production backup and decrypts it on the notebook — the
// restore drill of ps, ported from vermehrung and apf2 on 22 December 2026.
//
// 1. runs the backup on the VM (backend/db/backup.sh in the ps_db container; its
//    fingerprint skip makes this cheap when nothing changed — /sik_data/last.backup.age
//    always holds the newest uploaded backup either way)
// 2. copies that file out of the container and downloads it, encrypted
// 3. decrypts it with the notebook's private key (~/.config/age/keys.txt) — the SAME
//    key as apf2's and vermehrung's backups: every fetch doubles as proof that this
//    machine's key still decrypts current backups
// 4. lists the archive with pg_restore — the file is a custom-format dump
// 5. with --restore: restores it into a scratch database of the dev stack's
//    Postgres, counts the rows of every table of the public schema, and drops the
//    database again
//
// usage: node scripts/fetchBackup.mjs [--restore] [target]
//   target  where the decrypted dump is left (default: the temporary directory)
//
// the archive is read by the ps_db container's own pg_restore and psql (18, the
// server's version — the pg_restore on this notebook's PATH may be older than
// the archive), which reach the dev server on its socket without a password.
//
// the VM's address comes from the gitignored .deploy-backend.env — never from a
// file of this repository. no value is printed.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const restore = args.includes('--restore')
const target =
  args.filter((arg) => !arg.startsWith('--'))[0] ?? path.join(tmpdir(), 'ps.backup')
const identity = path.join(homedir(), '.config', 'age', 'keys.txt')
const onTheVm = '/tmp/ps-fetch.backup.age'
const scratchDatabase = 'ps_restore_test'

const run = (command, commandArgs, options = {}) => {
  console.log(`$ ${command} ${commandArgs.join(' ')}`)
  execFileSync(command, commandArgs, { stdio: 'inherit', ...options })
}
// the value of a line of an env file — read here, never printed
const valueOf = (file, name) =>
  readFileSync(path.join(root, file), 'utf8')
    .split('\n')
    .find((line) => line.startsWith(`${name}=`))
    ?.slice(name.length + 1)
    .trim()
    .replace(/^["']|["']$/g, '')
const quiet = (command, commandArgs, options = {}) =>
  spawnSync(command, commandArgs, { encoding: 'utf8', ...options })
// a client of the dev stack's database container, fed through its stdin
const inDevDb = (client, clientArgs, input) =>
  quiet('docker', ['exec', '-i', 'ps_db', client, ...clientArgs], { input })
const psql = (database, sql) =>
  inDevDb('psql', ['-XAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', database, '-c', sql])
const step = (label, result) => {
  if (result.status !== 0) {
    console.error(`ERROR: ${label}`)
    process.stdout.write(result.stderr)
    process.exit(1)
  }
  return result.stdout.trim()
}

const server = valueOf('.deploy-backend.env', 'PS_DEPLOY_SERVER')
if (!server) {
  console.error('ERROR: PS_DEPLOY_SERVER is not in .deploy-backend.env')
  process.exit(1)
}

console.log('creating a backup on the VM (skips if data unchanged)...')
run('ssh', ['-o', 'BatchMode=yes', server, 'docker exec ps_db bash ./backup.sh'])

console.log('copying the encrypted backup out of the container...')
run('ssh', [
  '-o',
  'BatchMode=yes',
  server,
  `docker cp ps_db:/sik_data/last.backup.age ${onTheVm}`,
])
const encrypted = `${target}.age`
try {
  console.log('downloading...')
  run('scp', ['-o', 'BatchMode=yes', '-q', `${server}:${onTheVm}`, encrypted])
} finally {
  run('ssh', ['-o', 'BatchMode=yes', server, `rm -f ${onTheVm}`])
}

if (!existsSync(identity)) {
  console.error(`ERROR: age identity ${identity} not found`)
  console.error(
    'it holds the private backup key and lives on the notebook only — see CLAUDE.md (Nightly backups)',
  )
  rmSync(encrypted, { force: true })
  process.exit(1)
}

console.log("decrypting with the notebook's age key...")
try {
  run('age', ['-d', '-i', identity, '-o', target, encrypted])
} catch (error) {
  if (error.code === 'ENOENT') console.error('ERROR: age not found — brew install age')
  rmSync(encrypted, { force: true })
  rmSync(target, { force: true })
  throw error
}
rmSync(encrypted, { force: true })

// ps is small: a dump of the preview database is a few MB. the size only catches
// an empty or truncated file — pg_restore reading the archive is the real test
const bytes = existsSync(target) ? statSync(target).size : 0
if (bytes < 100_000) {
  console.error(`ERROR: the decrypted backup looks wrong (${bytes} bytes)`)
  rmSync(target, { force: true })
  process.exit(1)
}
const listing = inDevDb('pg_restore', ['--list'], readFileSync(target))
if (listing.status !== 0) {
  console.error('ERROR: pg_restore cannot read the archive — is the dev stack running?')
  process.stdout.write(listing.stderr)
  rmSync(target, { force: true })
  process.exit(1)
}
const entries = listing.stdout.split('\n').filter((line) => /^[0-9]+; /.test(line)).length
console.log(
  `decrypted: ${target} (${Math.round(bytes / 100_000) / 10} MB, ${entries} entries in its table of contents)`,
)

if (!restore) {
  console.log('with --restore it goes into a scratch database of the dev stack')
  process.exit(0)
}

step(
  'reaching the dev stack — is its database container (ps_db) running?',
  inDevDb('pg_isready', ['-U', 'postgres']),
)
step(
  'dropping a scratch database of an earlier drill',
  psql('postgres', `DROP DATABASE IF EXISTS ${scratchDatabase}`),
)
step('creating the scratch database', psql('postgres', `CREATE DATABASE ${scratchDatabase}`))
console.log(`restoring into ${scratchDatabase} of the dev stack's Postgres...`)
const restored = inDevDb(
  'pg_restore',
  ['--no-owner', '--no-privileges', '--exit-on-error', '-U', 'postgres', '-d', scratchDatabase],
  readFileSync(target),
)
if (restored.status !== 0) {
  console.error('ERROR: pg_restore failed')
  process.stdout.write(restored.stderr)
  psql('postgres', `DROP DATABASE IF EXISTS ${scratchDatabase}`)
  process.exit(1)
}
const tables = step(
  'counting the restored tables',
  psql(
    scratchDatabase,
    `select format('select %L || '': '' || count(*) from public.%I t;', c.relname, c.relname)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' order by c.relname
     \\gexec`,
  ),
)
const lines = tables.split('\n').filter(Boolean)
const rows = lines.reduce((sum, line) => sum + Number(line.slice(line.lastIndexOf(': ') + 2)), 0)
step('dropping the scratch database', psql('postgres', `DROP DATABASE ${scratchDatabase}`))
console.log(
  `restored: ${lines.length} tables of the public schema, ${rows} rows in all — the scratch database is dropped again`,
)
