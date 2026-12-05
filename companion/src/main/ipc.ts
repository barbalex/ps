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

  one(CHANNELS.view, bridge.view)
  one(CHANNELS.pause, bridge.pause)
  one(CHANNELS.resume, bridge.resume)
  one(CHANNELS.stop, bridge.stop)
  one(CHANNELS.restart, bridge.restart)
  one(CHANNELS.openDataDirectory, bridge.openDataDirectory)
  one(CHANNELS.signIn, bridge.signIn)
  one(CHANNELS.signOut, bridge.signOut)
  one(CHANNELS.quit, bridge.quit)
  ipc.handle(CHANNELS.logs, async (event, count) => {
    if (!isTrusted(event)) throw new Error('not this window')
    // anything but a number of lines is refused; nothing else is read
    if (!isLogCount(count)) throw new Error('a number of lines, 1 to 1000')
    return bridge.logs(count)
  })
}
