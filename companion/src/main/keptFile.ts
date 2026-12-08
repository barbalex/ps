import { readFile, rename, rm, writeFile } from 'node:fs/promises'

import {
  KEPT_EDITS_KIND,
  KEPT_EDITS_VERSION,
  MAX_KEPT_BYTES,
  type KeptEdit,
  type KeptEdits,
} from '../agent/protocol.ts'

/**
 * The file the waiting edits are kept in, and the one they are brought back
 * from — without Electron: the desktop is asked where to keep one and which
 * to read by what index.ts hands in (its dialogs); a test hands in its own.
 *
 * The window names no path. The main process makes the document of the
 * agent's list (keptDocument), and this writes it in one step — a temporary
 * file, renamed —, and reads a file as its text, and nothing more: what the
 * text holds is the agent's to read (agent/keptEdits.ts).
 */

export type KeptFile = {
  /**
   * Asks where to keep the document, and writes it there: the path — or
   * null where none was chosen.
   */
  save(document: KeptEdits): Promise<string | null>
  /** asks which file to read, and reads it: its text — or null where none was chosen */
  read(): Promise<string | null>
}

export type KeptFileOptions = {
  /** the desktop's question where to keep a file, with a name to offer */
  askWhere(defaultName: string): Promise<string | null>
  /** the desktop's question which file to read */
  askWhich(): Promise<string | null>
}

/** a file's name for a day: ps-companion-edits-2026-12-08.json */
export const keptFileName = (now: number): string =>
  `ps-companion-edits-${new Date(now).toISOString().slice(0, 10)}.json`

/** the document of a list of edits: what it is, when it was kept, and by which companion */
export const keptDocument = (
  edits: KeptEdit[],
  { version, now }: { version: string; now: number },
): KeptEdits => ({
  kind: KEPT_EDITS_KIND,
  version: KEPT_EDITS_VERSION,
  keptAt: new Date(now).toISOString(),
  companion: version,
  edits,
})

/** the text as a file holds it: indented, and ending in a newline */
const asText = (document: KeptEdits): string =>
  `${JSON.stringify(document, null, 2)}\n`

export const createKeptFile = ({
  askWhere,
  askWhich,
}: KeptFileOptions): KeptFile => ({
  async save(document) {
    // the day of the document names the file the desktop offers
    const path = await askWhere(keptFileName(Date.parse(document.keptAt)))
    // asked, and answered with nothing: nothing is kept
    if (path === null) return null
    const partial = `${path}.tmp`
    try {
      await writeFile(partial, asText(document))
      // in one step, where it belongs: a file half written is none
      await rename(partial, path)
    } catch (error) {
      // and nothing half written is left beside it
      await rm(partial, { force: true }).catch(() => undefined)
      throw error
    }
    return path
  },
  async read() {
    const path = await askWhich()
    if (path === null) return null
    const text = await readFile(path, 'utf8')
    // no more than a command carries (protocol.ts): said here, with a reason
    if (new TextEncoder().encode(text).length > MAX_KEPT_BYTES) {
      throw new Error(
        `the file holds more than is read: at most ${MAX_KEPT_BYTES} bytes`,
      )
    }
    return text
  },
})
