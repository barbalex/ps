import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { AgentUser } from './protocol.ts'

/**
 * Whose data a data directory holds — local-postgis-sync-proposal.md, §8. The
 * first agent that opens a directory for an account writes it down; another
 * account is refused. Nothing is wiped: the user is told whose it is and
 * where, and chooses — sign in with that account, or name another directory.
 */

/** the account a data directory belongs to */
export type Owner = {
  userId: string
  email: string
  name: string
  /** when the first agent opened the directory for the account */
  since: string
}

const ownerFile = (dataDir: string) => join(dataDir, 'owner.json')

/** whose data the directory holds, as its file says — null where it says nothing */
export const ownerOf = async (dataDir: string): Promise<Owner | null> => {
  let text: string
  try {
    text = await readFile(ownerFile(dataDir), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  let value: Partial<Owner>
  try {
    value = JSON.parse(text) as Partial<Owner>
  } catch {
    value = {}
  }
  if (typeof value !== 'object' || value === null || typeof value.userId !== 'string') {
    throw new Error(
      `the data directory ${dataDir} says not whose data it holds: ${ownerFile(dataDir)} is not readable`,
    )
  }
  return {
    userId: String(value.userId ?? ''),
    email: String(value.email ?? ''),
    name: String(value.name ?? ''),
    since: String(value.since ?? ''),
  }
}

/**
 * Makes the user the owner of the data directory — or refuses, where it is
 * another account's.
 */
export const claimOwnership = async (
  dataDir: string,
  user: AgentUser,
  now: () => Date = () => new Date(),
): Promise<void> => {
  const existing = await ownerOf(dataDir)
  if (existing !== null) {
    if (existing.userId === user.id) return
    // the companion's window can remove the data — deliberately, asked
    // (src/main/dataRemoval.ts); the script's user names another directory
    throw new Error(
      `the data directory ${dataDir} holds the data of ${existing.email || existing.userId}: sign in with that account, remove that data, or use another directory (--data-dir)`,
    )
  }
  await mkdir(dataDir, { recursive: true })
  const owner: Owner = {
    userId: user.id,
    email: user.email,
    name: user.name,
    since: now().toISOString(),
  }
  const path = ownerFile(dataDir)
  await writeFile(`${path}.tmp`, `${JSON.stringify(owner, null, 2)}\n`)
  await rename(`${path}.tmp`, path)
}
