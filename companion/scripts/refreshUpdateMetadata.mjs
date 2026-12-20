import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import process from 'node:process'

/**
 * The update metadata of an installer, written anew for the file as it is
 * after the build changed it.
 *
 * The packaging tool writes `latest.yml` — on macOS `latest-mac.yml` — of
 * the installer it made, for electron-updater: the file's size and its
 * digest. It measures the file before the build's last changes: a signature
 * given after the build, as a Windows installer's, or the notarization's
 * ticket stapled to a dmg (build/notarization.mjs), changes the file:
 *
 *   node scripts/refreshUpdateMetadata.mjs <latest.yml> <installer>
 *
 * `sha512` and `size` are written as electron-updater reads them: the digest
 * of the file's bytes, in base64. Nothing else in the file is touched. Where
 * the metadata names another file, or more than one, nothing is written.
 */

const [metadata, installer] = process.argv.slice(2)
if (metadata === undefined || installer === undefined) {
  console.error(
    'the update metadata and the signed installer: node scripts/refreshUpdateMetadata.mjs <latest.yml> <installer>',
  )
  process.exit(1)
}

const name = basename(installer)
const bytes = await readFile(installer)
const sha512 = createHash('sha512').update(bytes).digest('base64')
const before = await readFile(metadata, 'utf8')

const files = before.match(/^[ \t]*- url: /gm)?.length ?? 0
if (files !== 1 || !before.includes(`path: ${name}\n`)) {
  console.error(
    `${metadata} names ${
      files === 0 ? 'no file'
      : files > 1 ? `${files} files`
      : `another file than ${name}`
    }: nothing written`,
  )
  process.exit(1)
}

let digests = 0
let sizes = 0
const after = before.replace(
  /^([ \t]*)(sha512|size): [^\n]*$/gm,
  (_line, indent, key) => {
    if (key === 'sha512') {
      digests += 1
      return `${indent}sha512: ${sha512}`
    }
    sizes += 1
    return `${indent}size: ${bytes.length}`
  },
)
if (digests === 0 || sizes === 0) {
  console.error(`${metadata} says no digest or no size: nothing written`)
  process.exit(1)
}
await writeFile(metadata, after)
console.log(
  `${basename(metadata)} says ${name} as it is signed: ${bytes.length} bytes, sha512 ${sha512.slice(0, 12)}… — ${digests} ${digests === 1 ? 'digest' : 'digests'} and ${sizes} ${sizes === 1 ? 'size' : 'sizes'} written anew`,
)
