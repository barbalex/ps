import { execFile } from 'node:child_process'
import { unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

/**
 * electron-builder's hooks `afterPack` and `afterAllArtifactBuild`, for
 * macOS: what it leaves of the notarization.
 *
 * electron-builder notarizes and never staples, and it does not sign an
 * image it makes unless the configuration says so (`dmg.sign`). Gatekeeper
 * refuses to open a downloaded image that is not both signed and notarized:
 * on 20 December 2026 its assessor rejected one that was notarized and
 * stapled, but not signed.
 *
 *   afterPack              after the notarization of the app, before the
 *                          installers are made of it: the ticket is stapled
 *                          to the app, so that the app inside the image
 *                          carries its own
 *   afterAllArtifactBuild  once everything is made, when the keychain
 *                          electron-builder signed with is gone: each signed
 *                          image is notarized — with the App Store Connect
 *                          key in APPLE_API_KEY, APPLE_API_KEY_ID and
 *                          APPLE_API_ISSUER, as electron-builder reads it —,
 *                          and its ticket is stapled to it
 *
 * electron-builder measures an image before its ticket is in it, for
 * latest-mac.yml and its block map. The block map goes, for it is wrong
 * now; the metadata is written anew after the build
 * (scripts/refreshUpdateMetadata.mjs — the workflow does).
 *
 * A build that signed nothing leaves Electron's ad-hoc signature, and what
 * was not notarized has no ticket: there is nothing to do, and the hooks
 * let it be.
 */

const run = promisify(execFile)

/** the Developer ID Application a code is signed with — or null */
const developerIdOf = async (code) => {
  // codesign says what it knows of a signature on its error output, and
  // ends with an error for code that is not signed
  const signed = await run('codesign', ['-d', '--verbose=2', code]).then(
    ({ stderr }) => stderr,
    () => '',
  )
  return /^(Authority=Developer ID Application:.*)$/m.exec(signed)?.[1] ?? null
}

export const afterPack = async (context) => {
  if (context.electronPlatformName !== 'darwin') return
  const app = join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
  )
  if (!(await developerIdOf(app))) return
  await run('xcrun', ['stapler', 'staple', app])
}

/** the notarization's key as the workflow hands it on: APPLE_API_KEY is a .p8 */
const notaryKey = () => {
  const { APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER } = process.env
  if (!APPLE_API_KEY || !APPLE_API_KEY_ID || !APPLE_API_ISSUER) return null
  return [
    '--key',
    APPLE_API_KEY,
    '--key-id',
    APPLE_API_KEY_ID,
    '--issuer',
    APPLE_API_ISSUER,
  ]
}

export const afterAllArtifactBuild = async (context) => {
  const key = notaryKey()
  for (const artifact of context.artifactPaths) {
    if (!artifact.endsWith('.dmg')) continue
    if (!(await developerIdOf(artifact))) continue
    if (key === null) {
      console.warn(
        `${artifact} is signed and not notarized: no App Store Connect key in APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER`,
      )
      continue
    }
    await run('xcrun', ['notarytool', 'submit', artifact, ...key, '--wait'])
    await run('xcrun', ['stapler', 'staple', artifact])
    await unlink(`${artifact}.blockmap`).catch(() => {})
  }
}
