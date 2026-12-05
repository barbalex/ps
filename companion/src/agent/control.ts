import {
  idOf,
  messageOf,
  parseCommand,
  type AgentStatus,
  type Command,
  type ToParent,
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
}

export type Control = {
  /**
   * From now on the commands reach the agent. Before, each is answered that
   * it is still starting.
   */
  serve(handlers: Handlers): void
  /** the status as it is now: sent when it differs from the last one sent */
  statusChanged(status: AgentStatus): void
  /** the agent is about to die of this — told to the parent, and waited for */
  fatal(error: unknown): Promise<void>
}

/**
 * Speaks the local protocol on a channel: commands one after the other, in
 * the order they came, each answered under its id.
 */
export const attachControl = (transport: Transport): Control => {
  let handlers: Handlers | null = null
  let lastStatus: string | null = null
  let queue: Promise<void> = Promise.resolve()

  /** a message on its way; a parent that is gone is not an error here */
  const post = (message: ToParent): Promise<void> =>
    Promise.resolve()
      .then(() => transport.send(message))
      .catch(() => undefined)

  transport.receive((message) => {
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
    fatal(error) {
      return post({ event: 'fatal', error: messageOf(error) })
    },
  }
}
