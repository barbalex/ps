import {
  idOf,
  messageOf,
  parseCommand,
  tellOf,
  type AgentStatus,
  type AskWhat,
  type BroughtBack,
  type Chosen,
  type Command,
  type Diagnostics,
  type KeptEdit,
  type Overview,
  type SubprojectView,
  type ToParent,
  type ToldResult,
} from './protocol.ts'

/**
 * The channel the agent speaks the local protocol on (protocol.ts): what
 * reaches the parent, and where what the parent sends is handed. The agent
 * does not know what the channel is — the Electron main process opens one
 * (src/main/supervisor.ts); a script has none.
 */
export type Transport = {
  /** carries a message to the parent; done once it left the agent */
  send: (message: ToParent) => Promise<void> | void
  /** the one function the parent's messages are handed */
  receive: (handle: (message: unknown) => void) => void
}

/** what the agent does for the protocol's commands — all a channel can make it do */
export type Handlers = {
  status: () => AgentStatus
  /** no shape is read and no edit sent from now on; the database and the socket stay */
  pause: () => Promise<void> | void
  resume: () => Promise<void> | void
  /** the shutdown a signal starts too */
  stop: () => void
  /** what the local data holds: the projects, the edits, the size (overview.ts) */
  overview: () => Promise<Overview> | Overview
  /** what the agent knows of its sync and its data, for a diagnostics report (diagnostics.ts) */
  diagnostics: () => Promise<Diagnostics> | Diagnostics
  /** the edits that wait, for a file to keep them in (keptEdits.ts) */
  exportEdits: () => Promise<KeptEdit[]> | KeptEdit[]
  /** brings back the edits a kept-edits file's text holds */
  importEdits: (text: string) => Promise<BroughtBack> | BroughtBack
  /** discards the refused edits among these ids */
  discardEdits: (ids: string[]) => Promise<void> | void
  /** a project’s subprojects by name, and whether the GIS offers each (workingSet.ts) */
  subprojectsOf: (
    projectId: string,
  ) => Promise<SubprojectView[]> | SubprojectView[]
  /**
   * Chooses a project’s subprojects for the GIS — null: all of them — and
   * brings the layers in line; answered once they are
   */
  chooseSubprojects: (
    projectId: string,
    subprojectIds: string[] | null,
  ) => Promise<Chosen> | Chosen
}

export type Control = {
  /**
   * From now on the commands reach the agent. Before, each is answered that
   * it is still starting.
   */
  serve(handlers: Handlers): void
  /** the status as it is now: sent when it differs from the last one sent */
  statusChanged(status: AgentStatus): void
  /**
   * The agent is about to die of this — told to the parent, and waited for.
   * With the cause where a sign-in that ended is why: then the parent does
   * not start the agent again until the user signs in.
   */
  fatal(error: unknown, cause?: 'signed-out'): Promise<void>
  /**
   * Asks the parent for the session or for a token. What the parent said —
   * or null: it did not answer in time, or the channel is gone.
   */
  ask(what: AskWhat): Promise<ToldResult | null>
}

/** how long the parent has to answer an ask */
export const ASK_TIMEOUT_MS = 30_000

/**
 * Speaks the local protocol on a channel: commands one after the other, in
 * the order they came, each answered under its id. Asks go the other way,
 * each under an id of its own.
 */
export const attachControl = (transport: Transport): Control => {
  let handlers: Handlers | null = null
  let lastStatus: string | null = null
  let queue: Promise<void> = Promise.resolve()
  /** the asks the parent did not answer yet, by the id they went out with */
  const waiting = new Map<number, (told: ToldResult | null) => void>()
  let nextAskId = 1

  /** a message on its way: whether it left — a parent that is gone is no error here */
  const post = (message: ToParent): Promise<boolean> =>
    Promise.resolve()
      .then(() => transport.send(message))
      .then(
        () => true,
        () => false,
      )

  transport.receive((message) => {
    // the parent's answer to an ask
    const tell = tellOf(message)
    if (tell !== null) {
      waiting.get(tell.id)?.(tell.told)
      waiting.delete(tell.id)
      return
    }
    let command: Command
    try {
      command = parseCommand(message)
    } catch (error) {
      // refused by name, where the message has an id to answer under
      const id = idOf(message)
      if (id !== null) void post({ id, ok: false, error: messageOf(error) })
      return
    }
    const current = handlers
    if (current === null) {
      void post({
        id: command.id,
        ok: false,
        error: 'the agent is still starting',
      })
      return
    }
    queue = queue.then(async () => {
      try {
        switch (command.command) {
          case 'status':
            await post({
              id: command.id,
              ok: true,
              result: current.status(),
            })
            return
          case 'pause':
            await current.pause()
            break
          case 'resume':
            await current.resume()
            break
          case 'stop':
            // answered first: the shutdown ends the process
            await post({ id: command.id, ok: true })
            current.stop()
            return
          case 'overview':
            await post({
              id: command.id,
              ok: true,
              result: await current.overview(),
            })
            return
          case 'diagnostics':
            await post({
              id: command.id,
              ok: true,
              result: await current.diagnostics(),
            })
            return
          case 'exportEdits':
            await post({
              id: command.id,
              ok: true,
              result: await current.exportEdits(),
            })
            return
          case 'importEdits':
            await post({
              id: command.id,
              ok: true,
              result: await current.importEdits(command.text),
            })
            return
          case 'discardEdits':
            await current.discardEdits(command.ids)
            break
          case 'subprojectsOf':
            await post({
              id: command.id,
              ok: true,
              result: await current.subprojectsOf(command.projectId),
            })
            return
          case 'chooseSubprojects':
            await post({
              id: command.id,
              ok: true,
              result: await current.chooseSubprojects(
                command.projectId,
                command.subprojectIds,
              ),
            })
            return
        }
        await post({ id: command.id, ok: true })
      } catch (error) {
        await post({ id: command.id, ok: false, error: messageOf(error) })
      }
    })
  })

  return {
    serve(own) {
      handlers = own
    },
    statusChanged(status) {
      const text = JSON.stringify(status)
      if (text === lastStatus) return
      lastStatus = text
      void post({ event: 'status', status })
    },
    fatal(error, cause) {
      return post({
        event: 'fatal',
        error: messageOf(error),
        ...(cause ? { cause } : {}),
      }).then(() => undefined)
    },
    ask(what) {
      return new Promise((resolve) => {
        const id = nextAskId++
        const timer = setTimeout(() => {
          waiting.delete(id)
          resolve(null)
        }, ASK_TIMEOUT_MS)
        waiting.set(id, (told) => {
          clearTimeout(timer)
          resolve(told)
        })
        void post({ ask: { id, what } }).then((left) => {
          // the channel is gone: nothing will answer
          if (!left && waiting.delete(id)) {
            clearTimeout(timer)
            resolve(null)
          }
        })
      })
    },
  }
}
