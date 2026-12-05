import type { LogLine } from './logs.ts'
import type { SupervisorView } from './supervisor.ts'

/**
 * What the window may ask of the main process — local-postgis-sync-proposal.md,
 * §6: "local IPC … and a narrow command allowlist". These channels are the
 * allowlist: each does one fixed thing, and none takes anything from the
 * window but the number of log lines. The window has no Node, no file system
 * and no database; the agent has the database, and the main process talks to
 * it (supervisor.ts).
 */

export const CHANNELS = {
  view: 'companion:view',
  pause: 'companion:pause',
  resume: 'companion:resume',
  stop: 'companion:stop',
  restart: 'companion:restart',
  logs: 'companion:logs',
  openDataDirectory: 'companion:open-data-directory',
  quit: 'companion:quit',
} as const

/** what the window shows: the agent as the supervisor sees it, and the app itself */
export type CompanionView = {
  supervisor: SupervisorView
  app: {
    version: string
    electron: string
    node: string
    platform: string
    /** where the agent's database lives: null until the agent says */
    dataDir: string | null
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
