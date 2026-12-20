import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { RELEASES_AT } from '../src/main/outside.ts'
import { APP_NAME } from '../src/main/state.ts'
import { newestOf } from '../src/main/update.ts'

/**
 * What the installers are decided to be — build/electron-builder.yml,
 * package.json, .github/workflows/companion-installers.yml, the actions every
 * workflow runs and the repository's .gitattributes — held on the text, as
 * tests/companionParity.test.ts holds the shell's boundaries: these fail by
 * name where a decision is undone, or where the three drift apart.
 */

/** the companion package — the working directory of its tests —, and the repository around it */
const companion = process.cwd()
const root = join(companion, '..')
const read = (...parts: string[]) =>
  readFileSync(join(companion, ...parts), 'utf8')

/** what a configuration says of a key, at the top of its block */
const says = (block: string, key: string): string => {
  const line = block
    .split('\n')
    .find((line) => line.trimStart().startsWith(`${key}: `))
  expect(line, `${key} in:\n${block}`).toBeDefined()
  return line!
    .trimStart()
    .slice(key.length + 2)
    .trim()
}

/** a block of the configuration: from its name to the next one at its side */
const block = (config: string, name: string): string => {
  const start = config.indexOf(`\n${name}:\n`)
  expect(start, `${name} in the configuration`).toBeGreaterThanOrEqual(0)
  const rest = config.slice(start + name.length + 3)
  const end = rest.search(/\n\S/)
  return end === -1 ? rest : rest.slice(0, end)
}

/** what a block lists, line by line */
const listed = (block: string): string[] =>
  block
    .split('\n')
    .map((line) => line.match(/^\s*- (.*)$/)?.[1])
    .filter((line): line is string => line !== undefined)

/** the size of a PNG, from its header */
const sizeOf = (file: string): [number, number] => {
  const png = readFileSync(join(companion, 'build', file))
  expect(png.subarray(1, 4).toString()).toBe('PNG')
  return [png.readUInt32BE(16), png.readUInt32BE(20)]
}

describe('the installers (build/electron-builder.yml)', () => {
  const config = read('build', 'electron-builder.yml')
  const pkg = JSON.parse(read('package.json'))

  it('are of one product, under one name on the desktop', () => {
    expect(says(config, 'productName')).toBe(APP_NAME)
    expect(says(config, 'appId')).toBe('app.promote-species.companion')
    // the executable, the desktop entry and the window's class are one name
    // — with the entry a checkout puts there (test/desktopEntry.test.ts)
    expect(says(block(config, 'linux'), 'executableName')).toBe(
      'ps-gis-companion',
    )
    expect(pkg.desktopName).toBe('ps-gis-companion.desktop')
    // the entry's file name follows the package's, and the window's class
    // does too (Electron reads desktopName): so the executable and the
    // package have to say one name
    expect(pkg.desktopName).toBe(
      `${says(block(config, 'linux'), 'executableName')}.desktop`,
    )
    expect(read('src', 'main', 'index.ts')).toContain(
      "app.setDesktopName('ps-gis-companion.desktop')",
    )
  })

  it('ship the agent as its files, and pack nothing into an asar', () => {
    // the agent runs under the Node Electron brings, which reads no asar
    expect(says(config, 'asar')).toBe('false')
    expect(listed(block(config, 'files'))).toEqual([
      // the window, the preload and the main process
      'dist/**',
      // the agent, its SQL and the files mirrored from the app
      'src/agent/**',
      'src/shared/**',
      'build/icon.png',
      'build/tray.png',
    ])
    // what the agent reads from disk at run time lies under what ships
    // (src/agent/paths.ts): its own SQL, and the files mirrored from the app
    expect(readdirSync(join(companion, 'src', 'agent', 'sql'))).toEqual([
      'gis-schema.sql',
    ])
    expect(
      readdirSync(join(companion, 'src', 'shared', 'sql')).length,
    ).toBeGreaterThan(0)
  })

  it('are named the same in every release, with no version in the name', () => {
    const name = says(config, 'artifactName')
    expect(name).toBe('ps-gis-companion-${os}-${arch}.${ext}')
    expect(name).not.toContain('version')
    // and by these names the companion finds its own installer (update.ts)
    const asset = (file: string) => ({
      name: file,
      browser_download_url: `${RELEASES_AT}/download/companion-v1.0.0/${file}`,
    })
    for (const [system, file] of [
      ['darwin-arm64', 'ps-gis-companion-mac-arm64.dmg'],
      ['win32-x64', 'ps-gis-companion-win-x64.exe'],
    ] as const) {
      const found = newestOf(
        [
          {
            tag_name: 'companion-v1.0.0',
            html_url: `${RELEASES_AT}/tag/companion-v1.0.0`,
            assets: [asset(file)],
          },
        ],
        '0.0.1',
        system,
      )
      expect(found?.address, system).toBe(
        `${RELEASES_AT}/download/companion-v1.0.0/${file}`,
      )
    }
  })

  it('are made for the systems that can be tested, and installed per user where no administrator is needed', () => {
    const linux = block(config, 'linux')
    expect(listed(linux)).toEqual(
      expect.arrayContaining(['target: deb', 'target: rpm']),
    )
    expect(linux.match(/arch: \[x64\]/g)).toHaveLength(2)
    const mac = block(config, 'mac')
    expect(listed(mac)).toContain('target: dmg')
    expect(mac).toContain('arch: [arm64]')
    expect(listed(block(config, 'win'))).toContain('target: nsis')
    const nsis = block(config, 'nsis')
    expect(says(nsis, 'perMachine')).toBe('false')
    expect(says(nsis, 'oneClick')).toBe('false')
    // what the companion owns stays: the local data and the kept sign-in
    expect(says(nsis, 'deleteAppDataOnUninstall')).toBe('false')
  })

  it('are published where the companion looks for a newer one', () => {
    const publish = block(config, 'publish')
    expect(says(publish, 'provider')).toBe('github')
    expect(says(publish, 'owner')).toBe('barbalex')
    expect(says(publish, 'repo')).toBe('ps')
    expect(RELEASES_AT).toBe('https://github.com/barbalex/ps/releases')
  })

  it('are made from the built shell, into a folder nothing else reads', () => {
    expect(pkg.scripts.dist).toMatch(/^npm run build && /)
    expect(pkg.scripts.dist).toContain('--config build/electron-builder.yml')
    expect(says(block(config, 'directories'), 'output')).toBe('release/dist')
    expect(read('.gitignore')).toContain('release/')
    expect(readFileSync(join(root, '.prettierignore'), 'utf8')).toContain(
      'companion/release',
    )
  })

  it('carry the icon in every size a desktop asks for', () => {
    expect(sizeOf('icon.png')).toEqual([1024, 1024])
    const sizeOfName = (icon: string) => Number(icon.replace('.png', ''))
    const icons = readdirSync(join(companion, 'build', 'icons')).sort(
      (a, b) => sizeOfName(a) - sizeOfName(b),
    )
    expect(icons).toEqual([
      '16.png',
      '24.png',
      '32.png',
      '48.png',
      '64.png',
      '128.png',
      '256.png',
      '512.png',
    ])
    for (const icon of icons) {
      expect(sizeOf(`icons/${icon}`)).toEqual([
        sizeOfName(icon),
        sizeOfName(icon),
      ])
    }
  })
})

describe('the release (.github/workflows/companion-installers.yml)', () => {
  const workflow = readFileSync(
    join(root, '.github', 'workflows', 'companion-installers.yml'),
    'utf8',
  )

  it('is cut from a tag only — a manual run builds, and publishes nothing', () => {
    expect(workflow).toContain("tags: ['companion-v*']")
    expect(workflow).toContain('workflow_dispatch:')
    // the job that publishes stands behind the three that build, and only on a tag
    expect(workflow).toMatch(
      /needs: \[linux, macos, windows\]\s*\n(?:\s*#[^\n]*\n)*\s*if: startsWith\(github\.ref, 'refs\/tags\/companion-v'\)/,
    )
    expect(workflow.match(/contents: write/g)).toHaveLength(1)
    expect(workflow).toMatch(/permissions:\s*\n\s*contents: read/)
  })

  it('builds on the three systems, from what the companion pins', () => {
    expect(workflow).toContain('runs-on: ubuntu-latest')
    expect(workflow).toContain('runs-on: macos-latest')
    expect(workflow).toContain('runs-on: windows-latest')
    expect(workflow.match(/node-version-file: \.nvmrc/g)).toHaveLength(4)
    expect(workflow.match(/run: npm ci/g)).toHaveLength(3)
    // what the configuration decides, not the command line
    expect(workflow).toContain('npm run dist -- --linux deb rpm')
    expect(workflow).toContain('npm run dist -- --mac dmg --arm64')
    expect(workflow).toContain('npm run dist -- --win nsis --x64')
  })

  it('builds the same bytes on all three systems — the repository checks out with LF everywhere', () => {
    // Windows checks a text file out with CRLF by default — so the Windows
    // installer of 0.1.0 carried them, where the other two carry LF. One
    // line holds every text file to LF: all of the repository, for the SQL
    // mirrored into the companion is held to the app's byte for byte
    const attributes = readFileSync(join(root, '.gitattributes'), 'utf8')
    expect(attributes).toMatch(/^\* text=auto eol=lf$/m)
    // and no other line gives any path another ending
    expect(attributes.match(/eol=(?!lf\b)\S+/g)).toBeNull()
  })

  it('refuses a tag that names another version than the companion does, and lists the checksums', () => {
    expect(workflow).toContain('tag="${GITHUB_REF_NAME#companion-v}"')
    expect(workflow).toContain("require('./companion/package.json').version")
    // a mismatch ends the job — before anything is published. (A plain
    // pattern: one with a lazy loop over lines took minutes to fail.)
    expect(workflow).toMatch(
      /\[ "\$tag" != "\$own" \]; then\n\s+echo [^\n]+\n\s+exit 1\n\s+fi\n/,
    )
    expect(workflow).toContain('sha256sum *.deb *.rpm *.dmg *.exe > SHA256SUMS')
    // a regular release, which counts as "latest" — the docs page's download
    // links depend on it (§14). The owner's decision of 8 December 2026, from
    // companion-v0.1.5 on; the five before were pre-releases for the pilot
    expect(workflow).not.toContain('--prerelease')
    expect(workflow).toContain('name: The release')
  })

  it('signs and notarizes on macOS from five secrets — and a release with the identity comes out signed, or not at all', () => {
    const config = read('build', 'electron-builder.yml')
    // electron-builder notarizes where the key's variables are
    // (companion/README.md, "Installers")
    expect(says(block(config, 'mac'), 'notarize')).toBe('true')
    expect(says(block(config, 'mac'), 'hardenedRuntime')).toBe('true')
    // the owner's decisions of 15 December 2026: the identity is the person's,
    // and the notarization's key is an App Store Connect one
    for (const secret of [
      'CSC_LINK',
      'CSC_KEY_PASSWORD',
      'APPLE_API_KEY',
      'APPLE_API_KEY_ID',
      'APPLE_API_ISSUER',
    ]) {
      expect(workflow).toContain(`secrets.${secret}`)
    }
    // electron-builder finds the identity by itself, in the keychain it makes
    // of CSC_LINK — and nothing turns that off: with
    // CSC_IDENTITY_AUTO_DISCOVERY false it signs nothing and says so as a
    // warning only, as the first build with the secrets did (20 December 2026)
    expect(workflow).not.toMatch(/^\s*CSC_IDENTITY_AUTO_DISCOVERY:/m)
    // a secret that does not exist is empty in a job's env — and
    // electron-builder takes an empty CSC_LINK for a set one: the trial run of
    // 15 December 2026 failed so, with "… not a file". So the secrets come
    // under names of their own, and a step hands them on where they are
    expect(workflow).not.toMatch(/^\s*CSC_LINK: \$\{\{/m)
    expect(workflow).not.toMatch(/^\s*APPLE_API_KEY_ID: \$\{\{/m)
    for (const handed of [
      'echo "CSC_LINK=$CSC_LINK_SECRET"',
      'echo "CSC_KEY_PASSWORD=$CSC_KEY_PASSWORD_SECRET"',
      'echo "APPLE_API_KEY_ID=$APPLE_API_KEY_ID_SECRET"',
      'echo "APPLE_API_ISSUER=$APPLE_API_ISSUER_SECRET"',
      'echo "APPLE_API_KEY=$RUNNER_TEMP/AuthKey.p8"',
    ]) {
      expect(workflow).toContain(handed)
    }
    // handed on where the identity is, and nowhere else
    expect(workflow).toMatch(
      /if: env\.CSC_LINK_SECRET != ''\s*\n\s+run: \|\s*\n\s+\{\s*\n\s+echo "CSC_LINK=\$CSC_LINK_SECRET"/,
    )
    // a release built with the identity is signed — or fails
    expect(workflow).toMatch(
      /refs\/tags\/companion-v'\) && env\.CSC_LINK_SECRET != ''\s*\n\s+run: echo "FLAGS=-c\.forceCodeSigning=true"/,
    )
    // read back: the signature, Gatekeeper's verdict, the staple — and a start
    // under the hardened runtime, where an Electron without its entitlements
    // dies at once
    for (const read_ of [
      'codesign --verify --deep --strict',
      'spctl --assess --type execute',
      'source=Notarized Developer ID',
      'xcrun stapler validate',
      'kill -0 "$shell"',
    ]) {
      expect(workflow).toContain(read_)
    }
    // the agent runs under it too — started by hand, as the script, against
    // addresses that reach nothing: as far as its sign-in, and it says why
    // that failed. Its port is no proof: it writes one only once it is signed
    // in, and on a directory of the run's nobody is (20 December 2026)
    for (const said of [
      'ELECTRON_RUN_AS_NODE=1 "$app/Contents/MacOS/PS GIS companion"',
      '"$app/Contents/Resources/app/src/agent/main.ts"',
      `grep -qx 'fetch failed' "$RUNNER_TEMP/agent.err"`,
    ]) {
      expect(workflow).toContain(said)
    }
    expect(workflow).not.toContain('"$data/port"')
    // what was read travels with the installer, and the release says it
    expect(workflow).toContain('release/dist/signed-macos.txt')
  })

  it('staples the notarization to the app before the installers are made of it', () => {
    const config = read('build', 'electron-builder.yml')
    const hook = read('build', 'notarization.mjs')
    // electron-builder notarizes and never staples. Its afterPack hook runs
    // after the notarization and before the installers
    expect(says(config, 'afterPack')).toBe('./build/notarization.mjs')
    expect(hook).toContain("'stapler', 'staple'")
    // for macOS alone, and an app that kept Electron's ad-hoc signature — a
    // build without the secrets — is left alone: it has no ticket
    expect(hook).toContain("electronPlatformName !== 'darwin'")
    expect(hook).toContain('Authority=Developer ID Application:')
    // the hook ships with the repository, not with the app
    expect(listed(block(config, 'files'))).not.toContain('build/**')
  })

  it('has the image signed, notarized and stapled too — Gatekeeper refuses one that is not all three', () => {
    const config = read('build', 'electron-builder.yml')
    const hook = read('build', 'notarization.mjs')
    // electron-builder signs an image only when told to, while it holds the
    // identity; the keychain is gone by its last hook, which has the signed
    // image notarized — with the key electron-builder notarized the app by —
    // and stapled. On 20 December 2026 Gatekeeper's assessor rejected an
    // image that was notarized and stapled, but not signed
    expect(says(block(config, 'dmg'), 'sign')).toBe('true')
    expect(says(config, 'afterAllArtifactBuild')).toBe(
      './build/notarization.mjs',
    )
    for (const said of [
      "'notarytool', 'submit'",
      'APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER',
    ]) {
      expect(hook).toContain(said)
    }
    // an image that kept no signature — a build without the secrets — is
    // left alone
    expect(hook.match(/developerIdOf\(artifact\)/g)).toHaveLength(1)
    // the image was measured before its ticket was in it: the block map goes,
    // and the metadata is written anew before the job reads the image back
    expect(hook).toContain('unlink(`${artifact}.blockmap`)')
    for (const read_ of [
      'codesign --verify --verbose=2 "$dmg"',
      'spctl --assess --type open --context context:primary-signature',
      'xcrun stapler validate "$dmg"',
      'node scripts/refreshUpdateMetadata.mjs release/dist/latest-mac.yml "$dmg"',
    ]) {
      expect(workflow).toContain(read_)
    }
  })

  it('builds Windows unsigned and records that for the release notes', () => {
    const win = block(read('build', 'electron-builder.yml'), 'win')
    const uncommented = win
      .split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .join('\n')
    expect(uncommented).not.toMatch(/sign|certificate/i)
    expect(workflow).toContain(
      'echo "not signed" > release/dist/signed-windows.txt',
    )
    expect(workflow).toContain('the Windows installer is not signed')
    expect(workflow).not.toContain('sign-windows:')
  })

  it('says in its notes what is signed — read from what the builds wrote', () => {
    expect(workflow).toContain('The installers are not signed yet')
    expect(workflow).toContain('notarized by Apple')
    expect(workflow).toContain('the installer for Windows is not signed')
    // where a release is not signed, the run says so
    expect(workflow).toContain('::warning::a release')
  })
})

describe('the workflows (.github/workflows)', () => {
  it('run their actions on Node 24 — a Node 20 one is forced onto it, with a warning on every job', () => {
    // until 20 December 2026 the four were at their Node 20 majors, v4, and
    // every run carried a warning for each
    const node20 = [
      /actions\/checkout@v[0-4]\b/,
      /actions\/setup-node@v[0-4]\b/,
      /actions\/upload-artifact@v[0-4]\b/,
      /actions\/download-artifact@v[0-4]\b/,
    ]
    const workflows = join(root, '.github', 'workflows')
    for (const file of readdirSync(workflows)) {
      const text = readFileSync(join(workflows, file), 'utf8')
      for (const pattern of node20) {
        expect(text, `${file}: ${pattern.source}`).not.toMatch(pattern)
      }
    }
  })
})
