import { mkdir, open, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'

const lockPath = (dataDir: string) => join(dataDir, 'agent.lock')

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // a process of another user is alive too: we may just not signal it
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * The agent that holds the data directory, if one is running. The lock is a
 * file with the pid; one left behind by a process that is gone counts for
 * nothing.
 */
export const lockHolder = async (dataDir: string): Promise<number | null> => {
  const content = await readFile(lockPath(dataDir), 'utf8').catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return ''
      throw error
    },
  )
  const pid = Number(content.trim())
  return Number.isInteger(pid) && pid > 0 && isRunning(pid) ? pid : null
}

/**
 * Makes this process the one agent over a data directory: two agents over
 * one PGlite data directory would corrupt it. Returns what releases the lock.
 */
export const acquireLock = async (
  dataDir: string,
): Promise<() => Promise<void>> => {
  await mkdir(dataDir, { recursive: true })
  const path = lockPath(dataDir)
  for (;;) {
    try {
      const handle = await open(path, 'wx')
      await handle.writeFile(`${process.pid}\n`)
      await handle.close()
      return () => rm(path, { force: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const holder = await lockHolder(dataDir)
      if (holder !== null) {
        throw new Error(
          `another agent serves ${dataDir} (pid ${holder}) — stop it first`,
          { cause: error },
        )
      }
      await rm(path, { force: true })
    }
  }
}
