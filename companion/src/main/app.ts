import type { LogLine } from './logs.ts'
import type { MenuId } from './menu.ts'
import { stateLine } from './state.ts'
import type { Supervisor, SupervisorView } from './supervisor.ts'
import type { Bridge, CompanionView } from './bridge.ts'

/**
 * The companion as an application: the agent under a supervisor, a tray, a
 * window and the log, wired together — without Electron, so that a test can
 * pass a tray, a window and a quit of its own. index.ts binds them to the
 * real ones (local-postgis-sync-proposal.md, §6).
 */

export type TrayLike = {
  update(view: SupervisorView): void
}

export type AppDeps = {
  supervisor: Supervisor
  log: {
    line(stream: LogLine['stream'], text: string): void
    tail(count: number): LogLine[]
  }
  /** null where the desktop has no place for one */
  tray: TrayLike | null
  showWindow(): void
  /** opens a directory in the desktop's file manager; its error, or an empty string */
  openPath(path: string): Promise<string>
  /** ends the app — the agent is ended first (prepareQuit) */
  quit(): void
  /** what the app says of itself */
  info: {
    version: string
    electron: string
    node: string
    platform: string
  }
  /** tells the window the view, whenever it changes */
  tell(view: CompanionView): void
}

export type App = {
  /** the view as it is now */
  view(): CompanionView
  /** the window's calls (ipc.ts hands them over) */
  bridge: Bridge
  /** a menu entry of the tray was chosen */
  trayAction(id: MenuId): void
  /** starts the agent and keeps tray and window told */
  start(): void
  /** ends the agent as gently as it lets itself be; the app may quit once this resolved */
  prepareQuit(): Promise<void>
}

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

/** the time of day, to the millisecond, as the agent stamps its lines (src/agent/main.ts) */
const stamp = () => new Date().toISOString().slice(11, 23)

export const createApp = (deps: AppDeps): App => {
  const { supervisor, log, tray } = deps

  const view = (): CompanionView => ({
    supervisor: supervisor.view,
    app: { ...deps.info, dataDir: supervisor.view.status?.dataDir ?? null },
  })
  const told = () => {
    tray?.update(supervisor.view)
    deps.tell(view())
  }
  /** a choice that went wrong is told in the log, and is outlived */
  const act = (what: Promise<unknown>) =>
    void what.catch((error: unknown) => {
      log.line('stderr', `! ${errorText(error)}`)
      told()
    })

  return {
    view,
    bridge: {
      view: async () => view(),
      pause: () => supervisor.pause(),
      resume: () => supervisor.resume(),
      stop: () => supervisor.stop(),
      restart: () => supervisor.restart(),
      logs: async (count) => log.tail(count),
      openDataDirectory: async () => {
        // the agent says where; the window cannot name a path
        const dir = supervisor.view.status?.dataDir
        if (dir === undefined || dir === null) {
          throw new Error('the agent has not said yet where its data lives')
        }
        const error = await deps.openPath(dir)
        if (error !== '') throw new Error(error)
      },
      quit: async () => deps.quit(),
    },
    trayAction(id) {
      switch (id) {
        case 'show':
          deps.showWindow()
          return
        case 'toggle':
          act(
            supervisor.view.phase === 'paused' ?
              supervisor.resume()
            : supervisor.pause(),
          )
          return
        case 'restart':
          act(supervisor.restart())
          return
        case 'quit':
          deps.quit()
          return
        case 'status':
          return
      }
    },
    start() {
      let phase: SupervisorView['phase'] | null = null
      supervisor.onChange((seen) => {
        if (seen.phase !== phase) {
          phase = seen.phase
          // the agent's life is in the log too: why it is not there, why it
          // comes again — stamped as the agent stamps its lines
          if (
            seen.phase !== 'running' &&
            seen.phase !== 'paused' &&
            seen.phase !== 'starting'
          ) {
            log.line('stderr', `${stamp()} ! ${stateLine(seen)}`)
          } else if (seen.phase === 'running') {
            log.line(
              'stdout',
              `${stamp()} agent running (pid ${seen.status?.pid})`,
            )
          }
        }
      })
      supervisor.onChange(told)
      supervisor.start()
    },
    prepareQuit: () => supervisor.stop(),
  }
}
