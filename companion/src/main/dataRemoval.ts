import { isDataReport, type DataReport } from '../agent/protocol.ts'
import type { AgentProcess } from './supervisor.ts'

/**
 * The agent's one run over the data directory — not the agent that serves:
 * it says what the directory holds, or removes it, and ends
 * (src/agent/localData.ts). The main process holds no database, so where no
 * agent runs — signed out, refused, stopped — this is how it comes at what
 * is there, and how the window removes it. Where an agent runs, it is asked
 * (supervisor.ts), after it was ended for a removal.
 *
 * Without Electron: `spawn` starts the run as index.ts starts the agent,
 * with the flags given; the test hands a process of its own.
 */

/** how long the one run has to say what it came to */
export const RUN_TIMEOUT_MS = 120_000

export type Removal = {
  /** what the data directory holds */
  inspect(): Promise<DataReport>
  /**
   * Removes the data directory with everything in it. Refused while another
   * agent serves it, and while edits wait that the server has not accepted —
   * unless told to discard them.
   */
  remove(discardEdits: boolean): Promise<void>
}

export type RemovalOptions = {
  timeoutMs?: number
}

export const createRemoval = (
  spawn: (flags: string[]) => AgentProcess,
  { timeoutMs = RUN_TIMEOUT_MS }: RemovalOptions = {},
): Removal => {
  /**
   * The one run: answered once it reported, refused where it ended without
   * — and gone only once it ended. A run holds the data directory from the
   * moment it opens it until it ends, and another run's PGlite then finds it
   * held and fails to start: so one run at a time, each started once the one
   * before is gone, however that ended. (Found in the shell's check: a
   * removal clicked on what the window still showed from before started its
   * run while the look asked for at the sign-out was booting.)
   */
  const once = (flags: string[]) => {
    let own: AgentProcess
    try {
      own = spawn(flags)
    } catch (error) {
      const refused = Promise.reject(
        error instanceof Error ? error : new Error(String(error)),
      )
      return { told: refused, gone: Promise.resolve() }
    }
    let refusal: string | null = null
    let settle: (error: Error | null, report?: DataReport) => void = () =>
      undefined
    const told = new Promise<DataReport>((resolve, reject) => {
      settle = (error, report) => {
        clearTimeout(timer)
        if (error !== null) reject(error)
        else resolve(report!)
      }
    })
    // ended — or never was, where it could not be spawned
    const gone = new Promise<void>((resolve) => {
      own.on('exit', () => resolve())
      own.on('error', () => resolve())
    })
    const timer = setTimeout(() => {
      own.kill('SIGKILL')
      settle(
        new Error(
          `the run over the data directory said nothing in ${Math.round(timeoutMs / 1000)} s`,
        ),
      )
    }, timeoutMs)
    own.on('message', (message) => {
      if (typeof message !== 'object' || message === null) return
      const sent = message as Record<string, unknown>
      // the channel is the agent's: only what is a report passes
      if (sent.event === 'report' && isDataReport(sent.report)) {
        settle(null, sent.report)
      } else if (sent.event === 'fatal') {
        refusal =
          typeof sent.error === 'string' ?
            sent.error
          : 'the agent did not say why'
      }
    })
    own.on('error', (error) =>
      settle(new Error(`the agent could not be started: ${error.message}`)),
    )
    own.on('exit', (code, signal) =>
      settle(
        new Error(
          refusal ??
            `the run over the data directory ended with ${signal === null ? `code ${code}` : signal} before it said what it came to`,
        ),
      ),
    )
    return { told, gone }
  }

  /** the run that is there, gone once it ended — null where none is */
  let ending: Promise<void> | null = null
  const run = (flags: string[]): Promise<DataReport> => {
    // nothing is there: the run starts now
    if (ending === null) {
      const one = once(flags)
      ending = one.gone.then(() => {
        ending = null
      })
      return one.told
    }
    // asked for while one is there: started once that is gone, in its turn
    return ending.then(() => run(flags))
  }

  return {
    inspect: () => run(['--inspect-data']),
    remove: async (discardEdits) => {
      await run(
        discardEdits ? ['--remove-data', '--discard-edits'] : ['--remove-data'],
      )
    },
  }
}
