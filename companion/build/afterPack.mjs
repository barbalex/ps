import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'

/**
 * electron-builder's `afterPack` hook, for macOS: it staples the
 * notarization's ticket to the app.
 *
 * electron-builder notarizes and never staples. Its `afterPack` runs after the
 * notarization and before the installers are made of the app, so the app
 * inside the dmg carries its own ticket, and Gatekeeper accepts it without
 * asking Apple. The workflow reads the staple back (`xcrun stapler validate`,
 * .github/workflows/companion-installers.yml).
 *
 * A build that signed nothing leaves Electron's ad-hoc signature, and an app
 * that was not notarized has no ticket: there is nothing to staple, and the
 * hook lets it be.
 */

const run = promisify(execFile)

/** whether the app is signed with a Developer ID — not ad hoc */
const signedWithDeveloperId = async (app) => {
  // codesign says what it knows of a signature on its error output
  const { stderr } = await run('codesign', ['-d', '--verbose=2', app])
  return /^Authority=Developer ID Application:/m.test(stderr)
}

export default async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  const app = join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
  )
  if (!(await signedWithDeveloperId(app))) return
  await run('xcrun', ['stapler', 'staple', app])
}
