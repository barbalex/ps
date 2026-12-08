import {
  askOf,
  isAgentStatus,
  isBroughtBack,
  isChosen,
  isDiagnostics,
  isKeptEdits,
  isOverview,
  isSubprojects,
  type AgentStatus,
  type AskWhat,
  type BroughtBack,
  type Chosen,
  type Command,
  type Diagnostics,
  type KeptEdit,
  type Overview,
  type SubprojectView,
  type ToldResult,
} from '../agent/protocol.ts'
import { inLanguage, signedOutWhy, type InLanguages } from './state.ts'

/**
 * Starts the agent, speaks the local protocol to it, and decides when it is
 * started again — local-postgis-sync-proposal.md, §6: the agent runs in a
 * process of its own, a child of the Electron app; it alone opens the local
 * database and listens on loopback.
 *
 * Without Electron, so that a test can hand it a process of its own: what it
 * needs of the agent's process is `AgentProcess`, and `spawn` is given. The
 * Electron side is in index.ts.
 */

/** what the supervisor needs of the agent's process — a child_process.ChildProcess does */
export type AgentProcess = {
  readonly pid: number | undefined
  on(event: 'message', listener: (message: unknown) => void): unknown
  on(
    event: 'exit',
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown
  /** the process could not be spawned, could not be messaged, could not be killed */
  on(event: 'error', listener: (error: Error) => void): unknown
  /** a command on the channel the agent was started with */
  send(message: unknown): unknown
  kill(signal: NodeJS.Signals): unknown
}

/** starts the agent: with the arguments and the environment the Electron side chose */
export type Spawn = () => AgentProcess

/**
 * What the agent is answered when it asks for the session or for a token
 * (protocol.ts): the main process holds the device credential, the agent
 * only ever the hour's token (identity.ts).
 */
export type Answer = (what: AskWhat) => Promise<ToldResult>

export type SupervisorOptions = {
  /** left out: nobody is signed in, and every ask says so */
  answer?: Answer
}

/** the pause before each new start after the agent went away unexpectedly */
export const RESTART_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 16_000]
/** how long the agent has to answer a command */
export const ANSWER_TIMEOUT_MS = 30_000
/** how long the agent has to end after it was told to stop, then after SIGTERM */
export const GRACE_MS = { stop: 15_000, term: 5_000 }

export type Phase =
  | 'starting'
  | 'running'
  /** the agent reports that the sync is paused */
  | 'paused'
  | 'stopping'
  /** ended as it was told to */
  | 'stopped'
  /**
   * Nobody is signed in: the agent is not started, and not started again —
   * signing in is the way on
   */
  | 'signedOut'
  /** the agent would not start, and says why: it is not started again */
  | 'refused'
  /** went away unexpectedly; a new start is due */
  | 'restarting'
  /** went away unexpectedly once too often: it is not started again */
  | 'failed'

/** what the tray and the window show of the agent */
export type SupervisorView = {
  phase: Phase
  /** why the agent is not started again, or why a new start is due — its own words where it said */
  reason: string | null
  /** when the next start is due, while one is pending */
  retryAt: number | null
  /** how often the agent was started again after it went away unexpectedly */
  restarts: number
  /** what the agent last reported; null before it did and after it ended */
  status: AgentStatus | null
}

export type Supervisor = {
  readonly view: SupervisorView
  /** tells whenever the view changed */
  onChange(listener: (view: SupervisorView) => void): () => void
  /** starts the agent, from wherever it is */
  start(): void
  /** has the agent pause or resume the sync; refused when it cannot */
  pause(): Promise<void>
  resume(): Promise<void>
  /** ends the agent as gently as it lets itself be: asked, then SIGTERM, then SIGKILL */
  stop(): Promise<void>
  /** ends what is there and starts anew — the way out of refused, failed and stopped; refused where nobody is signed in */
  restart(): Promise<void>
  /** what the local data holds — the projects, the edits one by one, the size — as the agent lists them */
  overview(): Promise<Overview>
  /** what the agent knows of its sync and its data — positions and counts, for a diagnostics report */
  diagnostics(): Promise<Diagnostics>
  /** the edits that wait — pending and rejected — as a file of kept edits holds them (agent/keptEdits.ts) */
  exportEdits(): Promise<KeptEdit[]>
  /** brings back the edits a kept-edits file's text holds: how many wait again, and how many could not be read */
  importEdits(text: string): Promise<BroughtBack>
  /** has the agent discard the refused edits among these ids */
  discardEdits(ids: string[]): Promise<void>
  /** a project’s subprojects by name — in apflora a species —, and whether the GIS offers each (agent/workingSet.ts) */
  subprojectsOf(projectId: string): Promise<SubprojectView[]>
  /** chooses a project’s subprojects for the GIS — null: all of them —, and says what it came to */
  chooseSubprojects(
    projectId: string,
    subprojectIds: string[] | null,
  ): Promise<Chosen>
  /**
   * The user signed out: what is there is ended as gently as stop() ends
   * it, and nothing is started again — until a start() after the next
   * sign-in. `why` is what the tray and the window say.
   */
  signOut(why: string): Promise<void>
}

type Pending = {
  resolve: (result: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

/**
 * What the supervisor says of the agent in its own words — the agent's words
 * pass as they came. Said in the language the process speaks (state.ts).
 */
const said = {
  /** asked of an agent that is gone, or was never there */
  agentEnded: {
    en: 'the agent ended',
    de: 'der Agent ist beendet',
    fr: 'l’agent s’est terminé',
    it: 'l’agente è terminato',
  } satisfies InLanguages,
  notRunning: {
    en: 'the agent is not running',
    de: 'der Agent läuft nicht',
    fr: 'l’agent n’est pas en cours d’exécution',
    it: 'l’agente non è in esecuzione',
  } satisfies InLanguages,
  notAnswered: {
    en: (name: string, seconds: number) =>
      `the agent did not answer "${name}" in ${seconds} s`,
    de: (name: string, seconds: number) =>
      `der Agent hat in ${seconds} s nicht auf „${name}“ geantwortet`,
    fr: (name: string, seconds: number) =>
      `l’agent n’a pas répondu à « ${name} » en ${seconds} s`,
    it: (name: string, seconds: number) =>
      `l’agente non ha risposto a «${name}» in ${seconds} s`,
  } satisfies InLanguages<(name: string, seconds: number) => string>,
  notRunningSignOut: {
    en: 'signed out — sign in first',
    de: 'abgemeldet — melde dich zuerst an',
    fr: 'déconnecté — connecte-toi d’abord',
    it: 'disconnesso — accedi prima',
  } satisfies InLanguages,
  refusedSilently: {
    en: 'refused without saying why',
    de: 'abgelehnt ohne Grund anzugeben',
    fr: 'refusé sans dire pourquoi',
    it: 'rifiutato senza dire perché',
  } satisfies InLanguages,
  notStarted: {
    en: 'as it could not be started',
    de: 'weil er nicht gestartet werden konnte',
    fr: 'car il n’a pas pu être démarré',
    it: 'perché non è stato possibile avviarlo',
  } satisfies InLanguages,
  notStartedBecause: {
    en: (why: string) => `as it could not be started: ${why}`,
    de: (why: string) => `weil er nicht gestartet werden konnte: ${why}`,
    fr: (why: string) => `car il n’a pas pu être démarré: ${why}`,
    it: (why: string) => `perché non è stato possibile avviarlo: ${why}`,
  } satisfies InLanguages<(why: string) => string>,
  didNotSayWhy: {
    en: 'the agent did not say why',
    de: 'der Agent hat keinen Grund genannt',
    fr: 'l’agent n’a pas dit pourquoi',
    it: 'l’agente non ha detto perché',
  } satisfies InLanguages,
  /** how the agent ended: with an exit code, or on a signal */
  endedWith: {
    en: (code: number | null, signal: NodeJS.Signals | null) =>
      signal === null ? `with code ${code}` : `on ${signal}`,
    de: (code: number | null, signal: NodeJS.Signals | null) =>
      signal === null ? `mit Code ${code}` : `durch ${signal}`,
    fr: (code: number | null, signal: NodeJS.Signals | null) =>
      signal === null ? `avec le code ${code}` : `sur ${signal}`,
    it: (code: number | null, signal: NodeJS.Signals | null) =>
      signal === null ? `con codice ${code}` : `su ${signal}`,
  } satisfies InLanguages<
    (code: number | null, signal: NodeJS.Signals | null) => string
  >,
  wentAway: {
    en: (withWhat: string) => `went away ${withWhat}`,
    de: (withWhat: string) => `${withWhat} verschwunden`,
    fr: (withWhat: string) => `a disparu ${withWhat}`,
    it: (withWhat: string) => `scomparso ${withWhat}`,
  } satisfies InLanguages<(withWhat: string) => string>,
  wentAwayOften: {
    en: (times: number, withWhat: string) =>
      `went away ${times} times, the last of it ${withWhat}`,
    de: (times: number, withWhat: string) =>
      `${times}-mal verschwunden, das letzte Mal ${withWhat}`,
    fr: (times: number, withWhat: string) =>
      `a disparu ${times} fois, la dernière ${withWhat}`,
    it: (times: number, withWhat: string) =>
      `scomparso ${times} volte, l’ultima ${withWhat}`,
  } satisfies InLanguages<(times: number, withWhat: string) => string>,
  notAnOverview: {
    en: 'the agent answered something that is not an overview',
    de: 'der Agent hat etwas geantwortet, das keine Übersicht ist',
    fr: 'l’agent a répondu autre chose qu’un aperçu',
    it: 'l’agente ha risposto qualcosa che non è una panoramica',
  } satisfies InLanguages,
  notDiagnostics: {
    en: 'the agent answered something that is not diagnostics',
    de: 'der Agent hat etwas geantwortet, das keine Diagnose ist',
    fr: 'l’agent a répondu autre chose qu’un diagnostic',
    it: 'l’agente ha risposto qualcosa che non è una diagnostica',
  } satisfies InLanguages,
  notKeptEdits: {
    en: 'the agent answered something that is not a list of edits',
    de: 'der Agent hat etwas geantwortet, das keine Liste von Bearbeitungen ist',
    fr: 'l’agent a répondu autre chose qu’une liste de modifications',
    it: 'l’agente ha risposto qualcosa che non è una lista di modifiche',
  } satisfies InLanguages,
  notBroughtBack: {
    en: 'the agent did not say how many edits came back',
    de: 'der Agent hat nicht gesagt, wie viele Bearbeitungen zurückkamen',
    fr: 'l’agent n’a pas dit combien de modifications sont revenues',
    it: 'l’agente non ha detto quante modifiche sono tornate',
  } satisfies InLanguages,
  notSubprojects: {
    en: 'the agent answered something that is not a list of subprojects',
    de: 'der Agent hat etwas geantwortet, das keine Liste von Teilprojekten ist',
    fr: 'l’agent a répondu autre chose qu’une liste de sous-projets',
    it: 'l’agente ha risposto qualcosa che non è una lista di sottoprogetti',
  } satisfies InLanguages,
  notChosen: {
    en: 'the agent did not say what the choice came to',
    de: 'der Agent hat nicht gesagt, was aus der Wahl wurde',
    fr: 'l’agent n’a pas dit ce que le choix a donné',
    it: 'l’agente non ha detto cosa è venuto dalla scelta',
  } satisfies InLanguages,
}

/** what a signed-out main process answers the agent's every ask */
const nobodySignedIn = (): ToldResult => ({
  ok: false,
  // said when asked, in the language spoken then
  error: signedOutWhy('never'),
  cause: 'signed-out',
})

export const createSupervisor = (
  spawn: Spawn,
  { answer = async () => nobodySignedIn() }: SupervisorOptions = {},
): Supervisor => {
  let phase: Phase = 'stopped'
  let reason: string | null = null
  let retryAt: number | null = null
  let restarts = 0
  let status: AgentStatus | null = null
  let process: AgentProcess | null = null
  const pending = new Map<number, Pending>()
  let nextId = 1
  let restartTimer: ReturnType<typeof setTimeout> | null = null
  let killTimer: ReturnType<typeof setTimeout> | null = null
  let stopping: Promise<void> | null = null
  /** resolves the stop under way once the agent is gone */
  let ended: (() => void) | null = null
  /** why the agent said it dies, before it did — and whether that is a sign-in that ended */
  let dyingOf: string | null = null
  let dyingSignedOut = false
  const listeners = new Set<(view: SupervisorView) => void>()

  const view = (): SupervisorView => ({
    phase,
    reason,
    retryAt,
    restarts,
    status,
  })
  const changed = () => {
    for (const listener of [...listeners]) listener(view())
  }
  const set = (next: Phase, why: string | null = null) => {
    phase = next
    reason = why
    changed()
  }

  /** answers every command that was asked and will not be answered */
  const abandon = (error: string) => {
    const asked = [...pending.values()]
    pending.clear()
    for (const { reject, timer } of asked) {
      clearTimeout(timer)
      reject(new Error(error))
    }
  }

  /** the agent is gone — or never was; nothing more is asked of it */
  const gone = (own: AgentProcess) => {
    if (own !== process) return
    process = null
    status = null
    abandon(inLanguage(said.agentEnded))
    if (killTimer !== null) {
      clearTimeout(killTimer)
      killTimer = null
    }
    ended?.()
    ended = null
  }

  /** the agent went away: what that means depends on whether it was meant to */
  const wentAway = (own: AgentProcess, withWhat: string) => {
    if (own !== process) return
    // a process without a pid never ran: the binary it is was not there
    const neverWas = own.pid === undefined
    gone(own)
    if (phase === 'stopping') {
      set('stopped')
    } else if (dyingOf !== null) {
      // a sign-in that ended is no failure of the agent's: it is not there
      // until the user signs in
      set(dyingSignedOut ? 'signedOut' : 'refused', dyingOf)
    } else if (neverWas) {
      set('refused', inLanguage(said.notStarted))
    } else if (restarts >= RESTART_DELAYS_MS.length) {
      set('failed', inLanguage(said.wentAwayOften)(restarts + 1, withWhat))
    } else {
      const delay = RESTART_DELAYS_MS[restarts]!
      restarts += 1
      retryAt = Date.now() + delay
      set('restarting', inLanguage(said.wentAway)(withWhat))
      restartTimer = setTimeout(() => {
        restartTimer = null
        retryAt = null
        start()
      }, delay)
    }
  }

  const start = () => {
    if (process !== null) return
    if (restartTimer !== null) {
      clearTimeout(restartTimer)
      restartTimer = null
    }
    retryAt = null
    dyingOf = null
    dyingSignedOut = false
    set('starting')
    let own: AgentProcess
    try {
      own = spawn()
    } catch (error) {
      set('refused', error instanceof Error ? error.message : String(error))
      return
    }
    process = own
    own.on('message', (message) => {
      if (own !== process) return
      if (typeof message !== 'object' || message === null) return
      const told = message as Record<string, unknown>
      // shown as the agent reports it: the channel is the agent's — but
      // only what is a status
      if (told.event === 'status') {
        if (!isAgentStatus(told.status)) return
        status = told.status
        if (phase === 'starting' || phase === 'running' || phase === 'paused') {
          set(status.paused ? 'paused' : 'running')
        }
        return
      }
      if (told.event === 'fatal') {
        dyingOf =
          typeof told.error === 'string' ?
            told.error
          : inLanguage(said.didNotSayWhy)
        dyingSignedOut = told.cause === 'signed-out'
        return
      }
      // the agent asks for the session or for a token: answered under its id
      const ask = askOf(told)
      if (ask !== null) {
        const tell = (result: ToldResult) => {
          if (own !== process) return
          try {
            own.send({ told: { id: ask.id, ...result } })
          } catch {
            // it went away meanwhile: its ask ended with it
          }
        }
        void answer(ask.what).then(tell, (error: unknown) =>
          tell({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }),
        )
        return
      }
      if (typeof told.id === 'number' && typeof told.ok === 'boolean') {
        const asked = pending.get(told.id)
        if (!asked) return
        pending.delete(told.id)
        clearTimeout(asked.timer)
        if (told.ok) asked.resolve(told.result)
        else {
          asked.reject(
            new Error(
              typeof told.error === 'string' ?
                told.error
              : inLanguage(said.refusedSilently),
            ),
          )
        }
      }
    })
    // could not be spawned: there is nothing, and it says why — it is not
    // tried again. A message that could not be delivered is no death: the
    // exit says when it is gone.
    own.on('error', (error) => {
      if (own.pid !== undefined || own !== process) return
      gone(own)
      set('refused', inLanguage(said.notStartedBecause)(error.message))
    })
    own.on('exit', (code, signal) =>
      wentAway(own, inLanguage(said.endedWith)(code, signal)),
    )
  }

  /** one command on the channel, answered under its id — or refused: nothing runs, it cannot be put on the channel, it is not answered in time */
  const ask = (name: string, make: (id: number) => Command): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const own = process
      if (own === null) {
        reject(new Error(inLanguage(said.notRunning)))
        return
      }
      const id = nextId++
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(
          new Error(
            inLanguage(said.notAnswered)(name, ANSWER_TIMEOUT_MS / 1000),
          ),
        )
      }, ANSWER_TIMEOUT_MS)
      pending.set(id, { resolve, reject, timer })
      try {
        own.send(make(id))
      } catch (error) {
        pending.delete(id)
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  const request = (command: 'pause' | 'resume' | 'stop'): Promise<unknown> =>
    ask(command, (id) => ({ id, command }))

  const stop = (): Promise<void> => {
    if (stopping) return stopping
    const own = process
    if (own === null) {
      // a new start that was due is not made
      if (restartTimer !== null) {
        clearTimeout(restartTimer)
        restartTimer = null
        retryAt = null
      }
      if (phase !== 'stopped') set('stopped')
      return Promise.resolve()
    }
    set('stopping')
    stopping = new Promise<void>((resolve) => {
      // it ends as it was told to, or is made to; gone() resolves
      ended = resolve
      void request('stop').catch(() => undefined)
      killTimer = setTimeout(() => {
        own.kill('SIGTERM')
        killTimer = setTimeout(() => {
          own.kill('SIGKILL')
          killTimer = null
        }, GRACE_MS.term)
      }, GRACE_MS.stop)
    }).finally(() => {
      stopping = null
    })
    return stopping
  }

  const restart = async () => {
    if (phase === 'signedOut')
      throw new Error(inLanguage(said.notRunningSignOut))
    restarts = 0
    await stop()
    start()
  }

  const signOut = async (why: string) => {
    if (process === null) {
      // a new start that was due is not made; nothing else is ended
      if (restartTimer !== null) {
        clearTimeout(restartTimer)
        restartTimer = null
        retryAt = null
      }
    } else {
      await stop()
    }
    if (phase !== 'signedOut') set('signedOut', why)
  }

  return {
    get view() {
      return view()
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    start,
    pause: async () => {
      await request('pause')
    },
    resume: async () => {
      await request('resume')
    },
    overview: async () => {
      const answer = await ask('overview', (id) => ({
        id,
        command: 'overview',
      }))
      // shown as the agent answers it: the channel is the agent's — but only
      // what is an overview
      if (!isOverview(answer)) {
        throw new Error(inLanguage(said.notAnOverview))
      }
      return answer
    },
    diagnostics: async () => {
      const answer = await ask('diagnostics', (id) => ({
        id,
        command: 'diagnostics',
      }))
      // the channel is the agent's — and only what is a diagnostics report goes on
      if (!isDiagnostics(answer)) {
        throw new Error(inLanguage(said.notDiagnostics))
      }
      return answer
    },
    exportEdits: async () => {
      const answer = await ask('exportEdits', (id) => ({
        id,
        command: 'exportEdits',
      }))
      // only what is a list of edits goes into a file
      if (!isKeptEdits(answer)) {
        throw new Error(inLanguage(said.notKeptEdits))
      }
      return answer
    },
    importEdits: async (text) => {
      const answer = await ask('importEdits', (id) => ({
        id,
        command: 'importEdits',
        text,
      }))
      if (!isBroughtBack(answer)) {
        throw new Error(inLanguage(said.notBroughtBack))
      }
      return answer
    },
    discardEdits: async (ids) => {
      await ask('discardEdits', (id) => ({ id, command: 'discardEdits', ids }))
    },
    subprojectsOf: async (projectId) => {
      const answer = await ask('subprojectsOf', (id) => ({
        id,
        command: 'subprojectsOf',
        projectId,
      }))
      // the channel is the agent's — and only what is a list of subprojects goes on
      if (!isSubprojects(answer)) {
        throw new Error(inLanguage(said.notSubprojects))
      }
      return answer
    },
    chooseSubprojects: async (projectId, subprojectIds) => {
      const answer = await ask('chooseSubprojects', (id) => ({
        id,
        command: 'chooseSubprojects',
        projectId,
        subprojectIds,
      }))
      if (!isChosen(answer)) {
        throw new Error(inLanguage(said.notChosen))
      }
      return answer
    },
    stop,
    restart,
    signOut,
  }
}
