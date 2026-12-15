import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it } from 'vitest'

// The update metadata of a Windows installer, written anew for the file as it
// is signed — `latest.yml`, as the packaging tool writes it of the installer it
// made.

const run = promisify(execFile)
const companion = process.cwd()
const script = join(companion, 'scripts', 'refreshUpdateMetadata.mjs')
const INSTALLER = 'ps-gis-companion-win-x64.exe'

/** as the packaging tool writes it, of one installer */
const metadataOf = (digest: string, size: number) => `version: 0.1.10
files:
  - url: ${INSTALLER}
    sha512: ${digest}
    size: ${size}
path: ${INSTALLER}
sha512: ${digest}
releaseDate: '2026-12-15T10:00:00.000Z'
`

/** as electron-updater reads it: the digest of the file's bytes, in base64 */
const digestOf = (bytes: Buffer) =>
  createHash('sha512').update(bytes).digest('base64')

let directory: string | null = null
afterEach(async () => {
  if (directory !== null) await rm(directory, { recursive: true, force: true })
  directory = null
})

/** a directory of the test's, with the installer as the tool left it and its metadata */
const built = async () => {
  directory = await mkdtemp(join(tmpdir(), 'ps-companion-metadata-'))
  const installer = join(directory, INSTALLER)
  const metadata = join(directory, 'latest.yml')
  const unsigned = Buffer.from('the installer, as the tool made it')
  await writeFile(installer, unsigned)
  await writeFile(metadata, metadataOf(digestOf(unsigned), unsigned.length))
  return { installer, metadata }
}

const refresh = (...args: string[]) => run(process.execPath, [script, ...args])

describe('the update metadata of a signed installer', () => {
  it("says the signed file — its digest and its size — where the tool said the unsigned one's", async () => {
    const { installer, metadata } = await built()
    // the SignPath Foundation signs the finished installer, after the build
    const signed = Buffer.concat([
      Buffer.from('the installer, as the tool made it'),
      Buffer.from(' — and its signature'),
    ])
    await writeFile(installer, signed)
    await refresh(metadata, installer)
    // both digests: the file's under `files`, and the one of the release
    expect(await readFile(metadata, 'utf8')).toBe(
      metadataOf(digestOf(signed), signed.length),
    )
  })

  it('names what it wrote', async () => {
    const { installer, metadata } = await built()
    const { stdout } = await refresh(metadata, installer)
    expect(stdout).toContain(INSTALLER)
    expect(stdout).toContain('sha512')
  })

  it('writes nothing where the metadata names another file', async () => {
    const { installer, metadata } = await built()
    const ofAnother = metadataOf('of-another', 1).replaceAll(
      INSTALLER,
      'another-installer.exe',
    )
    await writeFile(metadata, ofAnother)
    await expect(refresh(metadata, installer)).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining(`another file than ${INSTALLER}`),
    })
    expect(await readFile(metadata, 'utf8')).toBe(ofAnother)
  })

  it('writes nothing where the metadata names more than one file', async () => {
    const { installer, metadata } = await built()
    const ofTwo = metadataOf('of-two', 1).replace(
      'files:\n',
      `files:\n  - url: beside-it.exe\n    sha512: beside\n    size: 1\n`,
    )
    await writeFile(metadata, ofTwo)
    await expect(refresh(metadata, installer)).rejects.toMatchObject({
      code: 1,
    })
    expect(await readFile(metadata, 'utf8')).toBe(ofTwo)
  })

  it('wants the metadata and the installer', async () => {
    await expect(refresh()).rejects.toMatchObject({ code: 1 })
  })
})
