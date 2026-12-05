import { safeStorage } from 'electron'
import { chmod, mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'

/**
 * Where the companion keeps its device credential — local-postgis-sync-
 * proposal.md, §8: encrypted with a key of the operating system, in the
 * application's user data.
 *
 * Electron's safeStorage is an encryption, not a keychain: there is no call
 * that stores a password and hands it back — what it takes is a text to
 * encrypt and an encrypted one to read. So the companion keeps the encrypted
 * credential in a file of its own. On Linux without a secret service Electron
 * falls back to a key that is the same on every computer: then nothing is
 * kept, and the companion is signed in for the session only (identity.ts
 * says so in the window).
 *
 * The vault itself needs no Electron — a test passes an encryption of its
 * own; createElectronVault binds the real one.
 */

export type Vault = {
  /** 'os': encrypted with a key of the operating system; 'none': nothing is kept */
  readonly kind: 'os' | 'none'
  /**
   * The stored credential; null when there is none. Unreadable when the file
   * is there and no key of this computer reads it — the operating system's
   * was reset.
   */
  load(): Promise<Loaded>
  /** keeps the credential; false when it could not be written */
  save(credential: string): Promise<boolean>
  /** forgets the credential */
  clear(): Promise<void>
}

export type Loaded = { credential: string } | { unreadable: string } | null

/** what Electron's safeStorage does, as far as the vault needs it */
export type SafeStorage = {
  isAsyncEncryptionAvailable(): Promise<boolean>
  encryptStringAsync(plainText: string): Promise<Buffer>
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string }>
}

export type VaultOptions = {
  /** the application's user data */
  dir: string
  safeStorage: SafeStorage
  /** the key is the same on every computer: what it encrypts is as good as plain */
  keyIsPublic: boolean
}

/** the file the encrypted credential lives in */
const credentialFile = (dir: string) => join(dir, 'credential.bin')

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

export const createVault = async ({
  dir,
  safeStorage,
  keyIsPublic,
}: VaultOptions): Promise<Vault> => {
  if (keyIsPublic || !(await safeStorage.isAsyncEncryptionAvailable())) {
    return {
      kind: 'none',
      load: async () => null,
      save: async () => false,
      clear: async () => undefined,
    }
  }
  const path = credentialFile(dir)
  return {
    kind: 'os',
    async load() {
      let encrypted: Buffer
      try {
        encrypted = await readFile(path)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
      if (encrypted.length === 0) return null
      try {
        const { result } = await safeStorage.decryptStringAsync(encrypted)
        return { credential: result }
      } catch (error) {
        return { unreadable: messageOf(error) }
      }
    },
    async save(credential) {
      try {
        const encrypted = await safeStorage.encryptStringAsync(credential)
        await mkdir(dir, { recursive: true })
        // written beside it and renamed: the file is the whole credential or none
        const temporary = `${path}.tmp`
        const handle = await open(temporary, 'w', 0o600)
        try {
          await handle.writeFile(encrypted)
        } finally {
          await handle.close()
        }
        // the user alone reads it — also where the file existed before
        await chmod(temporary, 0o600)
        await rename(temporary, path)
        return true
      } catch {
        // said by the caller, who knows what was to be kept
        await rm(`${path}.tmp`, { force: true }).catch(() => undefined)
        return false
      }
    },
    async clear() {
      await rm(path, { force: true })
      await rm(`${path}.tmp`, { force: true })
    },
  }
}

export const createElectronVault = (dir: string): Promise<Vault> =>
  createVault({
    dir,
    safeStorage,
    // Linux without a secret service: Electron's fallback key is no secret
    keyIsPublic:
      process.platform === 'linux' &&
      safeStorage.getSelectedStorageBackend() === 'basic_text',
  })
