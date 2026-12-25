import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * The nightly backup, ported from apf2, ae3 and vermehrung on 22 December 2026
 * (CLAUDE.md, "Nightly backups"). Its parts are shell scripts that run on the
 * VM inside the database container, so what they do cannot run here; this pins
 * what an edit could quietly break: the packages and mounts the scripts need,
 * the names they upload under, the key they encrypt to, the order of their
 * steps, and the question the destructive deploy asks beforehand.
 */

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const path = (...parts: string[]) => join(repoRoot, ...parts)
const read = (...parts: string[]) => readFileSync(path(...parts), 'utf8')

const backup = read('backend', 'db', 'backup.sh')
const prune = read('backend', 'db', 'prune-backups.sh')
const wrapper = read('backend', 'db', 'host-backup.sh')
const dockerfile = read('backend', 'db', 'Dockerfile')
const deploy = read('deploy-backend.sh')
const fetchBackup = read('scripts', 'fetchBackup.mjs')

/** the list entries of a key of one service of a compose file, read line by line from its text */
const listOf = (source: string, service: string, key: string): string[] => {
  const lines = source.split('\n')
  const start = lines.indexOf(`  ${service}:`)
  if (start < 0) return []
  const entries: string[] = []
  let inList = false
  for (const line of lines.slice(start + 1)) {
    // the next service, or the volumes, ends this one
    if (/^ {2}\S/.test(line)) break
    if (line === `    ${key}:`) {
      inList = true
    } else if (inList) {
      const entry = /^ {6}- (.+)$/.exec(line)
      // a comment between the entries is skipped; anything else is the next key
      if (!entry) {
        if (line.trim() !== '' && !/^ {6}#/.test(line)) break
        continue
      }
      entries.push(entry[1].replaceAll("'", '').replaceAll('"', ''))
    }
  }
  return entries
}

describe('the nightly backup scripts', () => {
  it('parse as bash', () => {
    for (const file of ['backup.sh', 'prune-backups.sh', 'host-backup.sh']) {
      expect(() => execFileSync('bash', ['-n', path('backend', 'db', file)])).not.toThrow()
    }
  })

  it('encrypts to the public half of the notebooks key, the one apf2 and vermehrung use', () => {
    expect(backup).toMatch(
      /^AGE_RECIPIENT="age13cmlq4g2ycefly443zpdlnfx8f6jcn0jlt6zvfm7vkvrm8y6f4aqq7tveg"$/m,
    )
    // the private key never comes near the VM
    expect(backup).not.toMatch(/AGE-SECRET-KEY/)
    expect(dockerfile).not.toMatch(/AGE-SECRET-KEY/)
  })

  it('dumps ps and uploads into the sik folder of the project in Nextcloud', () => {
    expect(backup).toMatch(/^DB_NAME="ps"$/m)
    expect(backup).toMatch(
      /^REMOTE_DIR="nextcloud:Gabriel Software\/projekte\/promote species\/sik"$/m,
    )
    expect(backup).toContain('FILENAME="${TS}_ps.backup.age"')
    expect(backup).toContain('META_FILENAME="${TS}_ps.meta.age"')
    expect(prune).toMatch(
      /^REMOTE_DIR="\$\{REMOTE_DIR:-nextcloud:Gabriel Software\/projekte\/promote species\/sik\}"$/m,
    )
  })

  it('prints the data fingerprint on its own when asked, and skips an unchanged one', () => {
    expect(backup).toMatch(/^if \[ "\$\{1:-\}" = "fingerprint" \]; then\n {2}fingerprint\n {2}exit \$\?\nfi/m)
    expect(backup).toMatch(
      /^FINGERPRINT=\$\(fingerprint\)\nif \[ -f \$SIK_DIR\/last\.fingerprint \] && \[ "\$FINGERPRINT" = "\$\(cat \$SIK_DIR\/last\.fingerprint\)" \]; then\n {2}echo "data fingerprint unchanged - not dumping"\n {2}exit 0\nfi/m,
    )
    // one question for both: the skip and the deploy guard read the same fingerprint
    expect(backup.match(/from pg_class c/g)).toHaveLength(1)
  })

  it('fingerprints every base table of public from the catalog, but not the three noisy ones', () => {
    const question = backup.slice(backup.indexOf('fingerprint() {'), backup.indexOf('if [ "${1:-}" = "fingerprint" ]'))
    expect(question).toContain("where n.nspname = 'public'")
    expect(question).toContain("and c.relkind = 'r'")
    // telemetry and the desktop companions' device bookkeeping change without project data changing
    expect(question).toContain(
      "and c.relname not in ('error_report', 'auth_desktop_devices', 'spatial_ref_sys')",
    )
  })

  it('encrypts inside the container and uploads only what is encrypted', () => {
    expect(backup).toContain('age -r "$AGE_RECIPIENT" -o "$SIK_DIR/$FILENAME" $SIK_DIR/dump.tmp')
    expect(backup).toContain(
      'rclone copyto "$SIK_DIR/$FILENAME" "$REMOTE_DIR/$FILENAME" --retries 3',
    )
    expect(backup).not.toMatch(/rclone [a-z]+ [^\n]*dump\.tmp/)
  })

  it('replaces the last backup and the fingerprint only after the upload succeeded', () => {
    const upload = backup.lastIndexOf('rclone copyto "$SIK_DIR/$FILENAME"')
    expect(upload).toBeGreaterThan(-1)
    expect(backup.indexOf('echo "$FINGERPRINT" > $SIK_DIR/last.fingerprint')).toBeGreaterThan(upload)
    expect(backup.indexOf('mv -f "$SIK_DIR/$FILENAME" $SIK_DIR/last.backup.age')).toBeGreaterThan(upload)
  })

  it('prunes only its own timestamped files', () => {
    const dumpPattern = new RegExp(/^DUMP_RE='(.+)'$/m.exec(prune)![1])
    const metaPattern = new RegExp(/^META_RE='(.+)'$/m.exec(prune)![1])
    expect('2026-12-21_23-00-03_ps.backup.age').toMatch(dumpPattern)
    expect('2026-12-21_23-00-03_ps.backup').toMatch(dumpPattern)
    expect('2026-12-21_23-00_ps.backup.age').toMatch(dumpPattern)
    expect('2026-12-21_23-00-03_ps.meta.age').toMatch(metaPattern)
    for (const other of [
      'ps.sql',
      '2026-12-21_23-00-03_vermehrung.backup.age',
      '2026-12-21_23-00-03_ps.backup.age.bak',
      'x2026-12-21_23-00-03_ps.backup.age',
    ]) {
      expect(other).not.toMatch(dumpPattern)
      expect(other).not.toMatch(metaPattern)
    }
    expect(prune).toContain('[ "${1:-}" = "--dry-run" ] && DRY_RUN=1')
    // the seven newest are kept, whatever their dates
    expect(prune).toMatch(/for \(\(i = n > 7 \? n - 7 : 0; i < n; i\+\+\)\)/)
  })

  it('is run by the wrapper inside the database container, and pings healthchecks.io', () => {
    expect(wrapper).toContain('docker exec ps_db bash ./backup.sh')
    expect(wrapper).toMatch(/0 23 \* \* \* \/root\/backup\/backup\.sh/)
    expect(wrapper).toContain('"$HEALTHCHECK_URL/fail"')
    expect(wrapper).toMatch(/\[ -f \/root\/backup\/healthcheck\.env \] && \. \/root\/backup\/healthcheck\.env/)
  })
})

describe('what the backup needs on the VM', () => {
  it('the database image carries age, rclone and the two scripts', () => {
    const finalStage = dockerfile.slice(dockerfile.lastIndexOf('\nFROM '))
    expect(finalStage).toMatch(/^ {2}age \\$/m)
    expect(finalStage).toMatch(/^ {2}rclone \\$/m)
    expect(finalStage).toContain('COPY backup.sh prune-backups.sh /')
  })

  it('the production database container mounts the backup state, the upload configuration and the env file', () => {
    expect(listOf(read('backend', 'docker-compose.yml'), 'db', 'volumes')).toEqual([
      'pg_data:/var/lib/postgresql',
      'sik_data:/sik_data',
      '/root/backup/rclone.conf:/root/.config/rclone/rclone.conf:ro',
      '/root/ps/.env:/backup-env/.env:ro',
    ])
    expect(read('backend', 'docker-compose.yml')).toMatch(/^ {2}sik_data:$/m)
  })

  it('the dev stack mounts none of the paths of the VM', () => {
    const devCompose = read('backend-dev', 'docker-compose.yml')
    for (const path of ['/root/backup', '/backup-env', '/sik_data', 'rclone']) {
      expect(devCompose).not.toContain(path)
    }
  })

  it('the destructive deploy refuses while the database is not backed up', () => {
    expect(deploy).toContain('--allow-no-backup) ALLOW_NO_BACKUP=1 ;;')
    expect(deploy).toContain('bash /backup.sh fingerprint')
    expect(deploy).toContain('/sik_data/last.fingerprint')
    expect(deploy).toMatch(
      /if \[ "\$FROM_SCRATCH" = 1 \]; then\n(?: {2}#[^\n]*\n)* {2}if \[ "\$ALLOW_NO_BACKUP" = 0 \]; then/,
    )
  })
})

describe('the restore drill on the notebook', () => {
  it('is an npm script that takes the address of the VM from the gitignored env file', () => {
    expect(JSON.parse(read('package.json')).scripts.fetchBackup).toBe(
      'node scripts/fetchBackup.mjs',
    )
    expect(fetchBackup).toContain("valueOf('.deploy-backend.env', 'PS_DEPLOY_SERVER')")
    // an address has no place in a public repository
    expect(fetchBackup).not.toMatch(/root@/)
    expect(fetchBackup).not.toMatch(/\b\d{1,3}(?:\.\d{1,3}){3}\b/)
    expect(fetchBackup).toContain("'.config', 'age', 'keys.txt'")
  })

  it("reads the archive with the dev container's own tools, and no password", () => {
    // the notebook's pg_restore can be older than the archive
    expect(fetchBackup).toContain("['exec', '-i', 'ps_db', client, ...clientArgs]")
    expect(fetchBackup).toContain("inDevDb('pg_restore', ['--list']")
    expect(fetchBackup).toContain("'-U', 'postgres', '-d', scratchDatabase")
    for (const secret of ['DATABASE_URL', 'PASSWORD', 'backend-dev/.env']) {
      expect(fetchBackup).not.toContain(secret)
    }
  })

  it('feeds psql through stdin, drops the scratch database on every path, and leaves stdin alone', () => {
    // a backslash command such as \gexec cannot share -c with sql
    expect(fetchBackup).toMatch(/inDevDb\('psql', \[[^\]]+\], sql\)/)
    expect(fetchBackup).not.toContain("'-c',")
    expect(fetchBackup).toMatch(
      /\} finally \{\n {2}step\('dropping the scratch database', dropScratch\(\)\)\n\}/,
    )
    // ssh would otherwise take the stdin of whatever runs the drill
    const sshCalls = fetchBackup.match(/run\('ssh', \[/g) ?? []
    expect(sshCalls).toHaveLength(1)
    expect(fetchBackup).toContain("run('ssh', ['-n', '-o', 'BatchMode=yes', ...commandArgs])")
    expect(fetchBackup).not.toContain("run('ssh', ['-o'")
  })

  it('is documented in its npm form, which needs the double dash', () => {
    expect(read('CLAUDE.md')).toContain('`npm run fetchBackup -- --restore`')
  })
})
