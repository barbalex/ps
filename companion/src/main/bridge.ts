import type { DataReport } from '../agent/protocol.ts'
import type { IdentityState } from './identity.ts'
import type { LogLine } from './logs.ts'
import type { Language } from './state.ts'
import type { SupervisorView } from './supervisor.ts'
import type { Release } from './update.ts'

/**
 * What the window may ask of the main process — local-postgis-sync-proposal.md,
 * §6: "local IPC … and a narrow command allowlist". These channels are the
 * allowlist: each does one fixed thing, and none takes anything from the
 * window but the number of log lines, the id of an edit it was shown, and
 * whether to discard waiting edits. The window has no Node, no file system
 * and no database; the agent has the database, and the main process talks to
 * it (supervisor.ts, dataRemoval.ts). Signing in and out is the main
 * process's too (identity.ts): the window only asks for it.
 */

export const CHANNELS = {
  view: 'companion:view',
  pause: 'companion:pause',
  resume: 'companion:resume',
  stop: 'companion:stop',
  restart: 'companion:restart',
  logs: 'companion:logs',
  openDataDirectory: 'companion:open-data-directory',
  signIn: 'companion:sign-in',
  signOut: 'companion:sign-out',
  overview: 'companion:overview',
  discardEdit: 'companion:discard-edit',
  removeData: 'companion:remove-data',
  quit: 'companion:quit',
} as const

/** what the window shows: the agent as the supervisor sees it, who is signed in, and the app itself */
export type CompanionView = {
  supervisor: SupervisorView
  identity: IdentityState
  app: {
    version: string
    electron: string
    node: string
    platform: string
    /** where the agent's database lives, or would be made: the main process names it (index.ts) */
    dataDir: string
    /** the language the companion speaks — the main process decided it (index.ts), and the window follows */
    language: Language
    /**
     * A newer companion than this one, where the repository's releases hold
     * one — asked by the main process (update.ts), so that the window says
     * so. Null where there is none, and in a checkout, which does not ask.
     */
    update: Release | null
  }
}

export type Bridge = {
  view(): Promise<CompanionView>
  pause(): Promise<void>
  resume(): Promise<void>
  /** ends the agent; the app stays */
  stop(): Promise<void>
  restart(): Promise<void>
  /** the last lines of the agent's output: at most a thousand */
  logs(count: number): Promise<LogLine[]>
  /** shows the agent's data directory in the file manager */
  openDataDirectory(): Promise<void>
  /** opens the browser for the sign-in; done once the companion is signed in */
  signIn(): Promise<void>
  /** ends this companion's sign-in, here and on the server; the agent ends with it */
  signOut(): Promise<void>
  /**
   * What the local data holds — the projects, the edits one by one, the
   * size —, whose it is, and how many edits the server has not accepted yet
   */
  overview(): Promise<DataReport>
  /** discards one refused edit — its geometry is lost unless it was copied */
  discardEdit(id: string): Promise<void>
  /**
   * Removes the local data with everything in it; the sign-in stays, and the
   * agent starts anew where someone is signed in. Refused while edits wait
   * that the server has not accepted, unless told to discard them.
   */
  removeData(discardEdits: boolean): Promise<void>
  /** ends the agent and the app */
  quit(): Promise<void>
}

/** the most lines the window gets at once */
export const MAX_LOG_LINES = 1000

export const isLogCount = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 1 &&
  value <= MAX_LOG_LINES
