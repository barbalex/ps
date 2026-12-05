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
  /** the one run: done once it reported, refused where it ended without */
  const run = (flags: string[]): Promise<DataReport> =>
    new Promise((resolve, reject) => {
      let own: AgentProcess
      try {
        own = spawn(flags)
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)))
        return
      }
      let refused: string | null = null
      const finish = (error: Error | null, report?: DataReport) => {
        clearTimeout(timer)
        if (error !== null) reject(error)
        else resolve(report!)
      }
      const timer = setTimeout(() => {
        own.kill('SIGKILL')
        finish(
          new Error(
            `the run over the data directory said nothing in ${Math.round(timeoutMs / 1000)} s`,
          ),
        )
      }, timeoutMs)
      own.on('message', (message) => {
        if (typeof message !== 'object' || message === null) return
        const told = message as Record<string, unknown>
        // the channel is the agent's: only what is a report passes
        if (told.event === 'report' && isDataReport(told.report)) {
          finish(null, told.report)
        } else if (told.event === 'fatal') {
          refused =
            typeof told.error === 'string' ?
              told.error
            : 'the agent did not say why'
        }
      })
      own.on('error', (error) =>
        finish(new Error(`the agent could not be started: ${error.message}`)),
      )
      own.on('exit', (code, signal) =>
        finish(
          new Error(
            refused ??
              `the run over the data directory ended with ${signal === null ? `code ${code}` : signal} before it said what it came to`,
          ),
        ),
      )
    })

  return {
    inspect: () => run(['--inspect-data']),
    remove: async (discardEdits) => {
      await run(
        discardEdits ? ['--remove-data', '--discard-edits'] : ['--remove-data'],
      )
    },
  }
}
