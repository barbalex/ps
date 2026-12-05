import { rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { hasSchema, openDatabase } from './database.ts'
import { countEdits } from './edits.ts'
import { lockHolder } from './lock.ts'
import { ownerOf } from './ownership.ts'
import { overviewOf, sizeOf } from './overview.ts'
import type { DataReport, OwnerView } from './protocol.ts'

/**
 * What a data directory holds — and its deliberate removal
 * (local-postgis-sync-proposal.md, §6: "deliberate removal of local data").
 * For the agent's one run over a directory (main.ts, `--inspect-data` and
 * `--remove-data`), which the companion's window sets off where no agent
 * serves (src/main/dataRemoval.ts), and for the script's `--fresh` and
 * `--sign-out`.
 *
 * Removing is asked about twice, as it were: the edits the server has not
 * accepted yet are the user's work, so they refuse the removal unless it is
 * told to discard them — and the window shows them before, to copy.
 */

/** whether there is a database in the directory: PGlite's cluster says so by its version file */
const hasDatabase = async (dir: string) =>
  stat(join(dir, 'PG_VERSION')).then(
    () => true,
    () => false,
  )

/**
 * Refused: edits the server has not accepted yet. The fields are set one by
 * one — a parameter property is not erasable TypeScript, and the agent runs
 * under Electron's Node, which strips types and transforms nothing else
 * (test/agentUnderElectron.test.ts).
 */
export class EditsNotAccepted extends Error {
  readonly unsent: number
  readonly dir: string

  constructor(unsent: number, dir: string) {
    super(
      `${unsent} edit(s) in ${dir} are not accepted by the server: copy them from the companion's window — or discard them (--discard-edits)`,
    )
    this.name = 'EditsNotAccepted'
    this.unsent = unsent
    this.dir = dir
  }
}

const refuseWhileServed = async (dir: string) => {
  const holder = await lockHolder(dir)
  if (holder !== null) {
    throw new Error(`stop the agent that serves ${dir} first (pid ${holder})`)
  }
}

/** whose data the directory holds, as its file says — without when it was first opened, which is nobody's to show */
const whose = async (dir: string): Promise<OwnerView | null> => {
  const owner = await ownerOf(dir)
  return owner === null ? null : (
      {
        userId: owner.userId,
        email: owner.email,
        name: owner.name,
      }
    )
}

/** what the directory holds: nothing, or the projects, the edits, the size — and whose it is */
export const inspectData = async (dir: string): Promise<DataReport> => {
  const owner = await whose(dir)
  const nothing: DataReport = {
    present: false,
    bytes: 0,
    projects: [],
    edits: [],
    layers: [],
    owner,
    unsent: 0,
  }
  if (!(await hasDatabase(dir))) {
    // a directory that says whose data it holds is something to show and to
    // remove, with no database in it yet
    return owner === null ? nothing : (
        { ...nothing, present: true, bytes: await sizeOf(dir) }
      )
  }
  await refuseWhileServed(dir)
  const db = await openDatabase(dir)
  try {
    if (!(await hasSchema(db))) return nothing
    const overview = await overviewOf(db, dir)
    const counts = await countEdits(db)
    return {
      ...overview,
      owner,
      unsent: counts.pending + counts.rejected,
    }
  } finally {
    await db.close()
  }
}

/**
 * Removes the directory with everything in it: the synced rows — a new
 * download —, the workspace, and the edits that were not accepted yet.
 * Refused while an agent serves it, and while such edits exist unless told
 * to discard them.
 */
export const removeData = async (
  dir: string,
  { discardEdits }: { discardEdits: boolean },
): Promise<void> => {
  await refuseWhileServed(dir)
  if (!discardEdits && (await hasDatabase(dir))) {
    const db = await openDatabase(dir)
    try {
      if (await hasSchema(db)) {
        const counts = await countEdits(db)
        const unsent = counts.pending + counts.rejected
        if (unsent > 0) throw new EditsNotAccepted(unsent, dir)
      }
    } finally {
      await db.close()
    }
  }
  await rm(dir, { recursive: true, force: true })
}
