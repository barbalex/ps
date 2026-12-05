/**
 * The window's small calculations — without React, so that a test can check
 * them in Node.
 */

/** a time of day, to the second, in the desktop's zone */
export const clock = (at: string | number): string => {
  const date = new Date(at)
  const two = (value: number) => String(value).padStart(2, '0')
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`
}

/** how many seconds until a moment — a whole number, and at least one */
export const inSeconds = (until: number, now: number = Date.now()): number =>
  Math.max(1, Math.ceil((until - now) / 1000))

/**
 * What a GIS connects with: the agent listens on loopback, as the socket
 * server's defaults name it (companion/README.md, “A PostgreSQL
 * connection”). The port is the agent's, from its status.
 */
export const CONNECTION = {
  host: '127.0.0.1',
  database: 'postgres',
  user: 'postgres',
  password: 'postgres',
} as const

/** the same as one string, for a GIS that takes it — psql does */
export const connectionUri = (port: number): string =>
  `postgresql://${CONNECTION.user}:${CONNECTION.password}@${CONNECTION.host}:${port}/${CONNECTION.database}`

/**
 * What an error says, as the window shows it. The main process's refusals
 * reach the window wrapped by Electron (`Error invoking remote method
 * 'companion:pause': Error: …`): the wrapping goes, the reason stays.
 */
export const said = (error: unknown): string => {
  let message: string
  try {
    message = error instanceof Error ? error.message : String(error)
  } catch {
    message = '?'
  }
  return message.replace(
    /^Error invoking remote method '[^']+': (?:\w*Error: )?/,
    '',
  )
}
