import type {
  BroughtBack,
  Chosen,
  DataReport,
  SubprojectView,
} from '../agent/protocol.ts'
import type { IdentityState } from './identity.ts'
import type { LogLine } from './logs.ts'
import type { Language } from './state.ts'
import type { SupervisorView } from './supervisor.ts'
import type { Release } from './update.ts'

/**
 * What the window may ask of the main process — local-postgis-sync-proposal.md,
 * §6: "local IPC … and a narrow command allowlist". These channels are the
 * allowlist: each does one fixed thing, and none takes anything from the
 * window but the number of log lines, the id of an edit it was shown, whether
 * to discard waiting edits — and a project's id with the ids of the
 * subprojects chosen for the GIS. The window has no Node, no file system and no
 * database; the agent has the database, and the main process talks to it
 * (supervisor.ts, dataRemoval.ts). Signing in and out is the main process's
 * too (identity.ts): the window only asks for it.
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
  diagnostics: 'companion:diagnostics',
  keepEdits: 'companion:keep-edits',
  bringEdits: 'companion:bring-edits',
  subprojects: 'companion:subprojects',
  chooseSubprojects: 'companion:choose-subprojects',
  startWithComputer: 'companion:start-with-computer',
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
    /** whether this companion came from an installer — one of the releases — or runs from a checkout (index.ts) */
    installed: boolean
    /**
     * A newer companion than this one, where the repository's releases hold
     * one — asked by the main process (update.ts), so that the window says
     * so. Null where there is none, and in a checkout, which does not ask.
     */
    update: Release | null
    /**
     * The repository's releases, where the newest companion is: the window's
     * way there where the server refused a shape (an update is due) and no
     * newer release is known.
     */
    releases: string
    /**
     * Whether the companion starts with the computer — off by default, the
     * user's choice (startUp.ts). Null where that is not offered here: a
     * checkout is not started by any desktop.
     */
    startWithComputer: boolean | null
    /** whether the desktop has a place for a tray: then a window closed is not the end */
    tray: boolean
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
  /**
   * The report for whoever supports a user — versions, the sign-in, the
   * state, the sync, sizes and positions, and the log's end. It takes nothing
   * from the window, and never holds a token, a geometry or a row
   * (src/main/diagnostics.ts).
   */
  diagnostics(): Promise<string>
  /**
   * Keeps the edits that wait — those the server has not accepted yet — in a
   * file the desktop is asked for. Says how many waited at the agent's, how
   * many were kept, and where; the path is null where none was chosen, and
   * then nothing was kept.
   */
  keepEdits(): Promise<{
    waiting: number
    kept: number
    path: string | null
  }>
  /**
   * Brings back the edits of a file the desktop is asked for: how many wait
   * again, and how many could not be read — or null, where none was chosen.
   */
  bringEdits(): Promise<BroughtBack | null>
  /**
   * A project’s subprojects by name — in apflora a species —, each with how
   * many places are its own and whether the GIS offers it: the working set
   * (agent/workingSet.ts). Asked of the agent, so only where one serves.
   */
  subprojects(projectId: string): Promise<SubprojectView[]>
  /**
   * Chooses which of a project’s subprojects the GIS offers — null: all of
   * them —, and says what it came to. Nothing is deleted and nothing is
   * downloaded less: the other subprojects’ layers leave the GIS, and come
   * again where they are chosen.
   */
  chooseSubprojects(
    projectId: string,
    subprojectIds: string[] | null,
  ): Promise<Chosen>
  /**
   * Turns on or off that the companion starts with the computer — refused
   * where that is not offered here (a checkout). The view says how it stands
   * afterwards.
   */
  startWithComputer(on: boolean): Promise<void>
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
