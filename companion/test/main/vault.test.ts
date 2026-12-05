import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest'

import { createVault, type SafeStorage } from '../../src/main/vault.ts'

// Where the companion keeps its device credential: encrypted with the
// operating system's key — a stand-in for Electron's safeStorage here — or,
// where there is no such key, nowhere.

/**
 * A stand-in for safeStorage: AES-GCM under a key of its own. Another key
 * is another computer — or the same one after its key was reset.
 */
const fakeSafeStorage = (
  key: Buffer = randomBytes(32),
  available = true,
): SafeStorage => ({
  isAsyncEncryptionAvailable: async () => available,
  encryptStringAsync: async (plainText) => {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const encrypted = Buffer.concat([
      cipher.update(plainText, 'utf8'),
      cipher.final(),
    ])
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
  },
  decryptStringAsync: async (encrypted) => {
    const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12))
    decipher.setAuthTag(encrypted.subarray(12, 28))
    return {
      result: Buffer.concat([
        decipher.update(encrypted.subarray(28)),
        decipher.final(),
      ]).toString('utf8'),
    }
  },
})

let dir = ''

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ps-companion-vault-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const credentialFile = () => join(dir, 'credential.bin')

describe('the vault', () => {
  it('keeps a credential encrypted, and gives it back', async () => {
    const safeStorage = fakeSafeStorage()
    const vault = await createVault({ dir, safeStorage, keyIsPublic: false })
    expect(vault.kind).toBe('os')
    expect(await vault.load()).toBeNull()

    const credential = randomBytes(32).toString('base64url')
    expect(await vault.save(credential)).toBe(true)

    // the file is the user's alone, and says nothing in plain
    const file = await stat(credentialFile())
    expect(file.mode & 0o777).toBe(0o600)
    expect(await readFile(credentialFile(), 'utf8')).not.toContain(credential)

    // a new vault over the same directory — the companion after a restart
    const again = await createVault({ dir, safeStorage, keyIsPublic: false })
    expect(await again.load()).toEqual({ credential })

    await again.clear()
    expect(await again.load()).toBeNull()
    await expect(stat(credentialFile())).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('says unreadable where no key of this computer reads the file', async () => {
    const first = await createVault({
      dir,
      safeStorage: fakeSafeStorage(),
      keyIsPublic: false,
    })
    expect(await first.save('the credential')).toBe(true)

    // the operating system's key changed
    const vault = await createVault({
      dir,
      safeStorage: fakeSafeStorage(),
      keyIsPublic: false,
    })
    expect(await vault.load()).toMatchObject({ unreadable: expect.any(String) })
  })

  it('keeps nothing where the key is the same on every computer', async () => {
    // Linux without a secret service: Electron's fallback
    const vault = await createVault({
      dir,
      safeStorage: fakeSafeStorage(),
      keyIsPublic: true,
    })
    expect(vault.kind).toBe('none')
    expect(await vault.save('the credential')).toBe(false)
    expect(await vault.load()).toBeNull()
    await expect(stat(credentialFile())).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('keeps nothing where there is no encryption at all', async () => {
    const vault = await createVault({
      dir,
      safeStorage: fakeSafeStorage(randomBytes(32), false),
      keyIsPublic: false,
    })
    expect(vault.kind).toBe('none')
  })

  it('says so where the credential could not be written', async () => {
    // a file where the directory should be: nothing can be made in it
    await writeFile(join(dir, 'blocked'), '')
    const vault = await createVault({
      dir: join(dir, 'blocked'),
      safeStorage: fakeSafeStorage(),
      keyIsPublic: false,
    })
    expect(await vault.save('the credential')).toBe(false)
    // reading it is the caller's to deal with: the place is not what it should be
    await expect(vault.load()).rejects.toMatchObject({ code: 'ENOTDIR' })
  })

  it('takes an empty file for no credential', async () => {
    await writeFile(credentialFile(), '')
    const vault = await createVault({
      dir,
      safeStorage: fakeSafeStorage(),
      keyIsPublic: false,
    })
    expect(await vault.load()).toBeNull()
  })
})
