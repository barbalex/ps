import type {
  BroughtBack,
  Chosen,
  DataReport,
  Diagnostics,
  SubprojectView,
} from '../agent/protocol.ts'
import type { Removal } from './dataRemoval.ts'
import { DIAGNOSTIC_LOG_LINES, diagnosticsText } from './diagnostics.ts'
import type { Identity } from './identity.ts'
import { keptDocument, type KeptFile } from './keptFile.ts'
import type { LogLine } from './logs.ts'
import type { MenuId } from './menu.ts'
import { inLanguage, signedOutWhy, stateLine, type Language } from './state.ts'
import type { StartUp } from './startUp.ts'
import type { Supervisor, SupervisorView } from './supervisor.ts'
import type { Release } from './update.ts'
import type { Bridge, CompanionView } from './bridge.ts'
import { RELEASES_AT } from './outside.ts'

/**
 * The companion as an application: the sign-in, the agent under a
 * supervisor, a tray, a window and the log, wired together — without
 * Electron, so that a test can pass a tray, a window and a quit of its own.
 * index.ts binds them to the real ones (local-postgis-sync-proposal.md, §6).
 *
 * Signed out, the agent is not there: signing in is the way on. Signing out
 * ends the agent with the sign-in — what is on disk stays; removing it is
 * the window's own choice, and keeps the sign-in.
 */

export type TrayLike = {
  update(view: SupervisorView): void
}

export type AppDeps = {
  supervisor: Supervisor
  identity: Identity
  /**
   * The agent's one run over the data directory (dataRemoval.ts): what it
   * holds where no agent serves, and its removal.
   */
  removal: Removal
  /**
   * The file the waiting edits are kept in, and the one they are brought
   * back from (keptFile.ts): the desktop is asked where and which — the
   * window names no path.
   */
  keptFile: KeptFile
  /**
   * Whether the companion starts with the computer, and how it is turned
   * (startUp.ts). Absent where that is not offered: a checkout is not
   * started by any desktop — the view says null, and the call is refused.
   */
  startUp?: StartUp
  /**
   * This start was the system's — the autostart entry, the login item —,
   * and the window stayed closed (index.ts). Where nobody is signed in
   * once the kept sign-in was read, it is opened: the window is the way on.
   */
  startedHidden?: boolean
  /**
   * Where the agent keeps its database: the main process names it and hands
   * it to the agent (index.ts) — so the window can show and remove what is
   * there before any agent ran.
   */
  dataDir: string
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
    /** the language the companion speaks — decided once (index.ts); the window follows it */
    language: Language
    /** whether this companion came from an installer — one of the releases — or runs from a checkout */
    installed: boolean
  }
  /**
   * Asks the repository's releases for a newer companion than this one —
   * null where there is none; it throws where the list could not be had
   * (update.ts). Asked at start and then every `every`. Where it is absent
   * nobody asks — a checkout's companion is not one of the releases. The
   * window says so in the view (`app.update`).
   */
  askForUpdate?(): Promise<Release | null>
  /** how long to wait between two asks that went well; six hours */
  every?: number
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

/** between two asks for a newer companion that went well — and after one that failed */
const EVERY = 6 * 60 * 60 * 1000
const AGAIN = 15 * 60 * 1000

/** whether two answers of the releases name the same — or both none */
const sameRelease = (a: Release | null, b: Release | null): boolean =>
  a === null || b === null ?
    a === b
  : a.version === b.version && a.address === b.address

export const createApp = (deps: AppDeps): App => {
  const { supervisor, identity, log, tray } = deps

  /** a newer companion, where the last ask found one: said in the view */
  let update: Release | null = null
  let asking: ReturnType<typeof setTimeout> | undefined

  const view = (): CompanionView => ({
    supervisor: supervisor.view,
    identity: identity.view,
    app: {
      ...deps.info,
      dataDir: deps.dataDir,
      update,
      releases: RELEASES_AT,
      startWithComputer: deps.startUp?.on ?? null,
      tray: tray !== null,
    },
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

  /**
   * Asks whether a newer companion exists, and says so where the answer
   * changed. An ask that failed says nothing — neither that it failed — and
   * is made again sooner.
   */
  const askForUpdate = async () => {
    if (deps.askForUpdate === undefined) return
    const askAgain = (milliseconds: number) => {
      clearTimeout(asking)
      asking = setTimeout(() => void askForUpdate(), milliseconds)
    }
    try {
      const seen = await deps.askForUpdate()
      if (!sameRelease(seen, update)) {
        update = seen
        told()
      }
      askAgain(deps.every ?? EVERY)
    } catch {
      askAgain(AGAIN)
    }
  }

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

  /** whether an agent serves now — can be asked what it knows */
  const serving = () => {
    const phase = supervisor.view.phase
    return phase === 'running' || phase === 'paused'
  }

  /** what the local data holds: of the agent where it serves, of its one run where none does */
  const overview = async (): Promise<DataReport> => {
    const { phase, status } = supervisor.view
    // where the agent serves, it is asked; where none does — signed out,
    // stopped, refused — one run of the agent comes at what is there
    if (serving()) {
      const shown = await supervisor.overview()
      return {
        ...shown,
        owner:
          status === null ? null : (
            {
              userId: status.user.id,
              email: status.user.email,
              name: status.user.name,
            }
          ),
        unsent:
          status === null ? 0 : status.edits.pending + status.edits.rejected,
      }
    }
    if (phase === 'starting' || phase === 'stopping') {
      const starting = phase === 'starting'
      throw new Error(
        inLanguage({
          en: `the agent is ${starting ? 'starting' : 'ending'} — ask again in a moment`,
          de: `der Agent ${starting ? 'startet' : 'endet'} gerade — frage einen Moment später noch einmal`,
          fr: `l’agent ${starting ? 'démarre' : 's’arrête'} — demande encore dans un instant`,
          it: `l’agente ${starting ? 'si sta avviando' : 'si sta arrestando'} — riprova tra un istante`,
        }),
      )
    }
    return deps.removal.inspect()
  }

  /**
   * The report for support: what could not be had is said in it, and the
   * rest is written all the same — a report is wanted most when something
   * does not work.
   */
  const diagnostics = async (): Promise<string> => {
    const notHad: string[] = []
    let report: DataReport | null = null
    let agent: Diagnostics | null = null
    try {
      report = await overview()
    } catch (error) {
      notHad.push(`the data — ${errorText(error)}`)
    }
    if (serving()) {
      try {
        agent = await supervisor.diagnostics()
      } catch (error) {
        notHad.push(`the agent’s diagnostics — ${errorText(error)}`)
      }
    }
    return diagnosticsText({
      view: view(),
      report,
      agent,
      lines: log.tail(DIAGNOSTIC_LOG_LINES),
      notHad,
      now: Date.now(),
    })
  }

  /**
   * Keeps the waiting edits in a file: only an agent that serves holds the
   * outbox, so it is asked — and refused, in its own words, where none does.
   * Nothing waiting is said by the count; a desktop that was not given a
   * file by the path.
   */
  const keepEdits = async (): Promise<{
    waiting: number
    kept: number
    path: string | null
  }> => {
    const edits = await supervisor.exportEdits()
    if (edits.length === 0) return { waiting: 0, kept: 0, path: null }
    // what it is, when it was kept and by which companion: said by the main process
    const path = await deps.keptFile.save(
      keptDocument(edits, { version: deps.info.version, now: Date.now() }),
    )
    if (path !== null) {
      log.line(
        'stdout',
        `${stamp()} kept ${edits.length} edit(s) in a file (${path})`,
      )
    }
    return {
      waiting: edits.length,
      kept: path === null ? 0 : edits.length,
      path,
    }
  }

  /** Brings back the edits of a file: its text is the agent's to read — asked after the desktop said which */
  const bringEdits = async (): Promise<BroughtBack | null> => {
    const text = await deps.keptFile.read()
    if (text === null) return null
    const brought = await supervisor.importEdits(text)
    log.line(
      'stdout',
      `${stamp()} brought back ${brought.kept} edit(s) from a file${
        brought.broken > 0 ? `, ${brought.broken} could not be read` : ''
      }`,
    )
    return brought
  }

  /**
   * The working set: which of a project’s subprojects the GIS offers. Only an
   * agent that serves holds the database, so it is asked — and refuses in its
   * own words where none does.
   */
  const subprojects = async (projectId: string): Promise<SubprojectView[]> =>
    supervisor.subprojectsOf(projectId)
  const chooseSubprojects = async (
    projectId: string,
    subprojectIds: string[] | null,
  ): Promise<Chosen> => supervisor.chooseSubprojects(projectId, subprojectIds)

  /**
   * A start by the system leaves the window closed while there is a tray
   * (index.ts). Where nobody is signed in, it is opened: the window is the
   * way on. Where there is no tray it was shown at the start.
   */
  const openIfStartedHidden = () => {
    if (deps.startedHidden && deps.tray !== null) deps.showWindow()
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
        // the main process names the directory; the window cannot
        const error = await deps.openPath(deps.dataDir)
        if (error !== '') throw new Error(error)
      },
      overview,
      diagnostics,
      keepEdits,
      bringEdits,
      subprojects,
      chooseSubprojects,
      discardEdit: async (id) => supervisor.discardEdits([id]),
      removeData: async (discardEdits) => {
        // the agent holds the database and the lock on its directory: where
        // one is there, or about to be, it ends first, as gently as it lets
        // itself be — and nowhere else, for a stop would turn "signed out"
        // into "stopped", and a sign-in starts the agent from "signed out"
        // only
        const phase = supervisor.view.phase
        const agentIsThere =
          phase === 'starting' ||
          phase === 'running' ||
          phase === 'paused' ||
          phase === 'stopping' ||
          phase === 'restarting'
        if (agentIsThere) await supervisor.stop()
        try {
          await deps.removal.remove(discardEdits)
        } catch (error) {
          // nothing was removed: the agent comes back where one was there
          if (agentIsThere) supervisor.start()
          throw error
        }
        log.line(
          'stdout',
          `${stamp()} removed the local data (${deps.dataDir})`,
        )
        // the sign-in stays: where there is one, the agent starts anew —
        // over an empty directory, a new download
        if (identity.view.state === 'signed-in') await supervisor.restart()
      },
      /** the switch is the platform's to keep: not offered where none was handed in */
      startWithComputer: async (on) => {
        if (deps.startUp === undefined) {
          throw new Error(
            inLanguage({
              en: 'this companion was not installed: no desktop starts it',
              de: 'dieser Begleiter wurde nicht installiert: kein Desktop startet ihn',
              fr: 'ce compagnon n’a pas été installé: aucun bureau ne le démarre',
              it: 'questo compagno non è stato installato: nessun desktop lo avvia',
            }),
          )
        }
        await deps.startUp.set(on)
        told()
        // a platform may take the switch silently not — a Mac is said to,
        // while the app is not signed. The view shows what stands; this says
        // why the switch moved back
        if (deps.startUp.on !== on) {
          throw new Error(
            inLanguage({
              en: `The switch did not take: the computer still ${on ? 'does not start' : 'starts'} the companion with it.`,
              de: `Der Schalter griff nicht: der Computer startet den Begleiter ${on ? 'weiter nicht' : 'weiter'} mit.`,
              fr: `Le commutateur n’a pas pris: l’ordinateur ${on ? 'ne démarre toujours pas' : 'démarre toujours'} le compagnon avec lui.`,
              it: `L’interruttore non ha avuto effetto: il computer ${on ? 'non avvia ancora' : 'avvia ancora'} il compagno con sé.`,
            }),
          )
        }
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
      // whether a newer companion exists — from the start, and then at times
      void askForUpdate()
      // whether the companion starts with the computer, as the platform has
      // it — said in the view; nothing is shown where it could not be read
      if (deps.startUp !== undefined) {
        void deps.startUp
          .read()
          .then(told)
          .catch((error: unknown) => {
            log.line(
              'stderr',
              `! whether the companion starts with the computer could not be read — ${errorText(error)}`,
            )
          })
      }
      // what the vault and the last sign-in left: signed in, the agent
      // starts; signed out, it is not there until the user signs in
      void identity
        .restore()
        .then(() => {
          const seen = identity.view
          if (seen.state === 'signed-in') return supervisor.start()
          openIfStartedHidden()
          // restore() leaves nobody signing in
          return supervisor.signOut(
            signedOutWhy(seen.state === 'signed-out' ? seen.why : 'never'),
          )
        })
        .catch((error: unknown) => {
          log.line('stderr', `! ${errorText(error)}`)
          told()
          // what is wrong is shown, not hidden away
          openIfStartedHidden()
        })
    },
    // no ask is left on its own: the app may end
    prepareQuit: () => {
      clearTimeout(asking)
      return supervisor.stop()
    },
  }
}
