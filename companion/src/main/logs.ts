import { appendFile, mkdir, rename, stat } from 'node:fs/promises'
import { dirname } from 'node:path'

/**
 * Keeps the agent's output: the last lines in memory, for the window, and
 * all of it in a file that does not grow without end
 * (local-postgis-sync-proposal.md, §10: bound logs). The agent logs what it
 * does to stdout and what went wrong to stderr (src/agent/main.ts); nothing
 * of it holds a token — the agent does not log tokens.
 */

export type LogLine = {
  stream: 'stdout' | 'stderr'
  text: string
}

export type Log = {
  /** a line of the agent's output */
  line(stream: LogLine['stream'], text: string): void
  /** the last lines, oldest first */
  tail(count: number): LogLine[]
  /** waits for what was given to be written */
  flush(): Promise<void>
}

/**
 * Cuts a stream into lines as its chunks arrive. What follows the last
 * newline is not a line yet and waits for the next chunk — unless the
 * stream ended (`end`), which makes it one. Empty lines are dropped.
 */
export const lineSplitter = () => {
  let rest = ''
  return (chunk: string, end = false): string[] => {
    const lines = `${rest}${chunk}`.split('\n')
    rest = end ? '' : (lines.pop() ?? '')
    return lines.filter((line) => line !== '')
  }
}

export const createLog = ({
  file,
  maxBytes = 5 * 1024 * 1024,
  keep = 500,
}: {
  file: string
  /** from this size on the file starts anew; what was is kept once, as `*.1` */
  maxBytes?: number
  /** how many lines the window can be shown */
  keep?: number
}): Log => {
  const ring: LogLine[] = []
  let written = 0
  /** one write at a time, in the order they came; the first knows what the file holds */
  let writes: Promise<void> = stat(file)
    .then((info) => {
      written = info.size
    })
    .catch(() => undefined)
    .then(() => undefined)

  const append = (text: string) => {
    writes = writes
      .then(async () => {
        await mkdir(dirname(file), { recursive: true })
        if (written >= maxBytes) {
          // what was is kept once: the copy before it goes
          await rename(file, `${file}.1`).catch(() => undefined)
          written = 0
        }
        await appendFile(file, `${text}\n`)
        written += text.length + 1
      })
      // a log that cannot be written is no reason to stop: the lines are in memory still
      .catch(() => undefined)
  }

  return {
    line(stream, text) {
      ring.push({ stream, text })
      if (ring.length > keep) ring.splice(0, ring.length - keep)
      append(text)
    },
    tail(count) {
      return count === 0 ? [] : ring.slice(-count)
    },
    flush: () => writes,
  }
}
