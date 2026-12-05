import type { Identity } from './identity.ts'
import type { LogLine } from './logs.ts'
import type { MenuId } from './menu.ts'
import { signedOutWhy, stateLine } from './state.ts'
import type { Supervisor, SupervisorView } from './supervisor.ts'
import type { Bridge, CompanionView } from './bridge.ts'

/**
 * The companion as an application: the sign-in, the agent under a
 * supervisor, a tray, a window and the log, wired together — without
 * Electron, so that a test can pass a tray, a window and a quit of its own.
 * index.ts binds them to the real ones (local-postgis-sync-proposal.md, §6).
 *
 * Signed out, the agent is not there: signing in is the way on. Signing out
 * ends the agent with the sign-in — what is on disk stays.
 */

export type TrayLike = {
  update(view: SupervisorView): void
}

export type AppDeps = {
  supervisor: Supervisor
  identity: Identity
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
  /** takes what the last sign-in left, and starts the agent where there is one */
  start(): void
  /** ends the agent as gently as it lets itself be; the app may quit once this resolved */
  prepareQuit(): Promise<void>
}

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

/** the time of day, to the millisecond, as the agent stamps its lines (src/agent/main.ts) */
const stamp = () => new Date().toISOString().slice(11, 23)

export const createApp = (deps: AppDeps): App => {
  const { supervisor, identity, log, tray } = deps

  const view = (): CompanionView => ({
    supervisor: supervisor.view,
    identity: identity.view,
    app: { ...deps.info, dataDir: supervisor.view.status?.dataDir ?? null },
  })
  const told = () => {
    tray?.update(supervisor.view)
    deps.tell(view())
  }
  /** a choice that went wrong is told in the log, and outlived */
  const act = (what: Promise<unknown>) =>
    void what.catch((error: unknown) => {
      log.line('stderr', `! ${errorText(error)}`)
      told()
    })

  /** signs in through the browser, and starts the agent where it was not there for that */
  const signIn = async () => {
    await identity.signIn()
    if (supervisor.view.phase === 'signedOut') supervisor.start()
  }
  /** ends the agent, then the sign-in — here and on the server */
  const signOut = async () => {
    await supervisor.signOut(signedOutWhy('signed-out'))
    await identity.signOut()
  }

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
      signIn,
      signOut,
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
        case 'signIn':
          deps.showWindow()
          act(signIn())
          return
        case 'signOut':
          act(signOut())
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
      identity.onChange(told)
      // what the vault and the last sign-in left: signed in, the agent
      // starts; signed out, it is not there until the user signs in
      void identity
        .restore()
        .then(() => {
          const seen = identity.view
          if (seen.state === 'signed-in') return supervisor.start()
          // restore() leaves nobody signing in
          return supervisor.signOut(
            signedOutWhy(seen.state === 'signed-out' ? seen.why : 'never'),
          )
        })
        .catch((error: unknown) => {
          log.line('stderr', `! ${errorText(error)}`)
          told()
        })
    },
    prepareQuit: () => supervisor.stop(),
  }
}
