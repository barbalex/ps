import { isDataReport, type DataReport } from '../agent/protocol.ts'
import { inLanguage, type InLanguages } from './state.ts'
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

/**
 * What the main process says when the one run did not come to an answer —
 * the agent's own words pass as they came. Said in the language the process
 * speaks (state.ts).
 */
const said = {
  silent: {
    en: (seconds: number) =>
      `the run over the data directory said nothing in ${seconds} s`,
    de: (seconds: number) =>
      `der Lauf über das Datenverzeichnis hat in ${seconds} s nichts gemeldet`,
    fr: (seconds: number) =>
      `le passage sur le répertoire des données n’a rien rapporté en ${seconds} s`,
    it: (seconds: number) =>
      `il passaggio sulla directory dei dati non ha riferito nulla in ${seconds} s`,
  } satisfies InLanguages<(seconds: number) => string>,
  noWhy: {
    en: 'the agent did not say why',
    de: 'der Agent hat keinen Grund genannt',
    fr: 'l’agent n’a pas dit pourquoi',
    it: 'l’agente non ha detto perché',
  } satisfies InLanguages,
  notStarted: {
    en: (why: string) => `the agent could not be started: ${why}`,
    de: (why: string) => `der Agent konnte nicht gestartet werden: ${why}`,
    fr: (why: string) => `l’agent n’a pas pu être démarré: ${why}`,
    it: (why: string) => `non è stato possibile avviare l’agente: ${why}`,
  } satisfies InLanguages<(why: string) => string>,
  /** how the run ended: with an exit code, or on a signal */
  endedWith: {
    en: (code: number | null, signal: NodeJS.Signals | null) =>
      signal === null ? `with code ${code}` : `with ${signal}`,
    de: (code: number | null, signal: NodeJS.Signals | null) =>
      signal === null ? `mit Code ${code}` : `durch ${signal}`,
    fr: (code: number | null, signal: NodeJS.Signals | null) =>
      signal === null ? `avec le code ${code}` : `sur ${signal}`,
    it: (code: number | null, signal: NodeJS.Signals | null) =>
      signal === null ? `con codice ${code}` : `su ${signal}`,
  } satisfies InLanguages<
    (code: number | null, signal: NodeJS.Signals | null) => string
  >,
  endedEarly: {
    en: (how: string) =>
      `the run over the data directory ended ${how} before it said what it came to`,
    de: (how: string) =>
      `der Lauf über das Datenverzeichnis endete ${how}, bevor er sein Ergebnis meldete`,
    fr: (how: string) =>
      `le passage sur le répertoire des données s’est terminé ${how} avant de rapporter son résultat`,
    it: (how: string) =>
      `il passaggio sulla directory dei dati è terminato ${how} prima di riferire il suo risultato`,
  } satisfies InLanguages<(how: string) => string>,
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
      settle(new Error(inLanguage(said.silent)(Math.round(timeoutMs / 1000))))
    }, timeoutMs)
    own.on('message', (message) => {
      if (typeof message !== 'object' || message === null) return
      const sent = message as Record<string, unknown>
      // the channel is the agent's: only what is a report passes
      if (sent.event === 'report' && isDataReport(sent.report)) {
        settle(null, sent.report)
      } else if (sent.event === 'fatal') {
        refusal =
          typeof sent.error === 'string' ? sent.error : inLanguage(said.noWhy)
      }
    })
    own.on('error', (error) =>
      settle(new Error(inLanguage(said.notStarted)(error.message))),
    )
    own.on('exit', (code, signal) =>
      settle(
        new Error(
          refusal ??
            inLanguage(said.endedEarly)(
              inLanguage(said.endedWith)(code, signal),
            ),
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
