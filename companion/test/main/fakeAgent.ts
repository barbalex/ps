import type { AgentStatus } from '../../src/agent/protocol.ts'
import type { AgentProcess, Spawn } from '../../src/main/supervisor.ts'

/**
 * An agent process that is none: the test says what happens to it. What the
 * supervisor needs of the real one is `AgentProcess`; a child_process does
 * with that — index.ts starts it.
 */
export class FakeProcess implements AgentProcess {
  /** undefined once the test says the process never was */
  pid: number | undefined = 4242
  /** the commands it was asked */
  sent: unknown[] = []
  /** how it was made to end, in order */
  killed: string[] = []
  alive = true
  private listeners: Record<string, ((...args: never[]) => void)[]> = {
    message: [],
    exit: [],
    error: [],
  }

  on(event: 'message', listener: (message: unknown) => void): unknown
  on(
    event: 'exit',
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  on(
    event: 'message' | 'exit' | 'error',
    listener: (...args: never[]) => void,
  ) {
    this.listeners[event]!.push(listener)
    return this
  }

  send(message: unknown): boolean {
    if (!this.alive) throw new Error('the channel is closed')
    this.sent.push(message)
    return true
  }

  kill(signal: NodeJS.Signals): boolean {
    this.killed.push(signal)
    return true
  }

  /** the agent reports its status */
  report(status: AgentStatus) {
    for (const tell of [...this.listeners.message!]) {
      tell({ event: 'status', status } as never)
    }
  }

  /** the agent answers a command */
  answer(id: number, ok: boolean, error = 'refused') {
    for (const tell of [...this.listeners.message!]) {
      tell({ id, ok, ...(ok ? {} : { error }) } as never)
    }
  }

  /** the agent says why it dies */
  dieOf(error: string) {
    for (const tell of [...this.listeners.message!]) {
      tell({ event: 'fatal', error } as never)
    }
  }

  /** anything else the agent might send */
  say(message: unknown) {
    for (const tell of [...this.listeners.message!]) {
      tell(message as never)
    }
  }

  exit(code: number | null, signal: NodeJS.Signals | null = null) {
    this.alive = false
    for (const tell of [...this.listeners.exit!]) {
      ;(tell as (code: number | null, signal: NodeJS.Signals | null) => void)(
        code,
        signal,
      )
    }
  }

  /** a child process's error: not started, not messaged, not killed */
  fail(error: Error) {
    for (const tell of [...this.listeners.error!]) {
      ;(tell as (error: Error) => void)(error)
    }
  }

  /** what spawn left of a binary that is not there */
  neverWas() {
    this.alive = false
    this.pid = undefined
  }
}

/** a spawner that notes every process it started */
export const spawns = () => {
  const processes: FakeProcess[] = []
  const spawn: Spawn = () => {
    const process = new FakeProcess()
    processes.push(process)
    return process
  }
  return { spawn, processes, last: () => processes.at(-1)! }
}
