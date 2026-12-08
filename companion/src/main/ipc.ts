import { isEditId, isSubprojectIds, isUuid } from '../agent/protocol.ts'
import { CHANNELS, isLogCount, type Bridge } from './bridge.ts'

/**
 * Answers the window's calls. `ipc` is Electron's ipcMain — handed in, so
 * that a test can pass a plain object: the module holds no Electron.
 *
 * Every call comes from the companion's window or is refused: `isTrusted`
 * says so of an event's sender. The channels are the allowlist
 * (bridge.ts): none but these is handled, so Electron refuses any other
 * itself.
 */

export type Ipc = {
  handle(
    channel: string,
    listener: (event: unknown, ...args: unknown[]) => unknown,
  ): unknown
}

export const registerIpc = (
  ipc: Ipc,
  bridge: Bridge,
  isTrusted: (event: unknown) => boolean,
): void => {
  /** one fixed thing per channel: the call needs nothing from the window */
  const one = (channel: string, run: () => Promise<unknown>) =>
    ipc.handle(channel, async (event) => {
      if (!isTrusted(event)) throw new Error('not this window')
      return run()
    })

  /** the call takes one argument, and only as it is checked */
  const withArgument = <T>(
    channel: string,
    isArgument: (value: unknown) => value is T,
    said: string,
    run: (argument: T) => Promise<unknown>,
  ) =>
    ipc.handle(channel, async (event, argument) => {
      if (!isTrusted(event)) throw new Error('not this window')
      // anything but that is refused; nothing else is read
      if (!isArgument(argument)) throw new Error(said)
      return run(argument)
    })

  /** the call takes two arguments, and only as each is checked */
  const withArguments = <A, B>(
    channel: string,
    isFirst: (value: unknown) => value is A,
    saidFirst: string,
    isSecond: (value: unknown) => value is B,
    saidSecond: string,
    run: (first: A, second: B) => Promise<unknown>,
  ) =>
    ipc.handle(channel, async (event, first, second) => {
      if (!isTrusted(event)) throw new Error('not this window')
      if (!isFirst(first)) throw new Error(saidFirst)
      if (!isSecond(second)) throw new Error(saidSecond)
      return run(first, second)
    })
  const isYesOrNo = (value: unknown): value is boolean =>
    typeof value === 'boolean'
  const saidProject = 'the id of a project'

  one(CHANNELS.view, bridge.view)
  one(CHANNELS.pause, bridge.pause)
  one(CHANNELS.resume, bridge.resume)
  one(CHANNELS.stop, bridge.stop)
  one(CHANNELS.restart, bridge.restart)
  one(CHANNELS.openDataDirectory, bridge.openDataDirectory)
  one(CHANNELS.signIn, bridge.signIn)
  one(CHANNELS.signOut, bridge.signOut)
  one(CHANNELS.overview, bridge.overview)
  one(CHANNELS.diagnostics, bridge.diagnostics)
  // the waiting edits, kept and brought back: the window names no path
  one(CHANNELS.keepEdits, bridge.keepEdits)
  one(CHANNELS.bringEdits, bridge.bringEdits)
  one(CHANNELS.quit, bridge.quit)
  withArgument(
    CHANNELS.logs,
    isLogCount,
    'a number of lines, 1 to 1000',
    bridge.logs,
  )
  withArgument(
    CHANNELS.discardEdit,
    isEditId,
    'the id of an edit',
    bridge.discardEdit,
  )
  withArgument(
    CHANNELS.removeData,
    isYesOrNo,
    'whether to discard waiting edits: true or false',
    bridge.removeData,
  )
  withArgument(
    CHANNELS.startWithComputer,
    isYesOrNo,
    'whether the companion starts with the computer: true or false',
    bridge.startWithComputer,
  )
  // the working set: the window names a project and its subprojects by their
  // ids, and nothing else — a name or a number is refused
  withArgument(CHANNELS.subprojects, isUuid, saidProject, bridge.subprojects)
  withArguments(
    CHANNELS.chooseSubprojects,
    isUuid,
    saidProject,
    isSubprojectIds,
    'the ids of the subprojects chosen — or null for all of them',
    bridge.chooseSubprojects,
  )
}
